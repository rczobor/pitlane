import { expect, test } from "vitest";
import type { Id } from "../convex/_generated/dataModel";
import { keyStep, type Lanes, lotNumbers, moveLocally, neighbours, ordinal, rankIn, stepCar } from "./boardOrder";

const lanes: Lanes = { S: ["s1"], A: ["a1", "a2"], B: [], watching: ["w1"], rejected: [] };

test("moving a car up a tier lands it at the end of the better tier, down at the start of the worse one", () => {
  expect(stepCar(lanes, "a1", { by: "tier", delta: -1 })).toMatchObject({ S: ["s1", "a1"], A: ["a2"] });
  expect(stepCar(lanes, "a2", { by: "tier", delta: 1 })).toMatchObject({ A: ["a1"], B: ["a2"] });
  expect(stepCar(lanes, "s1", { by: "tier", delta: -1 })).toBeNull();
});

test("reordering stays in the tier unless it may cross the edge", () => {
  expect(stepCar(lanes, "a2", { by: "place", delta: -1 })).toMatchObject({ A: ["a2", "a1"] });
  expect(stepCar(lanes, "a1", { by: "place", delta: -1 })).toBeNull();
  expect(stepCar(lanes, "a1", { by: "place", delta: -1, cross: true })).toMatchObject({ S: ["s1", "a1"], A: ["a2"] });
});

test("a moved car is ranked between its new neighbours", () => {
  const ranks: Record<string, number> = { s1: 1, a1: 10, a2: 20, w1: 30 };
  const moved = stepCar(lanes, "w1", { by: "tier", delta: -1 })!;
  expect(moved.B).toEqual(["w1"]);
  const placed = stepCar(lanes, "a2", { by: "place", delta: -1 })!;
  expect(rankIn(placed, "a2", (id) => ranks[id])).toEqual({ tier: "A", index: 0, after: null, rank: 9 });
  expect(rankIn(stepCar(placed, "a2", { by: "place", delta: 1 })!, "a2", (id) => ranks[id])).toMatchObject({ after: "a1" });
  expect(rankIn(stepCar(lanes, "w1", { by: "place", delta: -1, cross: true })!, "w1", (id) => ranks[id])).toMatchObject({
    tier: "B",
    rank: expect.any(Number),
  });
});

test("lot numbers follow the board's order, best tier first", () => {
  const lots = lotNumbers({ S: ["s1"], A: ["a1", "a2"], B: [], watching: ["w1"], rejected: ["r1"] });
  expect([...lots]).toEqual([
    ["s1", 1],
    ["a1", 2],
    ["a2", 3],
    ["w1", 4],
    ["r1", 5],
  ]);
});

test("ordinals", () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal)).toEqual([
    "1st",
    "2nd",
    "3rd",
    "4th",
    "11th",
    "12th",
    "13th",
    "21st",
    "22nd",
    "103rd",
  ]);
});

test("a move shows on the board and on the car's page together, before the server answers", () => {
  const queries = new Map<string, unknown>([
    ["board", { listings: [{ listingId: "a1", tier: "A", rank: 10 }, { listingId: "w1", tier: "watching", rank: 30 }] }],
    ["listing:a1", { listingId: "a1", tier: "A", title: "Car" }],
  ]);
  const key = (args: Record<string, unknown>) => ("listingId" in args ? `listing:${String(args.listingId)}` : "board");
  // The two queries this update touches, keyed by their arguments.
  const store = {
    getQuery: (_query: unknown, args: Record<string, unknown>) => queries.get(key(args)),
    setQuery: (_query: unknown, args: Record<string, unknown>, value: unknown) => void queries.set(key(args), value),
    getAllQueries: () => [],
  } as unknown as Parameters<typeof moveLocally>[0];

  moveLocally(store, { listingId: "a1" as Id<"listings">, tier: "S", rank: 5 });

  expect(queries.get("board")).toMatchObject({ listings: [{ listingId: "a1", tier: "S", rank: 5 }, { tier: "watching" }] });
  expect(queries.get("listing:a1")).toMatchObject({ tier: "S", title: "Car" });
});

test("a car's neighbours follow the board's order, and a car the view leaves out keeps its place", () => {
  const car = (listingId: string, tier: "S" | "A" | "watching", rank: number) => ({ listingId, tier, rank });
  const shown = [car("w1", "watching", 1), car("a2", "A", 2), car("s1", "S", 5), car("a1", "A", 1)];
  expect(neighbours(shown, shown[3])).toMatchObject({ previous: "s1", next: "a2", index: 1, count: 4, listed: true });
  expect(neighbours(shown, shown[2])).toMatchObject({ previous: undefined, next: "a1", first: "a1" });
  // Just checked off the check view: still between its old neighbours, not counted as a lot.
  const checked = car("a3", "A", 3);
  expect(neighbours(shown, checked)).toMatchObject({ previous: "a2", next: "w1", listed: false });
});

test("Alt+Shift+arrow moves a focused car; Alt+arrow alone stays the browser's Back and Forward", () => {
  const map = { ArrowUp: { by: "place", delta: -1 } } as const;
  const press = (key: string, mods: { altKey?: boolean; shiftKey?: boolean }) => {
    let prevented = false;
    const step = keyStep(
      { key, altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, preventDefault: () => (prevented = true), ...mods },
      map,
    );
    return { step, prevented };
  };
  expect(press("ArrowUp", { altKey: true, shiftKey: true })).toEqual({ step: map.ArrowUp, prevented: true });
  expect(press("ArrowUp", { altKey: true })).toEqual({ step: undefined, prevented: false });
  expect(press("ArrowLeft", { altKey: true, shiftKey: true })).toEqual({ step: undefined, prevented: false });
});
