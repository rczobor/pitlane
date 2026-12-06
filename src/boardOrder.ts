import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionArgs } from "convex/server";
import { api } from "../convex/_generated/api";
import { type Tier, tiers } from "./format";
import { rankBetween } from "../shared/rank";

export { rankBetween };

// The board's order as plain data: car ids per tier, best first. Drags, the keyboard and the
// move sheet all work on this, then save one car's new tier and rank.
export type Lanes = Record<Tier, string[]>;

const tierOrder = tiers.map(({ tier }) => tier);

export function laneIds(listings: { listingId: string; tier: Tier; rank: number }[]): Lanes {
  const lanes = Object.fromEntries(tierOrder.map((tier) => [tier, [] as string[]])) as Lanes;
  for (const l of listings.toSorted((a, b) => a.rank - b.rank)) lanes[l.tier].push(l.listingId);
  return lanes;
}

export function laneOf(lanes: Lanes, id: string | undefined) {
  return tierOrder.find((tier) => id !== undefined && lanes[tier].includes(id));
}

export function isTier(id: unknown): id is Tier {
  return tierOrder.some((tier) => tier === id);
}


/** The lanes with `id` taken out of its tier and put into `tier` at `index` (clamped). */
export function placeCar(lanes: Lanes, id: string, tier: Tier, index: number): Lanes {
  const without = Object.fromEntries(tierOrder.map((t) => [t, lanes[t].filter((other) => other !== id)])) as Lanes;
  const target = without[tier];
  return { ...without, [tier]: target.toSpliced(Math.max(0, Math.min(index, target.length)), 0, id) };
}

/**
 * One step of a keyboard or sheet move, or null when the car can go no further.
 * - `tier`: up or down one tier. Going up lands at the end of the better tier and going down
 *   at the start of the worse one, as if the car crossed the edge between them.
 * - `place`: one place earlier or later in its tier; with `cross`, a step past the tier's
 *   edge moves it into the next tier the same way.
 */
export type Step = { by: "tier" | "place"; delta: -1 | 1; cross?: boolean };

export function stepCar(lanes: Lanes, id: string, step: Step) {
  const tier = laneOf(lanes, id);
  if (!tier) return null;
  const index = lanes[tier].indexOf(id);
  const next = index + step.delta;
  if (step.by === "place" && next >= 0 && next < lanes[tier].length) return placeCar(lanes, id, tier, next);
  if (step.by === "place" && !step.cross) return null;
  const neighbour = tierOrder[tierOrder.indexOf(tier) + step.delta];
  if (!neighbour) return null;
  return placeCar(lanes, id, neighbour, step.delta < 0 ? lanes[neighbour].length : 0);
}

/**
 * The tier and rank that put `id` where `lanes` has it, from its neighbours' ranks, and the
 * car it now follows (null at the top), from which the server places it.
 */
export function rankIn(lanes: Lanes, id: string, rankOf: (id: string) => number | undefined) {
  const tier = laneOf(lanes, id);
  if (!tier) return null;
  const ids = lanes[tier];
  const index = ids.indexOf(id);
  return { tier, index, after: ids[index - 1] ?? null, rank: rankBetween(rankOf(ids[index - 1]), rankOf(ids[index + 1])) };
}

/**
 * Lot numbers: each car's place in the order the board shows it, best first, from 1. The
 * catalogue's lots and the phone board's cards read the same numbers.
 */
export function lotNumbers(lanes: Lanes) {
  return new Map(tierOrder.flatMap((tier) => lanes[tier]).map((id, index) => [id, index + 1]));
}

/**
 * The cars before and after `current` in the board's order (tiers top-down, best first) among
 * `shown`, the cars a board view shows. The current car keeps its place even when the view
 * leaves it out (a car just checked off the check view), so it always has neighbours; `listed`
 * says whether the view shows it, and so whether `index` is its lot number.
 */
export function neighbours<Car extends { listingId: string; tier: Tier; rank: number }>(shown: Car[], current: Car) {
  const listed = shown.some((car) => car.listingId === current.listingId);
  const lanes = laneIds(listed ? shown : [...shown, current]);
  const ids = tierOrder.flatMap((tier) => lanes[tier]);
  const index = ids.indexOf(current.listingId);
  return { previous: ids[index - 1], next: ids[index + 1], first: ids.find((id) => id !== current.listingId), index, count: ids.length, listed };
}

/**
 * Keyboard moves on a focused car: Alt+Shift plus an arrow key (see each view for the mapping).
 * Not Alt alone: Alt+← and Alt+→ are the browser's Back and Forward on Windows and Linux.
 */
export function keyStep(
  event: { key: string; altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; preventDefault: () => void },
  map: Partial<Record<string, Step>>,
): Step | undefined {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return undefined;
  const step = map[event.key];
  if (step) event.preventDefault();
  return step;
}

export function ordinal(n: number) {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suffix}`;
}

// A move as the board and the car page show it before the server answers. The car page reads
// the tier from the car's own query and its place from the board's, so both move together:
// otherwise the board would have the car in its new tier while the page still showed the old
// one, find no place for it there, and drop the place line for a moment.
export function moveLocally(
  store: OptimisticLocalStore,
  { listingId, tier, rank }: FunctionArgs<typeof api.board.move>,
) {
  const board = store.getQuery(api.board.get, {});
  if (board) {
    store.setQuery(api.board.get, {}, {
      ...board,
      listings: board.listings.map((l) => (l.listingId === listingId ? { ...l, tier, rank } : l)),
    });
  }
  const car = store.getQuery(api.board.listing, { listingId });
  if (car) store.setQuery(api.board.listing, { listingId }, { ...car, tier });
}
