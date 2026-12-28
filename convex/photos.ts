import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";

const maxPhotoBytes = 20 * 1024 * 1024;
// Actions stop after ten minutes, and each download may take 30 s, so a long gallery carries
// on in a fresh action after this long.
const archiveBudgetMs = 4 * 60 * 1000;
// A photo still pending this long after it was queued lost its job: even a 60-photo gallery
// downloads within half an hour.
const stalledAfterMs = 60 * 60 * 1000;

// Copies listing photos into Convex storage so they outlive the ad.
export const archive = internalAction({
  args: { photoIds: v.array(v.id("photos")) },
  handler: async (ctx, { photoIds }) => {
    const started = Date.now();
    for (const [index, photoId] of photoIds.entries()) {
      if (Date.now() - started > archiveBudgetMs) {
        await ctx.scheduler.runAfter(0, internal.photos.archive, { photoIds: photoIds.slice(index) });
        return;
      }
      const photo = await ctx.runQuery(internal.photos.get, { photoId });
      if (photo?.status !== "pending") continue;
      try {
        const storageId = await ctx.storage.store(await download(photo.sourceUrl));
        await ctx.runMutation(internal.photos.settle, { photoId, status: "stored", storageId });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await ctx.runMutation(internal.photos.settle, { photoId, status: "failed", error: message });
      }
    }
  },
});

async function download(url: string) {
  // Redirects are refused: the host allowlist was checked for this URL only.
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const type = response.headers.get("content-type") ?? "";
  if (!type.startsWith("image/")) throw new Error(`Not an image (${type || "no content type"})`);
  if (Number(response.headers.get("content-length")) > maxPhotoBytes) throw new Error("Photo too large");
  const blob = await response.blob();
  if (blob.size > maxPhotoBytes) throw new Error("Photo too large");
  return blob;
}

export const get = internalQuery({
  args: { photoId: v.id("photos") },
  handler: (ctx, { photoId }) => ctx.db.get("photos", photoId),
});

export const settle = internalMutation({
  args: {
    photoId: v.id("photos"),
    status: v.union(v.literal("stored"), v.literal("failed")),
    storageId: v.optional(v.id("_storage")),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { photoId, ...result }) => {
    const photo = await ctx.db.get("photos", photoId);
    // The car was removed while its photo downloaded, or a retried job got there first:
    // drop the copy nothing points to.
    if (!photo || photo.status === "stored") {
      if (result.storageId) await ctx.storage.delete(result.storageId);
      return;
    }
    await ctx.db.patch("photos", photoId, result);
    // Only the earliest visible success can replace the cover. The index also
    // handles out-of-order downloads and a gallery reordered during the job.
    if (result.status === "stored" && !photo.retired && (await firstStoredPhoto(ctx, photo.listingId))?._id === photoId) {
      await ctx.db.patch("listings", photo.listingId, { cover: result.storageId });
    }
  },
});

async function queueArchive(ctx: MutationCtx, photoIds: Id<"photos">[]) {
  if (!photoIds.length) return;
  await ctx.scheduler.runAfter(0, internal.photos.archive, { photoIds });
  // A single recovery check per batch, even when the action needs continuations.
  await ctx.scheduler.runAfter(stalledAfterMs, internal.photos.retryStalled, {});
}

// A batch started before the upgrade had no recovery check of its own.
export async function resumePhotoRecovery(ctx: MutationCtx, listingId: Id<"listings">) {
  const pending = await ctx.db
    .query("photos")
    .withIndex("by_cover", (q) => q.eq("listingId", listingId).eq("retired", undefined).eq("status", "pending"))
    .first();
  if (pending) await ctx.scheduler.runAfter(stalledAfterMs, internal.photos.retryStalled, {});
}

// A timeout or restart can leave pending photos behind. Old rows without queuedAt count too.
export const retryStalled = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const stalled = await ctx.db
      .query("photos")
      .withIndex("by_status", (q) => q.eq("status", "pending").lte("queuedAt", now - stalledAfterMs))
      .take(60);
    for (const photo of stalled) await ctx.db.patch("photos", photo._id, { queuedAt: now });
    await queueArchive(ctx, stalled.map((p) => p._id));
  },
});

