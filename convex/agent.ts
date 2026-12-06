import { ConvexError } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import type { AppErrorData } from "./errors";
import { snapshotInput } from "../shared/listing";

// What agents can do through the MCP server. Each returns an HTTP-style status and a
// JSON body; the MCP tools turn any status of 400 or more into an error result.

export type Owner = { boardId: Id<"boards">; capturedBy: string };
export type Result = { status: number; body: unknown };

export async function saveSnapshot(ctx: ActionCtx, owner: Owner, input: unknown): Promise<Result> {
  const parsed = snapshotInput.safeParse(input);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: "Invalid listing",
        issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join("."), message })),
      },
    };
  }
  try {
    if (parsed.data.status === "removed") {
      return ok(await ctx.runMutation(internal.listings.markRemoved, { ...owner, url: parsed.data.url }));
    }
    if (parsed.data.status === "failed") {
      const { url, reason } = parsed.data;
      return ok(await ctx.runMutation(internal.listings.markFailed, { boardId: owner.boardId, url, reason }));
    }
    const { status: _, url, recheck, ...data } = parsed.data;
    return ok(await ctx.runMutation(internal.listings.save, { ...owner, url, data, recheck }));
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    const { code, message }: AppErrorData = error.data;
    return { status: code === "not_found" ? 404 : 400, body: { error: message } };
  }
}

// Agents record listing facts; the user's own take on a car (notes, pros, cons) is not theirs
// to read. The same agent reads seller-written pages, which could talk it into sending
// whatever it holds elsewhere, such as the most the user would pay.
const withoutTake = <T extends { notes: string; pros: string[]; cons: string[] }>({ notes: _, pros: __, cons: ___, ...facts }: T) =>
  facts;

export const listListings = async (ctx: ActionCtx, boardId: Id<"boards">) =>
  ok({ listings: (await ctx.runQuery(internal.listings.listForBoard, { boardId })).map(withoutTake) });

// The listings due for a re-check, least recently tried first. Agents work through this list rather
// than choosing what to fetch, so the app sets the pace.
export const listDue = async (ctx: ActionCtx, boardId: Id<"boards">) =>
  ok({ due: await ctx.runQuery(internal.listings.listDue, { boardId, now: Date.now() }) });

// Listings the user shared from their phone; capturing one with save_listing clears it.
export async function listPendingCaptures(ctx: ActionCtx, boardId: Id<"boards">) {
  const pending = await ctx.runQuery(internal.captures.listPending, { boardId });
  return ok({ pending: pending.map(({ url, sharedAt }) => ({ url, sharedAt })) });
}

export async function getListing(ctx: ActionCtx, boardId: Id<"boards">, listingId: string) {
  const listing = await ctx.runQuery(internal.listings.getForBoard, { boardId, listingId });
  return listing ? ok(withoutTake(listing)) : { status: 404, body: { error: "Listing not found" } };
}

const ok = (body: unknown): Result => ({ status: 200, body });
