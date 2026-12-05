import { ConvexError } from "convex/values";
import { X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";

// Most edits show on screen at once and save in the background (Convex's optimistic updates).
// When a save fails, the screen quietly falls back to what the server has, so the change would
// vanish without a word; `saving` says so instead, in one message at the foot of the screen.
let message: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
function show(next: string | null) {
  message = next;
  clearTimeout(timer);
  // Long enough to read twice; a later failure replaces it and starts the wait again.
  if (next) timer = setTimeout(() => show(null), 12_000);
  for (const listener of listeners) listener();
}

/** Resolves true once saved; on failure shows "Couldn't save <what>" with the server's reason. */
export function saving(save: Promise<unknown>, what: string): Promise<boolean> {
  return save.then(
    () => true,
    (error: unknown) => {
      const reason = error instanceof ConvexError ? String(error.data.message) : "Check the connection and try again.";
      show(`Couldn't save ${what}. ${reason}`);
      return false;
    },
  );
}

/**
 * The failure message, stacked above the update prompt. The alert region stays mounted, so a
 * screen reader announces each message as it arrives.
 */
export function SaveFailure() {
  const text = useSyncExternalStore(subscribe, () => message);
  return (
    <div role="alert">
      {text && (
        // mb-2: the stack has no gap, so the empty region takes no room.
        <div className="pointer-events-auto mb-2 flex items-start justify-between gap-3 rounded-lg bg-slab py-2 pr-2 pl-4 text-sm text-slab-foreground shadow-lg">
          <p className="py-1">{text}</p>
          <Button size="icon-sm" variant="secondary" aria-label="Dismiss" onClick={() => show(null)}>
            <X aria-hidden />
          </Button>
        </div>
      )}
    </div>
  );
}
