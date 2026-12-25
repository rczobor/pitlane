import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";
import type { Id } from "../convex/_generated/dataModel";
import { api } from "../convex/_generated/api";
import { Button, buttonVariants } from "@/components/ui/button";
import { Kbd as KbdBase } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { preferredFor } from "../shared/fit";
import type { BoardSpecs, ResolvedSpec } from "./format";
import { Gallery, galleryColumns } from "./Gallery";
import { saving } from "./SaveFailure";
import { OtherChoice, preferenceLabel } from "./SpecEditor";

type Props = {
  listingId: Id<"listings">;
  title: string;
  modelId: string | null;
  keySpecs: ResolvedSpec[];
  photos: { url: string; sourceUrl: string }[];
  removed: boolean;
  removedAt?: number;
  board: BoardSpecs;
  onDone: () => void;
  theatre: boolean;
  onTheatreToggle: () => void;
  // The next car with key specs to check, offered once this one is done.
  next?: { listingId: string; title: string };
};

// One spec at a time beside the photos, for checking what the listing claims (or leaves
// out) against what the pictures show; the full-screen viewer shows the same step beside
// the photo. Keys: 1–9 pick a value, Enter confirms the listing's value, → / J skip,
// ← / K go back, Esc leaves. The gallery adds F (full screen) and T (theatre mode). In the
// viewer the arrows step through photos and Esc closes it, so only J and K skip and go back.
// Keyboard hints are noise on touch screens, where there are no keys to press.
const Kbd = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <KbdBase className={cn("hidden sm:[@media(hover:hover)]:inline-flex", className)}>{children}</KbdBase>
);

