import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { point } from "./validators";

// Seller locations and the user's home become coordinates through OpenStreetMap's
// Nominatim. Its results may be stored, unlike Mapbox's free geocoding. Its usage policy
// asks for an identifying User-Agent and at most one request per second
// (https://operations.osmfoundation.org/policies/nominatim/). Seller lookups go through
// one queue (below) to keep to that.
const searchUrl = "https://nominatim.openstreetmap.org/search";
const userAgent = "Pitlane/1.0 (personal car watchlist)";

const results = z.array(z.object({ lat: z.coerce.number(), lon: z.coerce.number(), display_name: z.string() }));

// Null when nothing matches; throws when the geocoder cannot be reached or answers oddly,
// so the caller can try again later instead of recording "not found".
export async function geocode(query: string, country?: string) {
  const params = new URLSearchParams({ q: query, format: "jsonv2", limit: "1" });
  if (country) params.set("countrycodes", country.toLowerCase());
  const response = await fetch(`${searchUrl}?${params}`, {
    headers: { "user-agent": userAgent, "accept-language": "en" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Geocoder answered HTTP ${response.status}`);
  const [hit] = results.parse(await response.json());
  return hit ? { lat: hit.lat, lng: hit.lon, place: hit.display_name } : null;
}

// Claim the queue in the same transaction that adds work. Concurrent saves see
// the same worker, and the next request starts only after the previous one ends.
export async function startGeocoder(ctx: MutationCtx) {
  if (await ctx.db.query("geoWorker").first()) return;
  const listing = await ctx.db
    .query("listings")
    .withIndex("by_geo_pending", (q) => q.eq("geoPending", true))
    .first();
  if (listing) await scheduleLookup(ctx, listing._id, 0);
}

async function scheduleLookup(ctx: MutationCtx, listingId: Id<"listings">, attempt: number) {
  // A failed request or lost action leaves the retry scheduled. A successful
  // lookup (including no match) cancels it.
  const workerId = await ctx.db.insert("geoWorker", { listingId, attempt });
  const retryId = await ctx.scheduler.runAfter(60_000 * 2 ** attempt, internal.geo.retry, { workerId });
  await ctx.scheduler.runAfter(1_100, internal.geo.locatePending, { workerId, retryId });
}

export const pending = internalQuery({
  args: { workerId: v.id("geoWorker") },
  handler: async (ctx, { workerId }) => {
    const worker = await ctx.db.get("geoWorker", workerId);
    const listing = worker && (await ctx.db.get("listings", worker.listingId));
    if (!listing?.geoPending) return null;
    const { location, country } = listing.current.seller;
    return { location, country };
  },
});

const lookup = { workerId: v.id("geoWorker"), retryId: v.id("_scheduled_functions") };

export const locatePending = internalAction({
  args: lookup,
  handler: async (ctx, args) => {
    const seller = await ctx.runQuery(internal.geo.pending, { workerId: args.workerId });
    let found;
    try {
      found = seller?.location ? await geocode(seller.location, seller.country) : null;
    } catch (error) {
      console.warn("Geocoding failed:", error instanceof Error ? error.message : error);
      return;
    }
    await ctx.runMutation(internal.geo.settle, { ...args, ...seller, geo: found && { lat: found.lat, lng: found.lng } });
  },
});

export const settle = internalMutation({
  args: { ...lookup, location: v.optional(v.string()), country: v.optional(v.string()), geo: v.union(point, v.null()) },
  handler: async (ctx, { workerId, retryId, location, country, geo }) => {
    const worker = await ctx.db.get("geoWorker", workerId);
    if (!worker) return;
    await ctx.scheduler.cancel(retryId);
    await ctx.db.delete("geoWorker", workerId);
    const listing = await ctx.db.get("listings", worker.listingId);
    const seller = listing?.current.seller;
    if (listing?.geoPending && seller?.location === location && seller?.country === country) {
      await ctx.db.patch("listings", worker.listingId, { geo, geoPending: undefined });
    }
    await startGeocoder(ctx);
  },
});

export const retry = internalMutation({
  args: { workerId: v.id("geoWorker") },
  handler: async (ctx, { workerId }) => {
    const worker = await ctx.db.get("geoWorker", workerId);
    if (!worker) return;
    await ctx.db.delete("geoWorker", workerId);
    const { listingId, attempt } = worker;
    const listing = await ctx.db.get("listings", listingId);
    if (listing?.geoPending) {
      if (attempt < 2) return scheduleLookup(ctx, listingId, attempt + 1);
      // A persistent outage must not keep the deployment running forever.
      await ctx.db.patch("listings", listingId, { geoPending: undefined });
    }
    await startGeocoder(ctx);
  },
});
