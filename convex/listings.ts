import { v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { clearCaptureRequest, findRequest } from "./captures";
import { appError } from "./errors";
import { startGeocoder } from "./geo";
import { resolveSpecs, suggestionsFor } from "./keySpecs";
import { currentPhotos, firstStoredPhoto, resumePhotoRecovery, syncPhotos } from "./photos";
import { listingDataValidator } from "./validators";
import { isAllowedPhotoUrl, resolveListingUrl } from "../shared/sources";

type ListingData = Infer<typeof listingDataValidator>;

// Keep the board and due-list documents small. Older rows still hold a full
// capture, so both formats work throughout the upgrade.
export async function fullData(ctx: QueryCtx, current: Doc<"listings">["current"]): Promise<ListingData> {
  if (!("extrasId" in current)) return current;
  const { extrasId, details, ...card } = current;
  const { _id, _creationTime, options, ...extras } = (await ctx.db.get("listingExtras", extrasId))!;
  return { ...card, ...extras, details: { ...details, options } };
}

function extrasOf({ description, descriptionTranslation, photoUrls, details }: ListingData) {
  return { description, descriptionTranslation, photoUrls, options: details.options };
}

async function storeCard(ctx: MutationCtx, data: ListingData, previous?: Doc<"listings">, before?: ListingData) {
  const { options, ...details } = data.details;
  const extras = extrasOf(data);
  let extrasId: Id<"listingExtras">;
  if (previous && "extrasId" in previous.current) {
    extrasId = previous.current.extrasId;
    if (!before || JSON.stringify(extrasOf(before)) !== JSON.stringify(extras)) {
      await ctx.db.replace("listingExtras", extrasId, extras);
    }
  } else {
    extrasId = await ctx.db.insert("listingExtras", extras);
  }
  return { title: data.title, price: data.price, seller: data.seller, details, extrasId };
}

const tierOrder: Doc<"boardItems">["tier"][] = ["S", "A", "B", "watching", "rejected"];

export const save = internalMutation({
  args: {
    boardId: v.id("boards"),
    capturedBy: v.string(),
    url: v.string(),
    data: listingDataValidator,
    // A re-check only updates a car still on the board; one the user removed meanwhile stays gone.
    recheck: v.optional(v.boolean()),
  },
  handler: async (ctx, { boardId, capturedBy, url, data: captured, recheck }) => {
    const ref = resolveListingUrl(url);
    if (!ref) throw appError("invalid", "Not a supported listing URL");
    const badPhoto = captured.photoUrls.find((photoUrl) => !isAllowedPhotoUrl(ref.source, photoUrl));
    if (badPhoto) throw appError("invalid", `Photo URL is not on a ${ref.source} image host: ${badPhoto}`);

    const now = Date.now();
    const existing = await ctx.db
      .query("listings")
      .withIndex("by_source_external", (q) => q.eq("source", ref.source).eq("externalId", ref.externalId))
      .unique();
    const onBoard = existing && (await boardItem(ctx, boardId, existing._id));
    if (recheck && !onBoard) {
      throw appError("not_found", "This listing is no longer on the board. Skip it.");
    }
    // A car the user deleted stays gone for agents, even one that forgets `recheck`, unless the
    // user shares it again. Saving it in the extension is the user's own doing.
    const deleted = !onBoard && (await findDeleted(ctx, boardId, ref));
    if (deleted) {
      if (capturedBy !== "extension" && !(await findRequest(ctx, boardId, ref))) {
        throw appError("not_found", "The user deleted this car from the board. Skip it; sharing it again adds it back.");
      }
      await ctx.db.delete("deletedCars", deleted._id);
    }

    // A capture without a translation (the extension, or an agent that skipped it) keeps the
    // one already saved, as long as the description it translates is unchanged.
    const before = existing ? await fullData(ctx, existing.current) : undefined;
    const keptTranslation =
      !captured.descriptionTranslation &&
      before &&
      squash(before.description ?? "") === squash(captured.description ?? "") &&
      before.descriptionTranslation;
    // A partial re-check can omit the location or country. Keep the saved spelling
    // and country for the same place (the extension never reads a country).
    const seller =
      before && (!captured.seller.location || squash(before.seller.location ?? "") === squash(captured.seller.location))
        ? {
            ...captured.seller,
            ...(before.seller.location && { location: before.seller.location }),
            ...(!captured.seller.country && before.seller.country && { country: before.seller.country }),
          }
        : captured.seller;
    const data = { ...captured, ...(keptTranslation && { descriptionTranslation: keptTranslation }), seller };

    const current = await storeCard(ctx, data, existing ?? undefined, before);
    const queueLocation =
      capturedBy !== "fixtures" && !!seller.location && existing?.geo === undefined && !existing?.geoPending;
    let listingId: Id<"listings">;
    let changed = true;
    let priceChange = null;
    if (existing && before) {
      listingId = existing._id;
      changed = existing.status !== "available" || fingerprint(before) !== fingerprint(data);
      if (before.price.amount !== data.price.amount || before.price.currency !== data.price.currency) {
        priceChange = { from: before.price, to: data.price };
      }
      const moved = before.seller.location !== seller.location ||
        (before.seller.country !== undefined && before.seller.country !== seller.country);
      await ctx.db.patch("listings", listingId, {
        status: "available",
        current,
        lastCheckedAt: now,
        removedAt: undefined,
        lastFailedCheckAt: undefined,
        failingSince: undefined,
        failureReason: undefined,
        ...(changed && { lastChangedAt: now }),
        ...(queueLocation && { geoPending: true }),
        // Never display the old coordinates if a later capture contradicts them.
        ...(existing.geo && moved && { geo: null }),
        ...(existing.firstPrice === undefined && { firstPrice: (await firstSnapshotPrice(ctx, listingId)) ?? data.price }),
      });
    } else {
      listingId = await ctx.db.insert("listings", {
        source: ref.source,
        externalId: ref.externalId,
        url: ref.canonicalUrl,
        status: "available",
        current,
        firstSeenAt: now,
        lastCheckedAt: now,
        lastChangedAt: now,
        ...(queueLocation && { geoPending: true }),
        firstPrice: data.price,
        cover: null,
      });
    }

    if (existing && !("extrasId" in existing.current)) await resumeJobs(ctx, existing);
    if (queueLocation) await startGeocoder(ctx);
    if (changed) {
      await ctx.db.insert("snapshots", { listingId, capturedAt: now, capturedBy, status: "available", data });
    }
    if (data.photoUrls.length || (existing && existing.cover === undefined)) {
      await syncPhotos(ctx, listingId, data.photoUrls);
    }
    if (!onBoard) {
      await ctx.db.insert("boardItems", { boardId, listingId, tier: "watching", rank: now, addedAt: now, addedBy: capturedBy });
    }
    if (changed || !onBoard || !onBoard.suggestions) await refreshSuggestions(ctx, listingId, data);
    await clearCaptureRequest(ctx, boardId, ref);
    return { listingId, created: !existing, changed, priceChange };
  },
});

// How often a saved, available listing is due for a re-check, and how long to wait after a
// check that could not read the page. Agents only re-check what is due, which keeps the
// load on the listing site to roughly one page view per car per day.
export const recheckEveryMs = 24 * 60 * 60 * 1000;
export const retryFailedAfterMs = 6 * 60 * 60 * 1000;
const retryFailedAtLeastEveryMs = 7 * 24 * 60 * 60 * 1000;

type CheckTimes = Pick<Doc<"listings">, "lastCheckedAt" | "lastFailedCheckAt" | "failingSince">;

// A day after the last check. A failed check holds the listing back for as long as its page
// has been failing, between six hours and a week: a page that keeps failing is tried less and
// less often, but never given up on.
export function dueAt({ lastCheckedAt, lastFailedCheckAt, failingSince }: CheckTimes) {
  const due = lastCheckedAt + recheckEveryMs;
  if (lastFailedCheckAt === undefined) return due;
  const failingFor = lastFailedCheckAt - (failingSince ?? lastFailedCheckAt);
  const wait = Math.min(Math.max(failingFor, retryFailedAfterMs), retryFailedAtLeastEveryMs);
  return Math.max(due, lastFailedCheckAt + wait);
}

const lastTried = ({ lastCheckedAt, lastFailedCheckAt }: CheckTimes) => Math.max(lastCheckedAt, lastFailedCheckAt ?? 0);

// A re-check that could not read the page (blocked, timed out). Recorded so it is retried
// later, and never taken to mean the ad is gone.
export const markFailed = internalMutation({
  args: { boardId: v.id("boards"), url: v.string(), reason: v.optional(v.string()) },
  handler: async (ctx, { boardId, url, reason }) => {
    const listing = await onBoard(ctx, boardId, url);
    const now = Date.now();
    // The first failure since the last good check starts the streak; listings that failed before
    // `failingSince` existed count from their last failure.
    const failingSince = listing.lastFailedCheckAt === undefined ? now : (listing.failingSince ?? listing.lastFailedCheckAt);
    const times = { lastCheckedAt: listing.lastCheckedAt, lastFailedCheckAt: now, failingSince };
    await ctx.db.patch("listings", listing._id, { ...times, failureReason: reason?.trim().slice(0, 200) || undefined });
    return { listingId: listing._id, retryAfter: dueAt(times) };
  },
});

export const listDue = internalQuery({
  args: { boardId: v.id("boards"), now: v.number() },
  handler: (ctx, { boardId, now }) => dueListings(ctx, boardId, now),
});

export async function dueListings(ctx: QueryCtx, boardId: Id<"boards">, now: number) {
  const items = await ctx.db
    .query("boardItems")
    .withIndex("by_board", (q) => q.eq("boardId", boardId))
    .collect();
  const listings = await Promise.all(items.map((item) => ctx.db.get("listings", item.listingId)));
  return listings
    .filter((l): l is Doc<"listings"> => l !== null && l.status === "available" && now >= dueAt(l))
    // Least recently tried first, so pages that keep failing never crowd out the rest.
    .sort((a, b) => lastTried(a) - lastTried(b))
    .slice(0, 10)
    .map((l) => ({ listingId: l._id, url: l.url, title: l.current.title, lastCheckedAt: l.lastCheckedAt }));
}

// The listing at this URL as last captured, or null when it is not on the board.
export async function findOnBoard(ctx: QueryCtx, boardId: Id<"boards">, url: string) {
  const ref = resolveListingUrl(url);
  const listing =
    ref &&
    (await ctx.db
      .query("listings")
      .withIndex("by_source_external", (q) => q.eq("source", ref.source).eq("externalId", ref.externalId))
      .unique());
  return listing && (await boardItem(ctx, boardId, listing._id)) ? listing : null;
}

async function onBoard(ctx: QueryCtx, boardId: Id<"boards">, url: string) {
  const listing = await findOnBoard(ctx, boardId, url);
  if (!listing) throw appError("not_found", "This listing is not on your board");
  return listing;
}

export const markRemoved = internalMutation({
  args: { boardId: v.id("boards"), capturedBy: v.string(), url: v.string() },
  handler: async (ctx, { boardId, capturedBy, url }) => {
    const listing = await onBoard(ctx, boardId, url);
    return recordRemoved(ctx, listing, capturedBy);
  },
});

// The ad is gone: an agent's re-check found it so, or the user knows (sold, withdrawn).
// Removed listings are no longer due for re-checks; saving the listing again brings it back.
export async function recordRemoved(ctx: MutationCtx, listing: Doc<"listings">, capturedBy: string) {
  const now = Date.now();
  if (listing.status === "removed") {
    await ctx.db.patch("listings", listing._id, { lastCheckedAt: now });
    return { listingId: listing._id, changed: false };
  }
  await ctx.db.patch("listings", listing._id, { status: "removed", removedAt: now, lastCheckedAt: now, lastChangedAt: now });
  await ctx.db.insert("snapshots", { listingId: listing._id, capturedAt: now, capturedBy, status: "removed" });
  return { listingId: listing._id, changed: true };
}

export const listForBoard = internalQuery({
  args: { boardId: v.id("boards") },
  handler: async (ctx, { boardId }) => (await boardListings(ctx, (await ctx.db.get("boards", boardId))!)).listings,
});

export const getForBoard = internalQuery({
  args: { boardId: v.id("boards"), listingId: v.string() },
  handler: (ctx, { boardId, listingId }) => listingDetail(ctx, boardId, listingId),
});

export const upgradeBatchSize = 12;

// The board in tier order, with what a card needs: specs without the options list, and a cover photo.
export async function boardListings(ctx: QueryCtx, board: Doc<"boards">) {
  const boardId = board._id;
  const items = await ctx.db
    .query("boardItems")
    .withIndex("by_board", (q) => q.eq("boardId", boardId))
    .collect();
  items.sort((a, b) => tierOrder.indexOf(a.tier) - tierOrder.indexOf(b.tier) || a.rank - b.rank);
  const modelIds = new Set((board.models ?? []).map((m) => m.id));
  const legacy: Id<"listings">[] = [];
  const listings = await Promise.all(
    items.map(async (item) => {
      const listing = (await ctx.db.get("listings", item.listingId))!;
      if (!("extrasId" in listing.current)) legacy.push(listing._id);
      const details = listing.current.details;
      const specs = "options" in details ? withoutOptions(details) : details;
      const suggestions = item.suggestions ?? suggestionsFor(board.keySpecs ?? [], await fullData(ctx, listing.current));
      // Read from the listing itself, so a photo download or a new snapshot elsewhere does not
      // re-run the whole board. Listings not saved since these fields came look them up.
      const firstPrice = listing.firstPrice ?? (await firstSnapshotPrice(ctx, listing._id));
      const cover = listing.cover !== undefined ? listing.cover : (await firstStoredPhoto(ctx, listing._id))?.storageId;
      return {
        listingId: listing._id,
        url: listing.url,
        tier: item.tier,
        rank: item.rank,
        status: listing.status,
        title: listing.current.title,
        price: listing.current.price,
        specs,
        location: listing.current.seller.location,
        // Some sites prefix the postcode with the country ("DE-30655 Hannover").
        country: listing.current.seller.country ?? listing.current.seller.location?.match(/^([A-Z]{2})-/)?.[1],
        geo: listing.geo ?? null,
        // A deleted model leaves its cars without one.
        modelId: item.modelId && modelIds.has(item.modelId) ? item.modelId : null,
        keySpecs: resolveSpecs(board, item, suggestions),
        coverUrl: cover ? await ctx.storage.getUrl(cover) : null,
        firstPrice: firstPrice ?? listing.current.price,
        notes: item.notes ?? "",
        pros: item.pros ?? [],
        cons: item.cons ?? [],
        firstSeenAt: listing.firstSeenAt,
        lastCheckedAt: listing.lastCheckedAt,
        removedAt: listing.removedAt,
      };
    }),
  );
  return { listings, ...(legacy.length > 0 && { legacy: legacy.slice(0, upgradeBatchSize) }) };
}

function withoutOptions({ options, ...specs }: ListingData["details"]) {
  return specs;
}

// Null when the id is malformed or the listing is not on this board.
export async function listingDetail(ctx: QueryCtx, boardId: Id<"boards">, rawId: string) {
  const listingId = ctx.db.normalizeId("listings", rawId);
  const item = listingId && (await boardItem(ctx, boardId, listingId));
  if (!listingId || !item) return null;

  const listing = (await ctx.db.get("listings", listingId))!;
  const board = (await ctx.db.get("boards", boardId))!;
  const data = await fullData(ctx, listing.current);
  const snapshots = await ctx.db
    .query("snapshots")
    .withIndex("by_listing", (q) => q.eq("listingId", listingId))
    .collect();
  const photos = await ctx.db
    .query("photos")
    .withIndex("by_listing", (q) => q.eq("listingId", listingId))
    .collect();

  return {
    listingId,
    url: listing.url,
    tier: item.tier,
    modelId: item.modelId && (board.models ?? []).some((m) => m.id === item.modelId) ? item.modelId : null,
    keySpecs: resolveSpecs(board, item, item.suggestions ?? suggestionsFor(board.keySpecs ?? [], data)),
    status: listing.status,
    firstSeenAt: listing.firstSeenAt,
    lastCheckedAt: listing.lastCheckedAt,
    lastChangedAt: listing.lastChangedAt,
    removedAt: listing.removedAt,
    lastFailedCheckAt: listing.lastFailedCheckAt,
    failureReason: listing.failureReason,
    geo: listing.geo ?? null,
    notes: item.notes ?? "",
    pros: item.pros ?? [],
    cons: item.cons ?? [],
    ...data,
    history: snapshots.map((s) => ({
      capturedAt: s.capturedAt,
      capturedBy: s.capturedBy,
      status: s.status,
      price: s.data?.price,
    })),
    photos: await Promise.all(
      currentPhotos(photos).map(async (p) => ({
        status: p.status,
        url: (p.storageId && (await ctx.storage.getUrl(p.storageId))) ?? p.sourceUrl,
        sourceUrl: p.sourceUrl,
      })),
    ),
  };
}

export function boardItem(ctx: QueryCtx, boardId: Id<"boards">, listingId: Id<"listings">) {
  return ctx.db
    .query("boardItems")
    .withIndex("by_board_listing", (q) => q.eq("boardId", boardId).eq("listingId", listingId))
    .unique();
}

// A shared listing can suggest different values on boards with different specs.
async function refreshSuggestions(ctx: MutationCtx, listingId: Id<"listings">, data: ListingData) {
  const items = await ctx.db.query("boardItems").withIndex("by_listing", (q) => q.eq("listingId", listingId)).collect();
  for (const item of items) {
    const board = (await ctx.db.get("boards", item.boardId))!;
    await ctx.db.patch("boardItems", item._id, { suggestions: suggestionsFor(board.keySpecs ?? [], data) });
  }
}

export async function upgradeListing(ctx: MutationCtx, listingId: Id<"listings">) {
  const listing = await ctx.db.get("listings", listingId);
  if (!listing || "extrasId" in listing.current) return;
  await ctx.db.patch("listings", listingId, {
    current: await storeCard(ctx, listing.current),
    firstPrice: listing.firstPrice ?? (await firstSnapshotPrice(ctx, listingId)) ?? listing.current.price,
    cover: listing.cover === undefined ? (await firstStoredPhoto(ctx, listingId))?.storageId ?? null : listing.cover,
  });
  await refreshSuggestions(ctx, listingId, listing.current);
  await resumeJobs(ctx, listing);
}

// Only old captures can have work left behind by the former cron jobs.
async function resumeJobs(ctx: MutationCtx, listing: Doc<"listings">) {
  if (listing.geoPending) await startGeocoder(ctx);
  await resumePhotoRecovery(ctx, listing._id);
}

// The first price seen, so cards can show how far it has moved.
async function firstSnapshotPrice(ctx: QueryCtx, listingId: Id<"listings">) {
  const first = await ctx.db
    .query("snapshots")
    .withIndex("by_listing", (q) => q.eq("listingId", listingId))
    // One listing's snapshots, oldest first; the first with data is near the start.
    // oxlint-disable-next-line @convex-dev/no-filter-in-query
    .filter((q) => q.neq(q.field("data"), undefined))
    .first();
  return first?.data?.price;
}

function findDeleted(ctx: QueryCtx, boardId: Id<"boards">, { source, externalId }: { source: string; externalId: string }) {
  return ctx.db
    .query("deletedCars")
    .withIndex("by_board_source_external", (q) => q.eq("boardId", boardId).eq("source", source).eq("externalId", externalId))
    .unique();
}

// Photo URLs are excluded because CDNs may rotate them without the listing changing.
// Translations are left out: they are reworded on every capture of the same text.
function fingerprint({ photoUrls: _, descriptionTranslation: __, ...rest }: ListingData) {
  return stableStringify(rest);
}

// Whitespace carries no meaning either: the extension tidies it, while agents copy the text as
// the page renders it.
const squash = (text: string) => text.replace(/\s+/g, " ").trim();

// Key order and the order of string lists (e.g. options) carry no meaning, so neither counts as a change.
function stableStringify(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(squash(value));
  if (Array.isArray(value)) {
    const items = value.map(stableStringify);
    return `[${(value.every((item) => typeof item === "string") ? items.sort() : items).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
