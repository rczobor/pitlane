import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import { appError } from "./errors";
import { geocode } from "./geo";
import { suggestionsFor } from "./keySpecs";
import { boardItem, boardListings, fullData, listingDetail, recordRemoved, upgradeBatchSize, upgradeListing } from "./listings";
import { stopSharing } from "./shares";
import { isOwner, viewerAccess } from "./users";
import { boardModel, homeLocation, keySpec, tiers } from "./validators";
import { rankBetween } from "../shared/rank";

// Functions for the web app, for the signed-in user's board. Signed out, or before
// `users:ensureUser` has set the user up, the board reads as null.

export const get = query({
  args: {},
  handler: async (ctx) => {
    const access = await viewerAccess(ctx);
    if (!access) return null;
    const board = (await ctx.db.get("boards", access.boardId))!;
    const user = await ctx.db.get("users", access.userId);
    return {
      name: board.name,
      home: user?.home ?? null,
      // Listing facts are shared by every board, so only the owner may mark an ad removed.
      canMarkRemoved: await isOwner(ctx, access.userId),
      models: board.models ?? [],
      keySpecs: board.keySpecs ?? [],
      ...(await boardListings(ctx, board)),
    };
  },
});

// Upgrade existing boards in small batches on first use. Multiple tabs can
// submit the same ids, and a car may have been deleted in the meantime.
export const upgrade = mutation({
  args: { listingIds: v.array(v.id("listings")) },
  handler: async (ctx, { listingIds }) => {
    const access = await viewerAccess(ctx);
    if (!access || listingIds.length > upgradeBatchSize) throw appError("invalid", "Invalid board upgrade");
    for (const id of listingIds) {
      if (await boardItem(ctx, access.boardId, id)) await upgradeListing(ctx, id);
    }
  },
});

export const listing = query({
  args: { listingId: v.string() },
  handler: async (ctx, { listingId }) => {
    const access = await viewerAccess(ctx);
    return access && listingDetail(ctx, access.boardId, listingId);
  },
});

// Each move into the same gap halves it. When two neighbours end up closer than this, or equal
// because the midpoint rounded onto one of them (ranks start near Date.now(), where adjacent
// floats are about 2e-4 apart), the tier is renumbered 1, 2, 3…. The car is placed by its
// position in the lane, so the order holds either way.
const minRankGap = 1e-6;

export const move = mutation({
  args: {
    listingId: v.id("listings"),
    tier: tiers,
    // Where the app shows the car until this answers. Apps opened before `after` existed send
    // only this, and the car goes where it sorts.
    rank: v.number(),
    // The car it now follows in the tier, or null for the top.
    after: v.optional(v.union(v.id("listings"), v.null())),
  },
  handler: async (ctx, { listingId, tier, rank, after }) => {
    const { board, item } = await ownItem(ctx, listingId);
    const lane = (
      await ctx.db
        .query("boardItems")
        .withIndex("by_board", (q) => q.eq("boardId", board._id).eq("tier", tier))
        .collect()
    ).filter((other) => other._id !== item._id);
    const sorted = lane.filter((other) => other.rank < rank).length;
    // A car that left the tier meanwhile cannot be followed; then the rank decides.
    const index = after === null ? 0 : after === undefined ? sorted : lane.findIndex((o) => o.listingId === after) + 1 || sorted;
    const [prev, next] = [lane[index - 1]?.rank, lane[index]?.rank];
    const fits = (prev ?? -Infinity) < rank && rank < (next ?? Infinity);
    const placed = lane.toSpliced(index, 0, { ...item, rank: fits ? rank : rankBetween(prev, next) });
    const crowded = placed.some((entry, i) => i > 0 && !(entry.rank - placed[i - 1].rank > minRankGap));
    for (const [i, entry] of placed.entries()) {
      const spaced = crowded ? i + 1 : entry.rank;
      if (entry._id === item._id) await ctx.db.patch("boardItems", item._id, { tier, rank: spaced });
      else if (entry.rank !== spaced) await ctx.db.patch("boardItems", entry._id, { rank: spaced });
    }
  },
});

