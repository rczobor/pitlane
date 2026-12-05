import { useSyncExternalStore } from "react";

// One subscribe function per query, so React keeps its subscription across renders.
const subscribers = new Map<string, (listener: () => void) => () => void>();

/** Whether the media query matches now; re-renders when that changes. */
export function useMediaQuery(query: string) {
  let subscribe = subscribers.get(query);
  if (!subscribe) {
    subscribe = (listener) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", listener);
      return () => list.removeEventListener("change", listener);
    };
    subscribers.set(query, subscribe);
  }
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}