// The listing site's image host takes the size in the query, so one photo arrives in several
// spellings (the extension asks for the largest, an agent may copy another). The fixtures'
// fragments tell their repeats apart.
function photoKey(sourceUrl: string) {
  const url = new URL(sourceUrl);
  return url.origin + url.pathname + url.hash;
}

const statusOrder: Doc<"photos">["status"][] = ["stored", "pending", "failed"];

// The listing's photos with one row per photo, the best copy of each, in listing order.
// `prefer` is the spelling just captured, which wins a tie.
function byPhoto(rows: Doc<"photos">[], prefer?: Map<string, string>) {
  const best = new Map<string, Doc<"photos">>();
  const extra: Doc<"photos">[] = [];
  const score = (row: Doc<"photos">) =>
    statusOrder.indexOf(row.status) * 2 + (prefer?.get(photoKey(row.sourceUrl)) === row.sourceUrl ? 0 : 1);
  for (const row of rows) {
    const key = photoKey(row.sourceUrl);
    const held = best.get(key);
    if (held && score(held) <= score(row)) extra.push(row);
    else {
      if (held) extra.push(held);
      best.set(key, row);
    }
  }
  return { best, extra };
}

/** The photos to show: the current capture's, one copy each, in listing order. */
export function currentPhotos(rows: Doc<"photos">[]) {
  return [...byPhoto(rows.filter((row) => !row.retired)).best.values()].sort((a, b) => a.position - b.position);
}

// Brings the listing's photos in line with a capture: new photos are queued, and failed ones
// queued again; extra copies of a photo are deleted; photos the capture no longer has are
// retired (kept, and shown again if a later capture has them). A capture without photos most
// likely missed the gallery, so it changes nothing.
export async function syncPhotos(ctx: MutationCtx, listingId: Id<"listings">, urls: string[]) {
  if (urls.length === 0) return refreshCover(ctx, listingId);
  const now = Date.now();
  const rows = await ctx.db
    .query("photos")
    .withIndex("by_listing", (q) => q.eq("listingId", listingId))
    .collect();
  const captured = new Map<string, string>();
  for (const url of urls) if (!captured.has(photoKey(url))) captured.set(photoKey(url), url);
  const { best, extra } = byPhoto(rows, captured);
  for (const row of extra) {
    if (row.storageId) await ctx.storage.delete(row.storageId);
    await ctx.db.delete("photos", row._id);
  }

  const queued: Id<"photos">[] = [];
  for (const [position, [key, sourceUrl]] of [...captured].entries()) {
    const photo = best.get(key);
    if (!photo) {
      queued.push(await ctx.db.insert("photos", { listingId, sourceUrl, position, status: "pending", queuedAt: now }));
    } else if (photo.status === "failed") {
      await ctx.db.patch("photos", photo._id, { sourceUrl, position, status: "pending", error: undefined, queuedAt: now, retired: undefined });
      queued.push(photo._id);
    } else if (photo.position !== position || photo.retired) {
      await ctx.db.patch("photos", photo._id, { position, retired: undefined });
    }
  }
  for (const [key, photo] of best) {
    if (!captured.has(key) && !photo.retired) await ctx.db.patch("photos", photo._id, { retired: true });
  }
  await queueArchive(ctx, queued);
  await refreshCover(ctx, listingId);
}

// A single indexed row, regardless of gallery size or how many downloads failed.
export function firstStoredPhoto(ctx: QueryCtx, listingId: Id<"listings">) {
  return ctx.db
    .query("photos")
    .withIndex("by_cover", (q) => q.eq("listingId", listingId).eq("retired", undefined).eq("status", "stored"))
    .first();
}

async function refreshCover(ctx: MutationCtx, listingId: Id<"listings">) {
  const listing = await ctx.db.get("listings", listingId);
  const cover = (await firstStoredPhoto(ctx, listingId))?.storageId ?? null;
  if (listing && listing.cover !== cover) await ctx.db.patch("listings", listingId, { cover });
}
