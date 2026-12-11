// @vitest-environment happy-dom
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { Id } from "../convex/_generated/dataModel";
import { boardView } from "./Board";
import type { BoardData, BoardListing } from "./format";
import { type CarStep, CarSteps } from "./ListingPage";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const car = (id: string, rank: number): BoardListing => ({
  listingId: id as Id<"listings">,
  url: `https://cars.example/${id}`,
  tier: "A",
  rank,
  status: "available",
  title: `Car ${id}`,
  price: { amount: 50_000, currency: "EUR" },
  specs: { category: "car", make: "Make", model: "Model", mileageKm: 10_000, fuel: "petrol", gearbox: "manual" },
  location: undefined,
  country: undefined,
  geo: null,
  modelId: null,
  keySpecs: [],
  coverUrl: null,
  firstPrice: { amount: 50_000, currency: "EUR" },
  notes: "",
  pros: [],
  cons: [],
  firstSeenAt: 0,
  lastCheckedAt: 0,
  removedAt: undefined,
});

const board: BoardData = {
  name: "Board",
  home: null,
  canMarkRemoved: true,
  models: [],
  keySpecs: [],
  listings: [car("a", 1), car("b", 2), car("c", 3)],
};

test("board and car navigation share the active, all and removed views", () => {
  const active = car("a", 1);
  const removed = { ...car("b", 2), status: "removed" } satisfies BoardListing;
  const mixed = { ...board, listings: [active, removed] };
  expect(boardView(mixed, {}).visible).toEqual([active]);
  expect(boardView(mixed, { removed: true }).visible).toEqual([active, removed]);
  expect(boardView(mixed, { removed: "only" }).visible).toEqual([removed]);
});

test("stepping between cars keeps focus on the arrow used", async () => {
  // The car page as ListingRoute routes it: built anew for each car, under a route that stays.
  const rootRoute = createRootRoute();
  const listingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/listings/$listingId",
    component: function Page() {
      const { listingId } = listingRoute.useParams();
      const steppedRef = useRef<CarStep | null>(null);
      return <CarSteps key={listingId} board={board} listingId={listingId} steppedRef={steppedRef} />;
    },
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([listingRoute]),
    history: createMemoryHistory({ initialEntries: ["/listings/a"] }),
  });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<RouterProvider router={router} />));
  const focused = () => document.activeElement?.getAttribute("aria-label");
  const press = async (label: string, to: string) => {
    const arrow = document.querySelector<HTMLAnchorElement>(`a[aria-label="${label}"]`);
    expect(arrow).not.toBeNull();
    arrow!.focus();
    await act(async () => {
      arrow!.click();
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(to));
    });
  };

  await press("Next car: Car b", "/listings/b");
  expect(focused()).toBe("Next car: Car c");
  // The last car has no next arrow, so the previous one takes focus.
  await press("Next car: Car c", "/listings/c");
  expect(focused()).toBe("Previous car: Car b");
  await press("Previous car: Car b", "/listings/b");
  expect(focused()).toBe("Previous car: Car a");

  act(() => root.unmount());
});