// The user knows the ad is gone (sold, withdrawn) before a re-check finds it. The car keeps
// its tier, notes and history; the board hides it until asked to show removed ads.
export const markRemoved = mutation({
  args: { listingId: v.id("listings") },
  handler: async (ctx, { listingId }) => {
    const { userId } = await ownItem(ctx, listingId);
    if (!(await isOwner(ctx, userId))) throw appError("invalid", "Only the board's owner can mark an ad removed for now.");
    await recordRemoved(ctx, (await ctx.db.get("listings", listingId))!, "web");
  },
});

// Undoes a removal the user knows was wrong: the ad is still up. The listing keeps its last
// data, and re-checks resume on their usual schedule, which confirms it.
export const putBack = mutation({
  args: { listingId: v.id("listings") },
  handler: async (ctx, { listingId }) => {
    const { userId } = await ownItem(ctx, listingId);
    if (!(await isOwner(ctx, userId))) throw appError("invalid", "Only the board's owner can put an ad back for now.");
    const listing = (await ctx.db.get("listings", listingId))!;
    if (listing.status !== "removed") return;
    const now = Date.now();
    // Failures from before it was removed say nothing about the ad now.
    await ctx.db.patch("listings", listingId, {
      status: "available",
      removedAt: undefined,
      lastChangedAt: now,
      lastFailedCheckAt: undefined,
      failingSince: undefined,
      failureReason: undefined,
    });
    await ctx.db.insert("snapshots", { listingId, capturedAt: now, capturedBy: "web", status: "available", data: await fullData(ctx, listing.current) });
  },
});

// Takes the car off the user's board. The listing is shared by every board that tracks it,
// so its history and stored photos are deleted only once no board tracks it any more.
export const remove = mutation({
  args: { listingId: v.id("listings") },
  handler: async (ctx, { listingId }) => {
    const { board, item } = await ownItem(ctx, listingId);
    await ctx.db.delete("boardItems", item._id);
    // Adding the car again starts it unshared, so an old link never comes back to life.
    await stopSharing(ctx, board._id, listingId);
    // Agents may not add it back unless the user shares it again (see listings.save).
    const { source, externalId, current } = (await ctx.db.get("listings", listingId))!;
    const deleted = await ctx.db
      .query("deletedCars")
      .withIndex("by_board_source_external", (q) => q.eq("boardId", board._id).eq("source", source).eq("externalId", externalId))
      .unique();
    if (!deleted) await ctx.db.insert("deletedCars", { boardId: board._id, source, externalId });
    const tracked = await ctx.db
      .query("boardItems")
      .withIndex("by_listing", (q) => q.eq("listingId", listingId))
      .first();
    if (tracked) return;

    const snapshots = await ctx.db
      .query("snapshots")
      .withIndex("by_listing", (q) => q.eq("listingId", listingId))
      .collect();
    for (const snapshot of snapshots) await ctx.db.delete("snapshots", snapshot._id);
    const photos = await ctx.db
      .query("photos")
      .withIndex("by_listing", (q) => q.eq("listingId", listingId))
      .collect();
    for (const photo of photos) {
      if (photo.storageId) await ctx.storage.delete(photo.storageId);
      await ctx.db.delete("photos", photo._id);
    }
    if ("extrasId" in current) await ctx.db.delete("listingExtras", current.extrasId);
    await ctx.db.delete("listings", listingId);
  },
});

export const setModel = mutation({
  args: { listingId: v.id("listings"), modelId: v.union(v.string(), v.null()) },
  handler: async (ctx, { listingId, modelId }) => {
    const { board, item } = await ownItem(ctx, listingId);
    if (modelId !== null && !(board.models ?? []).some((m) => m.id === modelId)) {
      throw appError("invalid", "Unknown model");
    }
    await ctx.db.patch("boardItems", item._id, { modelId: modelId ?? undefined });
  },
});

