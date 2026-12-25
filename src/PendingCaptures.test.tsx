// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { Id } from "../convex/_generated/dataModel";
import { PendingCaptures } from "./PendingCaptures";

vi.mock("convex/react", () => ({ useMutation: () => undefined }));

test("the pending list stays expanded when the board remounts for scroll restoration", () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const pending = [{
    requestId: "pending" as Id<"captureRequests">,
    url: "https://cars.example/1",
    externalId: "1",
    title: null,
    sharedAt: 0,
  }];
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () => act(() => root.render(<PendingCaptures pending={pending} />));
  render();
  const list = container.querySelector("details")!;
  expect(list.open).toBe(false);
  list.open = true;
  list.dispatchEvent(new Event("toggle"));
  act(() => root.render(null));
  render();
  expect(container.querySelector("details")?.open).toBe(true);
  act(() => root.unmount());
});