export function CheckMode({
  listingId,
  title,
  modelId,
  keySpecs,
  photos,
  removed,
  removedAt,
  board,
  onDone,
  theatre,
  onTheatreToggle,
  next,
}: Props) {
  const setValue = useMutation(api.board.setSpecValue);
  // The queue is fixed on entry, so confirming a spec does not reshuffle what is left.
  const [queue] = useState(() => keySpecs.filter((s) => s.source !== "you").map((s) => s.id));
  const [position, setPosition] = useState(0);
  // The specs given a value this visit, so the end can say what was skipped.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  // Every step of the queue: the page lays them all out, one visible, so the actions under
  // them never move as the steps' values wrap onto more or fewer rows.
  const steps = queue.flatMap((id) => {
    const spec = keySpecs.find((s) => s.id === id);
    if (!spec) return [];
    const def = board.keySpecs.find((s) => s.id === id);
    const options =
      spec.kind === "check"
        ? [
            { value: "yes", label: "Yes" },
            { value: "no", label: "No" },
          ]
        : (def?.choices ?? []).map((c) => ({ value: c, label: c }));
    return [{ spec, options, preferred: preferredFor(def, modelId) }];
  });
  const spec = steps[position]?.spec;
  const options = steps[position]?.options ?? [];

  const advance = () => setPosition((p) => Math.min(p + 1, queue.length));
  const back = () => setPosition((p) => Math.max(p - 1, 0));
  const pick = (value: string) => {
    if (!spec) return;
    const id = spec.id;
    setAnswered((done) => new Set(done).add(id));
    // A refused save takes the spec back out, so the end never counts it as set.
    void saving(setValue({ listingId, specId: id, value }), spec.name).then((saved) => {
      if (!saved) setAnswered((done) => new Set([...done].filter((other) => other !== id)));
    });
    advance();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Typing a new choice must not trigger shortcuts, and Enter on a focused control
      // (Skip, Back, a value, a photo) does what that control says. The photo gallery
      // claims the arrow keys while it has focus, and the full-screen photo viewer
      // (a dialog) claims every key, Escape included.
      if (event.defaultPrevented || event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const dialog = event.target instanceof Element ? event.target.closest('[role="dialog"]') : null;
      if (dialog && (!dialog.hasAttribute("data-photo-viewer") || event.key === "Escape" || event.key.startsWith("Arrow"))) {
        return;
      }
      if (event.key === "Enter" && (event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement)) {
        return;
      }
      if (event.key === "Escape") onDone();
      else if (event.key === "ArrowRight" || event.key === "j") advance();
      else if (event.key === "ArrowLeft" || event.key === "k") back();
      else if (event.key === "Enter" && spec?.source === "listing" && spec.value) pick(spec.value);
      else if (/^[1-9]$/.test(event.key) && options[Number(event.key) - 1]) pick(options[Number(event.key) - 1].value);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const step = (inViewer: boolean) => (
    <CheckStep
      steps={steps}
      position={position}
      answered={answered}
      pick={pick}
      advance={advance}
      back={back}
      inViewer={inViewer}
      next={inViewer ? undefined : next}
    />
  );
  return (
    <div className={cn("mt-4 grid gap-8 lg:items-start", galleryColumns(theatre && photos.length > 0))}>
      {/* Pinned, so the photo stays in view while answering. */}
      <Gallery
        photos={photos}
        removed={removed}
        removedAt={removedAt}
        theatre={theatre}
        onTheatreToggle={onTheatreToggle}
        viewerPanel={step(true)}
        className="lg:sticky lg:top-6"
      />
      <section aria-label="Check key specs" aria-live="polite" className="min-w-0 space-y-6 rounded-xl border bg-card p-3 sm:p-5">
        <div>
          <p className="text-sm text-muted-foreground">Checking key specs of</p>
          <h1 className="text-xl leading-snug font-semibold wrap-anywhere">{title}</h1>
        </div>
        {step(false)}
        <Button type="button" variant="outline" onClick={onDone}>
          Done
          <Kbd className="ml-1">Esc</Kbd>
        </Button>
      </section>
    </div>
  );
}

// The progress through the queue and the current spec, with its values and actions. Each step
// starts with focus on the step, so a button focused on the previous step cannot be activated
// by the next key press. While the viewer is open its step takes focus, never the page's behind
// it: focus there can fall to the body (an answered last spec unmounts its buttons).
function CheckStep({
  steps,
  position,
  answered,
  pick,
  advance,
  back,
  inViewer,
  next,
}: {
  steps: { spec: ResolvedSpec; options: { value: string; label: string }[]; preferred: string[] }[];
  position: number;
  answered: ReadonlySet<string>;
  pick: (value: string) => void;
  advance: () => void;
  back: () => void;
  inViewer: boolean;
  next?: { listingId: string; title: string };
}) {
  const spec = steps[position]?.spec;
  const skipped = steps.filter((step) => !answered.has(step.spec.id)).map((step) => step.spec.name);
  const stepRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (inViewer || !document.querySelector("[data-photo-viewer]")) stepRef.current?.focus({ preventScroll: true });
  }, [position, inViewer]);
  return (
    <div ref={stepRef} tabIndex={-1} className="space-y-6 outline-none">
      <ol aria-label="Progress" className="flex gap-1">
        {steps.map(({ spec: { id, name } }, i) => (
          <li
            key={id}
            aria-label={name}
            aria-current={i === position ? "step" : undefined}
            // Filled once given a value, so a skipped spec stays empty behind the current one.
            className={cn(
              "h-1.5 flex-1 rounded-full",
              answered.has(id) ? "bg-lagoon" : i === position ? "bg-primary/60" : "bg-border",
            )}
          />
        ))}
      </ol>
      {spec ? (
        <div className="space-y-4">
          {/* One grid cell holds every step, the current one visible: the cell keeps the
              tallest step's height, so the actions under it stay where the pointer is. */}
          <div className="grid">
            {steps.map((step, i) => (
              <div key={step.spec.id} className={cn("col-start-1 row-start-1 space-y-4", i !== position && "invisible")}>
                <SpecQuestion {...step} index={i} count={steps.length} pick={pick} inViewer={inViewer} />
              </div>
            ))}
          </div>
          {/* One row on every step: a long value truncates in Confirm (the question above spells
              it out) instead of wrapping Skip and Back onto a second row that the next step drops. */}
          <div className="flex items-center gap-2">
            {spec.source === "listing" && spec.value && (
              <Button type="button" className="min-w-0 shrink" onClick={() => pick(spec.value!)}>
                <span className="truncate">
                  Confirm {spec.kind === "check" ? (spec.value === "yes" ? "Yes" : "No") : spec.value}
                </span>
                <Kbd className="ml-1">Enter</Kbd>
              </Button>
            )}
            {/* At the row's end, so the Confirm label's length never moves them between steps. */}
            <span className="ml-auto flex gap-2">
              <Button type="button" variant="ghost" onClick={advance}>
                Skip
                <Kbd className="ml-1">{inViewer ? "J" : <ArrowRight role="img" aria-label="Right arrow" className="size-3" />}</Kbd>
              </Button>
              <Button type="button" variant="ghost" disabled={position === 0} onClick={back}>
                Back
                <Kbd className="ml-1">{inViewer ? "K" : <ArrowLeft role="img" aria-label="Left arrow" className="size-3" />}</Kbd>
              </Button>
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <h2 className={cn("condensed leading-none font-extrabold italic tabular-nums", inViewer ? "text-3xl" : "text-4xl")}>
            {steps.length === 0
              ? "Nothing to check"
              : skipped.length === 0
                ? "All checked"
                : `Checked ${steps.length - skipped.length} of ${steps.length}`}
          </h2>
          <p className="text-muted-foreground">
            {steps.length === 0
              ? "Every key spec on this car is already yours."
              : skipped.length === 0
                ? `${steps.length === 1 ? "The key spec is" : `All ${steps.length} key specs are`} now yours.`
                : `Skipped: ${skipped.join(", ")}. ${skipped.length === 1 ? "It stays as it was" : "They stay as they were"}; check again any time.`}
          </p>
          {/* Straight on to the next car in check mode; replacing this entry, so Back returns
              to where checking started rather than through every car checked. */}
          {next && (
            <Link
              to="/listings/$listingId"
              params={{ listingId: next.listingId }}
              search={{ check: true }}
              replace
              className={buttonVariants({ className: "h-11 max-w-full" })}
            >
              <span className="truncate">Next car to check: {next.title}</span>
              <ArrowRight data-icon="inline-end" aria-hidden />
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

// One step's question: where it is in the queue, what the listing says, and the values to pick.
function SpecQuestion({
  spec,
  options,
  preferred,
  index,
  count,
  pick,
  inViewer,
}: {
  spec: ResolvedSpec;
  index: number;
  count: number;
  options: { value: string; label: string }[];
  preferred: string[];
  pick: (value: string) => void;
  inViewer: boolean;
}) {
  return (
    <>
      <div>
        <p className="text-sm text-muted-foreground tabular-nums">
          {index + 1} of {count}
        </p>
        <h2 className={cn("condensed leading-none font-extrabold italic", inViewer ? "text-3xl" : "text-4xl")}>{spec.name}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {spec.source === "listing"
            ? `The listing says ${spec.kind === "check" ? (spec.value === "yes" ? "yes" : "no") : spec.value}.`
            : spec.source === "you"
              ? `You set ${spec.value}.`
              : "The listing does not say."}
          {preferred.length > 0 && ` You prefer ${preferred.map((v) => preferenceLabel(spec.kind, v)).join(" or ")}.`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {options.map((o, i) => (
          <Button
            key={o.value}
            type="button"
            variant="outline"
            size="lg"
            aria-pressed={spec.value === o.value && spec.source === "you"}
            onClick={() => pick(o.value)}
            className={cn(
              "h-11 gap-2",
              spec.value === o.value && spec.source === "listing" && "border-dashed border-foreground/60",
              spec.value === o.value && spec.source === "you" && "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground dark:bg-primary dark:hover:bg-primary/90",
            )}
          >
            {i < 9 && <Kbd>{i + 1}</Kbd>}
            {o.label}
          </Button>
        ))}
        {spec.kind === "choice" && <OtherChoice onAdd={pick} />}
      </div>
    </>
  );
}