// null clears the user's value (back to unknown, or to what the listing says).
// A choice value that is not yet on the list is added to it.
export const setSpecValue = mutation({
  args: {
    listingId: v.id("listings"),
    specId: v.string(),
    value: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { listingId, specId, value }) => {
    const { board, item } = await ownItem(ctx, listingId);
    const specs = board.keySpecs ?? [];
    const spec = specs.find((s) => s.id === specId);
    if (!spec) throw appError("invalid", "Unknown key spec");

    const { [specId]: _, ...rest } = item.specValues ?? {};
    if (value === null) {
      await ctx.db.patch("boardItems", item._id, { specValues: rest });
      return;
    }
    const trimmed = value.trim();
    // "manual" when "Manual" exists reuses it: a case-only twin would make the choice
    // ambiguous for listing suggestions (they match case-insensitively).
    const clean = spec.choices.find((c) => c.toLowerCase() === trimmed.toLowerCase()) ?? trimmed;
    if (spec.kind === "check" && clean !== "yes" && clean !== "no") throw appError("invalid", "Use yes or no");
    if (spec.kind === "choice") {
      if (!clean || clean.length > 60) throw appError("invalid", "Choices are 1–60 characters");
      if (!spec.choices.includes(clean)) {
        const keySpecs = specs.map((s) => (s.id === specId ? { ...s, choices: [...s.choices, clean] } : s));
        await ctx.db.patch("boards", board._id, { keySpecs });
        await updateSuggestions(ctx, board._id, keySpecs);
      }
    }
    await ctx.db.patch("boardItems", item._id, { specValues: { ...rest, [specId]: clean } });
  },
});

export const saveSettings = mutation({
  args: { models: v.array(boardModel), keySpecs: v.array(keySpec) },
  handler: async (ctx, { models, keySpecs }) => {
    const access = await viewerAccess(ctx);
    if (!access) throw appError("not_found", "Board not found");
    const clean = cleanSettings(models, keySpecs);
    const board = (await ctx.db.get("boards", access.boardId))!;
    await ctx.db.patch("boards", access.boardId, clean);
    if (suggestionRules(board.keySpecs ?? []) !== suggestionRules(clean.keySpecs)) {
      await updateSuggestions(ctx, access.boardId, clean.keySpecs);
    }
    // What was stored, so the editor can adopt it (dropped preferences, trimmed names).
    return clean;
  },
});

type Model = Infer<typeof boardModel>;
type KeySpec = Infer<typeof keySpec>;

// Model selection, preferences and budgets do not change what the text says.
function suggestionRules(specs: KeySpec[]) {
  return JSON.stringify(specs.map(({ id, kind, name, choices }) => [id, kind, name, choices]));
}

// Names and choices (including ambiguous choices) can affect every suggestion.
async function updateSuggestions(ctx: MutationCtx, boardId: Id<"boards">, specs: KeySpec[]) {
  const items = await ctx.db.query("boardItems").withIndex("by_board", (q) => q.eq("boardId", boardId)).collect();
  for (const item of items) {
    const listing = (await ctx.db.get("listings", item.listingId))!;
    const suggestions = suggestionsFor(specs, await fullData(ctx, listing.current));
    if (JSON.stringify(item.suggestions) !== JSON.stringify(suggestions)) {
      await ctx.db.patch("boardItems", item._id, { suggestions });
    }
  }
}

function cleanSettings(models: Model[], keySpecs: KeySpec[]) {
  const name = (raw: string, what: string) => {
    const clean = raw.trim();
    if (!clean || clean.length > 60) throw appError("invalid", `${what} names are 1–60 characters`);
    return clean;
  };
  const uniqueIds = (ids: string[], what: string) => {
    if (new Set(ids).size !== ids.length || ids.some((id) => !/^[\w-]{1,40}$/.test(id))) {
      throw appError("invalid", `${what} ids must be unique`);
    }
  };
  if (models.length > 30 || keySpecs.length > 40) throw appError("invalid", "Too many models or key specs");
  uniqueIds(models.map((m) => m.id), "Model");
  uniqueIds(keySpecs.map((s) => s.id), "Key spec");
  const modelIds = new Set(models.map((m) => m.id));
  return {
    models: models.map((m) => ({ id: m.id, name: name(m.name, "Model"), ...criteria(m) })),
    keySpecs: keySpecs.map((s) => {
      const choices = s.kind === "choice" ? [...new Set(s.choices.map((c) => name(c, "Choice")))] : [];
      const valid = s.kind === "check" ? ["yes", "no"] : choices;
      return {
        id: s.id,
        name: name(s.name, "Key spec"),
        kind: s.kind,
        choices,
        // Drops references to models that no longer exist.
        models: s.models.filter((id) => modelIds.has(id)),
        // Keeps preferences for values and models that still exist. A preference whose
        // models were all deleted goes away; emptied, it would widen to every model.
        preferred: (s.preferred ?? [])
          .filter((p) => valid.includes(p.value))
          .filter((p) => p.models.length === 0 || p.models.some((id) => modelIds.has(id)))
          .map((p) => ({
            value: p.value,
            models: p.models.filter((id) => modelIds.has(id)),
            ...(p.avoid && { avoid: true }),
          })),
      };
    }),
  };
}

