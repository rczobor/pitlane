import { useMutation } from "convex/react";
import { Minus, Plus, X } from "lucide-react";
import { useBlocker } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Id } from "../convex/_generated/dataModel";
import { api } from "../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { saving } from "./SaveFailure";

type Props = { listingId: Id<"listings">; notes: string; pros: string[]; cons: string[] };

// The user's own take on a car. Notes save shortly after typing stops and when the field
// loses focus; pros and cons save on every change.
export function YourTake({ listingId, notes, pros, cons }: Props) {
  // Applied locally at once, so a save followed quickly by another (an edit committed on
  // blur by a click on another item's ×) builds on the first instead of undoing it.
  const setNotes = useMutation(api.board.setNotes).withOptimisticUpdate((store, { listingId, ...take }) => {
    const listing = store.getQuery(api.board.listing, { listingId });
    if (listing) store.setQuery(api.board.listing, { listingId }, { ...listing, ...take });
  });
  const [draft, setDraft] = useState(notes);
  const [state, setState] = useState<"saved" | "saving" | "error" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The typed value not yet sent, if any.
  const pending = useRef<string | null>(null);

  const saveNotes = (value: string) => {
    clearTimeout(timer.current);
    pending.current = null;
    if (value === notes) return;
    setState("saving");
    setNotes({ listingId, notes: value }).then(
      () => setState("saved"),
      () => {
        // Kept as unsent, so leaving the page or Retry sends it again (unless newer text is waiting).
        pending.current ??= value;
        setState("error");
      },
    );
  };
  // Flush on leaving the page, so a note typed just before navigating is not lost. The page is
  // gone by the time it answers, so a refusal shows as the app-wide message.
  const flush = useEffectEvent(() => {
    // The debounce would otherwise send the same note again after the page has gone.
    clearTimeout(timer.current);
    const value = pending.current;
    if (value !== null && value !== notes) void saving(setNotes({ listingId, notes: value }), "the note");
  });
  useEffect(() => () => flush(), []);
  // Closing the tab or reloading would drop a note that is not saved yet; the browser asks first.
  useBlocker({
    shouldBlockFn: () => false,
    enableBeforeUnload: () => pending.current !== null || state === "saving",
  });

  return (
    <section aria-labelledby="your-take" className="space-y-4">
      <div>
        <h2 id="your-take" className="font-semibold">
          Your take
        </h2>
        <Separator className="mt-3" />
      </div>
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <Label htmlFor="notes">Notes</Label>
          <p role="status" className="flex items-baseline gap-2 text-xs text-muted-foreground">
            {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : state === "error" ? "Not saved." : ""}
            {state === "error" && (
              <Button type="button" variant="link" size="sm" className="touch-target h-auto px-0 text-xs" onClick={() => saveNotes(draft)}>
                Retry
              </Button>
            )}
          </p>
        </div>
        <Textarea
          id="notes"
          value={draft}
          maxLength={5_000}
          rows={4}
          placeholder="What you noticed, questions for the seller, what to check at the viewing…"
          onChange={(event) => {
            const value = event.target.value;
            setDraft(value);
            setState(null);
            pending.current = value;
            clearTimeout(timer.current);
            timer.current = setTimeout(() => saveNotes(value), 800);
          }}
          onBlur={() => saveNotes(draft)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <ItemList
          label="Pros"
          icon={<Plus className="size-3.5" aria-hidden />}
          items={pros}
          onChange={(next) => saving(setNotes({ listingId, pros: next }), "the pros")}
        />
        <ItemList
          label="Cons"
          icon={<Minus className="size-3.5" aria-hidden />}
          items={cons}
          onChange={(next) => saving(setNotes({ listingId, cons: next }), "the cons")}
        />
      </div>
    </section>
  );
}

// The take for someone else to read (a shared link): notes, pros and cons as text, and
// nothing at all when the owner has written none.
export function TakeReadout({ notes, pros, cons }: Omit<Props, "listingId">) {
  if (!notes.trim() && pros.length === 0 && cons.length === 0) return null;
  const list = (label: string, icon: React.ReactNode, items: string[]) =>
    items.length > 0 && (
      <div className="space-y-2">
        <p className="text-sm font-medium">{label}</p>
        <ul aria-label={label} className="space-y-1">
          {items.map((item, i) => (
            <li key={i} className="flex items-start gap-2 text-sm">
              <span className="mt-1 shrink-0 text-muted-foreground">{icon}</span>
              <span className="min-w-0 break-words">{item}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <section aria-labelledby="owner-take" className="space-y-4">
      <div>
        <h2 id="owner-take" className="font-semibold">
          Owner's take
        </h2>
        <Separator className="mt-3" />
      </div>
      {notes.trim() && <p className="max-w-[70ch] text-sm leading-relaxed break-words whitespace-pre-line">{notes}</p>}
      {(pros.length > 0 || cons.length > 0) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {list("Pros", <Plus className="size-3.5" aria-hidden />, pros)}
          {list("Cons", <Minus className="size-3.5" aria-hidden />, cons)}
        </div>
      )}
    </section>
  );
}

function ItemList({
  label,
  icon,
  items,
  onChange,
}: {
  label: string;
  icon: React.ReactNode;
  items: string[];
  /** Resolves false when the save failed (and the list went back to the saved one). */
  onChange: (items: string[]) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const value = draft.trim();
    setDraft("");
    // A refused item comes back into the field, unless something new was typed there meanwhile.
    if (value) void onChange([...items, value]).then((saved) => saved || setDraft((now) => now || value));
  };
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const remove = (i: number) => {
    // Rows are keyed by position, so a focused × stays put for the item that moves up; only
    // the last row unmounts, and its focus goes to the row above, or to the field.
    if (i === items.length - 1) {
      const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>("button[data-remove]");
      (buttons?.[i - 1] ?? inputRef.current)?.focus();
    }
    void onChange(items.filter((_, j) => j !== i));
  };
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{label}</p>
      {items.length > 0 && (
        <ul ref={listRef} aria-label={label} className="space-y-1">
          {items.map((item, i) => (
            // Keyed by position so an item's row, and its focus, survive saving an edit.
            // On phones each row is 44px tall and its × fills that height: a tap box larger than
            // the × would reach the next row's ×, rows being only 4px apart.
            <li key={i} className="flex items-start gap-2 text-sm max-sm:min-h-11 max-sm:items-center">
              <span className="mt-1 shrink-0 text-muted-foreground max-sm:mt-0">{icon}</span>
              <ItemText
                item={item}
                label={`${label.toLowerCase().slice(0, -1)}: ${item}`}
                onSave={(value) => void onChange(items.with(i, value))}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${label.toLowerCase().slice(0, -1)}: ${item}`}
                data-remove
                className="max-sm:size-11"
                onClick={() => remove(i)}
              >
                <X aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <Input
          ref={inputRef}
          aria-label={`Add to ${label.toLowerCase()}`}
          value={draft}
          maxLength={200}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={`Add to ${label.toLowerCase()}`}
          className="h-9"
        />
        <Button type="submit" variant="outline" size="sm" className="h-9" disabled={!draft.trim()}>
          Add
        </Button>
      </form>
    </div>
  );
}

// An item reads as plain text; clicking it swaps in an input. Enter or leaving the field
// saves, Escape cancels, and an emptied item keeps its old text (remove it with ×).
// Closing with a key puts focus back on the item, so keyboard users keep their place.
function ItemText({ item, label, onSave }: { item: string; label: string; onSave: (value: string) => void }) {
  const [mode, setMode] = useState<"view" | "edit" | "keyClosed">("view");
  // Enter and Escape close the input, and its blur on the way out must not save again.
  const closed = useRef(false);
  const close = (value: string | null, next: "view" | "keyClosed") => {
    if (closed.current) return;
    closed.current = true;
    setMode(next);
    const text = value?.trim();
    if (text && text !== item) onSave(text);
  };
  if (mode !== "edit") {
    return (
      <button
        type="button"
        autoFocus={mode === "keyClosed"}
        aria-label={`Edit ${label}`}
        className="-mx-1 min-w-0 flex-1 cursor-text rounded px-1 text-left break-words hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        onClick={() => {
          closed.current = false;
          setMode("edit");
        }}
      >
        {item}
      </button>
    );
  }
  return (
    <Input
      aria-label={`Edit ${label}`}
      defaultValue={item}
      maxLength={200}
      autoFocus
      className="-mx-1 -my-1.5 h-8 min-w-0 flex-1 px-1"
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          // Otherwise the same keypress activates the item that just took focus and reopens it.
          event.preventDefault();
          close(event.currentTarget.value, "keyClosed");
        }
        if (event.key === "Escape") close(null, "keyClosed");
      }}
      onBlur={(event) => close(event.currentTarget.value, "view")}
    />
  );
}
