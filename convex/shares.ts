import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { appError } from "./errors";
import { applicableSpecs } from "./keySpecs";
import { boardItem, listingDetail } from "./listings";
import { viewerAccess } from "./users";
import { distanceKm } from "../shared/geo";

// Read-only links to one car, for someone without an account. A car has at most one link;
// stopping it deletes the link, and sharing again makes a new one.

// The signed-in user's link for this car, or null while it is not shared.
export const forListing = query({
  args: { listingId: v.id("listings") },
  handler: async (ctx, { listingId }) => {
    const access = await viewerAccess(ctx);
    return (access && (await findLink(ctx, access.boardId, listingId))?.token) ?? null;
  },
});

export const create = mutation({
  args: { listingId: v.id("listings") },
  handler: async (ctx, { listingId }) => {
    const access = await viewerAccess(ctx);
    if (!access || !(await boardItem(ctx, access.boardId, listingId))) {
      throw appError("not_found", "This listing is not on your board");
    }
    const existing = await findLink(ctx, access.boardId, listingId);
    if (existing) return existing.token;
    const token = newToken();
    await ctx.db.insert("shareLinks", { boardId: access.boardId, listingId, token });
    return token;
  },
});

export const stop = mutation({
  args: { listingId: v.id("listings") },
  handler: async (ctx, { listingId }) => {
    const access = await viewerAccess(ctx);
    if (!access) throw appError("not_found", "Board not found");
    await stopSharing(ctx, access.boardId, listingId);
  },
});

// The shared car for anyone holding the link, signed in or not: the car page's data, notes
// included. Of the board it sends only this car's model and the key specs and preferences
// that apply to it, so other models' budgets stay private. The owner's home stays private
// too: only the car's distance from it goes out, rounded to 20 km. Exact distances from a few
// shared cars, whose sellers' places are on their pages, would pin the home down.
export const car = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const link = await ctx.db
      .query("shareLinks")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    const car = link && (await listingDetail(ctx, link.boardId, link.listingId));
    if (!link || !car) return null;
    const board = (await ctx.db.get("boards", link.boardId))!;
    const home = (await ctx.db.get("users", board.ownerId))?.home;
    const { modelId } = car;
    // An applicable model list names this car's model, or none (every model).
    const thisModel = (ids: string[]) => ids.filter((id) => id === modelId);
    return {
      car,
      models: (board.models ?? []).filter((m) => m.id === modelId),
      keySpecs: applicableSpecs(board.keySpecs ?? [], modelId ?? undefined).map((spec) => ({
        ...spec,
        // Only the editor offers choices; the list holds values added for other cars.
        choices: [],
        models: thisModel(spec.models),
        ...(spec.preferred && {
          preferred: spec.preferred
            .filter((p) => p.models.length === 0 || (modelId !== null && p.models.includes(modelId)))
            .map((p) => ({ ...p, models: thisModel(p.models) })),
        }),
      })),
      distanceKm: home && car.geo ? Math.round(distanceKm(home, car.geo) / 20) * 20 : null,
    };
  },
});

export async function stopSharing(ctx: MutationCtx, boardId: Id<"boards">, listingId: Id<"listings">) {
  const link = await findLink(ctx, boardId, listingId);
  if (link) await ctx.db.delete("shareLinks", link._id);
}

function findLink(ctx: QueryCtx, boardId: Id<"boards">, listingId: Id<"listings">) {
  return ctx.db
    .query("shareLinks")
    .withIndex("by_board_listing", (q) => q.eq("boardId", boardId).eq("listingId", listingId))
    .unique();
}

// 128 random bits, URL-safe. The link is the only key, so it must not be guessable; Convex
// seeds each run's generator unpredictably.
function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