// A model's limits: whole positive numbers in a sane range, and a year range that is not
// inverted. Unset limits are left out.
function criteria(m: Model) {
  const name = m.name.trim();
  const limit = (value: number | undefined, what: string, min: number, max: number) => {
    if (value === undefined) return undefined;
    if (!Number.isInteger(value) || value < min || value > max) {
      // Years stay unformatted; large numbers get separators.
      const show = (n: number) => (n >= 10_000 ? n.toLocaleString("en-IE") : String(n));
      throw appError("invalid", `${what} for ${name} must be ${show(min)}–${show(max)}`);
    }
    return value;
  };
  const maxPrice = limit(m.maxPrice, "Budget", 1, 100_000_000);
  const minYear = limit(m.minYear, "Year", 1950, 2100);
  const maxYear = limit(m.maxYear, "Year", 1950, 2100);
  const maxMileageKm = limit(m.maxMileageKm, "Mileage", 1, 2_000_000);
  if (minYear !== undefined && maxYear !== undefined && minYear > maxYear) {
    throw appError("invalid", `The first year for ${name} is after the last`);
  }
  return {
    ...(maxPrice !== undefined && { maxPrice }),
    ...(minYear !== undefined && { minYear }),
    ...(maxYear !== undefined && { maxYear }),
    ...(maxMileageKm !== undefined && { maxMileageKm }),
  };
}

const takeItems = (items: string[]) => {
  const clean = items.map((i) => i.trim()).filter(Boolean);
  if (clean.length > 30 || clean.some((i) => i.length > 200)) throw appError("invalid", "Up to 30 items of 200 characters");
  return clean;
};

// Notes, pros and cons: the user's own take on a car. Each field is replaced when given.
export const setNotes = mutation({
  args: {
    listingId: v.id("listings"),
    notes: v.optional(v.string()),
    pros: v.optional(v.array(v.string())),
    cons: v.optional(v.array(v.string())),
  },
  handler: async (ctx, { listingId, notes, pros, cons }) => {
    const { item } = await ownItem(ctx, listingId);
    if (notes !== undefined && notes.length > 5_000) throw appError("invalid", "Notes are up to 5,000 characters");
    await ctx.db.patch("boardItems", item._id, {
      ...(notes !== undefined && { notes }),
      ...(pros !== undefined && { pros: takeItems(pros) }),
      ...(cons !== undefined && { cons: takeItems(cons) }),
    });
  },
});

// The user's home, looked up from a place name; an empty query clears it.
export const setHome = action({
  args: { query: v.string() },
  handler: async (ctx, { query }) => {
    const access = await ctx.runQuery(internal.users.viewerForWeb, {});
    if (!access) throw appError("not_found", "Board not found");
    const clean = query.trim();
    if (clean.length > 200) throw appError("invalid", "Use up to 200 characters");
    if (!clean) {
      await ctx.runMutation(internal.board.storeHome, { userId: access.userId, home: null });
      return null;
    }
    let found;
    try {
      found = await geocode(clean);
    } catch {
      throw appError("invalid", "The map search is not answering. Try again in a minute.");
    }
    if (!found) throw appError("invalid", "No place found. Try a postcode and city, or add the country.");
    const home = { query: clean, ...found };
    await ctx.runMutation(internal.board.storeHome, { userId: access.userId, home });
    return home;
  },
});

export const storeHome = internalMutation({
  args: {
    userId: v.id("users"),
    home: v.union(homeLocation, v.null()),
  },
  handler: async (ctx, { userId, home }) => {
    await ctx.db.patch("users", userId, { home: home ?? undefined });
  },
});

async function ownItem(ctx: MutationCtx, listingId: Id<"listings">) {
  const access = await viewerAccess(ctx);
  const item = access && (await boardItem(ctx, access.boardId, listingId));
  if (!access || !item) throw appError("not_found", "This listing is not on your board");
  return { board: (await ctx.db.get("boards", access.boardId))!, item, userId: access.userId };
}
