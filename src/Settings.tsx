import { Link, useBlocker } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { ArrowDown, ArrowLeft, ArrowUp, Ban, Import, Plus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ConvexError } from "convex/values";
import { api } from "../convex/_generated/api";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { type Criteria, type Preference, takesValue } from "../shared/fit";
import { type BoardData, type BoardListing, type BoardModel, type KeySpecDef, type ResolvedSpec } from "./format";
import { ListingCard } from "./ListingCard";
import { preferenceLabel } from "./SpecEditor";
import { useTitle } from "./useTitle";

// The form's opening while the board loads: the Models heading and rows the height of a model's
// fields. At least a screen tall, since the form's length depends on the models and key specs,
// so the section under it never shows first and then gets pushed away.
function SettingsSkeleton() {
  return (
    <div className="mt-8 min-h-svh max-w-3xl space-y-3" aria-busy="true">
      <h2 className="font-semibold">Models</h2>
      <Separator />
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2 py-3 first:pt-1">
          <Skeleton className="h-8" />
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-8 w-40" />
        </div>
      ))}
    </div>
  );
}

export function Settings() {
  const board = useQuery(api.board.get);
  useTitle("Models and key specs");
  return (
    <main className="px-4 pb-16 sm:px-8">
      <div className="max-w-3xl">
        <Link to="/" className={buttonVariants({ variant: "ghost", className: "-ml-2.5" })}>
          <ArrowLeft data-icon="inline-start" aria-hidden />
          Board
        </Link>
      <h1 className="condensed mt-4 text-4xl leading-none font-extrabold">Models and key specs</h1>
      <p className="mt-2 max-w-prose text-muted-foreground">
        Models split the board into one tier list per model, each with its own budget, years and mileage. Key specs
        are what decide a car's tier; the order here is the order they show on cards.
      </p>
      </div>
      {board ? <SettingsForm board={board} /> : <SettingsSkeleton />}
      <section aria-labelledby="agents-heading" className="mt-16 max-w-3xl space-y-3">
        <h2 id="agents-heading" className="font-semibold">
          Where cars come from
        </h2>
        <Separator />
        {/* Names the ways in the order the Add cars page shows them: phones put the assistants first. */}
        <p className="text-sm text-muted-foreground">
          <span className="max-sm:hidden">
            Save listings with the Chrome extension, or connect Claude or ChatGPT to save and re-check them for you.
          </span>
          <span className="sm:hidden">
            Connect Claude or ChatGPT to save and re-check listings for you, or save them with the Chrome extension.
          </span>
        </p>
        {/* The header's glyph for the same page, so it never reads as another "+ Add" form action. */}
        <Link to="/add" className={buttonVariants({ variant: "outline" })}>
          <Import data-icon="inline-start" aria-hidden />
          Add cars
        </Link>
      </section>
    </main>
  );
}

type DraftSpec = KeySpecDef;

// The id of a model's or key spec's name field, for moving focus to it.
const nameId = (id: string) => `name-${id}`;

// Not crypto.randomUUID: it only exists in secure contexts, and the app is opened over
// plain http on the home network. Ids only need to be unique within one board.
const newId = () => Math.random().toString(36).slice(2, 10);

// Compares settings the way the server stores them: older specs have no `preferred`,
// names are trimmed, and only choice specs keep choices. A raw comparison would show
// "Unsaved changes" forever after saving such a spec.
const settingsKey = (models: BoardModel[], specs: DraftSpec[]) =>
  JSON.stringify({
    models: models.map((m) => [m.id, m.name.trim(), m.maxPrice, m.minYear, m.maxYear, m.maxMileageKm]),
    specs: specs.map((s) => [
      s.id,
      s.name.trim(),
      s.kind,
      s.kind === "choice" ? s.choices : [],
      s.models,
      (s.preferred ?? []).map((p) => [p.value, p.models, p.avoid === true]),
    ]),
  });

function move<T>(list: T[], index: number, by: -1 | 1) {
  const next = list.slice();
  const target = index + by;
  if (target < 0 || target >= next.length) return list;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function SettingsForm({ board }: { board: BoardData }) {
  const saveSettings = useMutation(api.board.saveSettings);
  const [models, setModels] = useState<BoardModel[]>(board.models);
  const [specs, setSpecs] = useState<DraftSpec[]>(board.keySpecs);
  const [status, setStatus] = useState<{ kind: "saved" } | { kind: "error"; message: string } | null>(null);
  const [scopeOpen, setScopeOpen] = useState<string | null>(null);
  // Set by a save refused for blank names: from then on each blank name field is marked.
  const [checkNames, setCheckNames] = useState(false);
  const dirty = settingsKey(models, specs) !== settingsKey(board.models, board.keySpecs);
  const discard = () => {
    setModels(board.models);
    setSpecs(board.keySpecs);
    setStatus(null);
    setCheckNames(false);
  };
  // Leaving with unsaved changes asks first: links and Back through the router, a reload or
  // closing the tab through the browser's own prompt.
  const blocker = useBlocker({ shouldBlockFn: () => dirty, enableBeforeUnload: () => dirty, withResolver: true });
  // Removing a row would drop focus to the page; it moves to the row that took its place.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });
  const removeRow = <T extends { id: string }>(list: T[], index: number, add: string) => {
    const next = list[index + 1] ?? list[index - 1];
    focusNext.current = next ? nameId(next.id) : add;
    return list.filter((_, i) => i !== index);
  };
  // The pinned bar covers the foot of the screen, so the messages there (a failed save
  // elsewhere, a new version) move up by its height while it shows.
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = bar.current;
    if (!dirty || !element) return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(() => root.setProperty("--pinned-bar", `${element.offsetHeight}px`));
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.removeProperty("--pinned-bar");
    };
  }, [dirty]);
  const modelName = (id: string) => models.find((m) => m.id === id)?.name || "Unnamed";
  const carCount = (id: string) => board.listings.filter((l) => l.modelId === id).length;

  const editSpec = (index: number, patch: Partial<DraftSpec>) => {
    setSpecs((all) => all.map((s, i) => (i === index ? { ...s, ...patch } : s)));
    setStatus(null);
  };
  const editModels = (next: BoardModel[]) => {
    setModels(next);
    setStatus(null);
  };

  async function save() {
    const blank = [...models, ...specs].find((row) => !row.name.trim());
    if (blank) {
      setCheckNames(true);
      setStatus({ kind: "error", message: "Name every model and key spec, or remove it, then save." });
      document.getElementById(nameId(blank.id))?.focus();
      return;
    }
    try {
      const saved = await saveSettings({ models, keySpecs: specs });
      setModels(saved.models);
      setSpecs(saved.keySpecs);
      setStatus({ kind: "saved" });
    } catch (error) {
      const message = error instanceof ConvexError ? String(error.data.message) : "Saving failed. Try again.";
      setStatus({ kind: "error", message });
    }
  }

  return (
    <div className="mt-8 grid gap-12 lg:grid-cols-[minmax(0,48rem)_minmax(0,1fr)] lg:items-start">
    <form
      className="space-y-10"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <section className="space-y-3">
        <h2 className="font-semibold">Models</h2>
        <Separator />
        <ol>
          {models.map((model, index) => (
            <li key={model.id} className="space-y-2 border-t py-3 first:border-t-0 first:pt-1">
              <div className="flex items-center gap-2">
                <Input
                  id={nameId(model.id)}
                  aria-label={`Model ${index + 1} name`}
                  aria-invalid={checkNames && !model.name.trim()}
                  aria-describedby={checkNames && !model.name.trim() ? "settings-error" : undefined}
                  value={model.name}
                  onChange={(event) =>
                    editModels(models.map((m) => (m.id === model.id ? { ...m, name: event.target.value } : m)))
                  }
                  className="flex-1"
                />
                {/* Removing a model leaves these cars without one; nothing is lost until Save. */}
                <span className="w-14 shrink-0 text-right text-sm text-muted-foreground tabular-nums">
                  {carCount(model.id) === 1 ? "1 car" : `${carCount(model.id)} cars`}
                </span>
                <RowActions
                  name={model.name || "model"}
                  first={index === 0}
                  last={index === models.length - 1}
                  onUp={() => editModels(move(models, index, -1))}
                  onDown={() => editModels(move(models, index, 1))}
                  onRemove={() => editModels(removeRow(models, index, "add-model"))}
                />
              </div>
              <Limits
                model={model}
                onChange={(patch) => editModels(models.map((m) => (m.id === model.id ? { ...m, ...patch } : m)))}
              />
            </li>
          ))}
        </ol>
        <Button id="add-model" type="button" variant="outline" onClick={() => editModels([...models, { id: newId(), name: "" }])}>
          <Plus data-icon="inline-start" aria-hidden />
          Add model
        </Button>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Key specs</h2>
        <Separator />
        <ol>
          {specs.map((spec, index) => (
            <li key={spec.id} className="space-y-2 border-t py-4 first:border-t-0 first:pt-1">
              <div className="flex items-center gap-2">
                {/* Priority: the order key specs take on every card. */}
                <span className="condensed w-6 shrink-0 text-2xl leading-none font-extrabold tabular-nums" aria-hidden>
                  {index + 1}
                </span>
                <Input
                  id={nameId(spec.id)}
                  aria-label={`Key spec ${index + 1} name`}
                  aria-invalid={checkNames && !spec.name.trim()}
                  aria-describedby={checkNames && !spec.name.trim() ? "settings-error" : undefined}
                  value={spec.name}
                  onChange={(event) => editSpec(index, { name: event.target.value })}
                  className="min-w-0 flex-1"
                />
                <RowActions
                  name={spec.name || "key spec"}
                  first={index === 0}
                  last={index === specs.length - 1}
                  onUp={() => setSpecs(move(specs, index, -1))}
                  onDown={() => setSpecs(move(specs, index, 1))}
                  onRemove={() => setSpecs(removeRow(specs, index, "add-spec"))}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">Type</span>
                <ToggleGroup
                  aria-label={`${spec.name || "Key spec"} type`}
                  variant="outline"
                  size="sm"
                  spacing={0}
                  value={[spec.kind]}
                  onValueChange={(value) => {
                    const kind = value[0];
                    if (kind === "check" || kind === "choice") editSpec(index, { kind });
                  }}
                >
                  <ToggleGroupItem value="check">
                    Yes / no
                  </ToggleGroupItem>
                  <ToggleGroupItem value="choice">
                    Choice
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
              {spec.kind === "choice" && (
                <ChoiceList
                  specName={spec.name || "this key spec"}
                  choices={spec.choices}
                  onChange={(choices) => editSpec(index, { choices })}
                />
              )}
              {models.length > 0 && scopeOpen !== spec.id && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-muted-foreground">Applies to</span>
                  <span>
                    {spec.models.length === 0
                      ? "All models"
                      : spec.models.length <= 2
                        ? spec.models.map(modelName).join(", ")
                        : `${spec.models.length} of ${models.length} models`}
                  </span>
                  <Button type="button" variant="link" size="sm" className="touch-target h-auto px-0" onClick={() => setScopeOpen(spec.id)}>
                    Edit<span className="sr-only"> models for {spec.name || "this key spec"}</span>
                  </Button>
                </div>
              )}
              {models.length > 0 && scopeOpen === spec.id && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted-foreground">Applies to</span>
                  {/* "All" is an explicit choice: picking a model replaces it, clearing every model returns to it. */}
                  <ToggleGroup
                    aria-label={`Models ${spec.name || "this key spec"} applies to`}
                    multiple
                    variant="outline"
                    size="sm"
                    value={spec.models.length === 0 ? ["all"] : spec.models}
                    onValueChange={(value) => {
                      const picked = value.filter((v) => v !== "all");
                      const choseAll = value.includes("all") && !(spec.models.length === 0);
                      editSpec(index, { models: choseAll ? [] : picked });
                    }}
                    className="flex-wrap"
                  >
                    <ToggleGroupItem value="all">
                      All models
                    </ToggleGroupItem>
                    {models.map((m) => (
                      <ToggleGroupItem key={m.id} value={m.id}>
                        {m.name || "Unnamed"}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setScopeOpen(null)}>
                    Done
                  </Button>
                </div>
              )}
              <PreferredEditor
                spec={spec}
                models={models}
                modelName={modelName}
                onChange={(preferred) => editSpec(index, { preferred })}
              />
            </li>
          ))}
        </ol>
        <Button
          id="add-spec"
          type="button"
          variant="outline"
          onClick={() =>
            setSpecs([...specs, { id: newId(), name: "", kind: "check", choices: [], models: [] }])
          }
        >
          <Plus data-icon="inline-start" aria-hidden />
          Add key spec
        </Button>
      </section>

      {/* Pinned while there is something to save, so edits near the top are not left behind. */}
      {/* A refused save says why in the bar, where the Save button that was just pressed is. */}
      {dirty ? (
        <div ref={bar} className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-3 border-t bg-background px-4 py-3 sm:mx-0 sm:px-0">
          {status?.kind === "error" ? (
            <p id="settings-error" role="alert" className="mr-auto min-w-0 basis-60 grow text-sm font-medium text-destructive">
              {status.message}
            </p>
          ) : (
            <p className="mr-auto text-sm font-medium">Unsaved changes</p>
          )}
          <Button type="button" variant="ghost" onClick={discard}>
            Discard
          </Button>
          <Button type="submit" size="lg">
            Save changes
          </Button>
        </div>
      ) : (
        status?.kind === "saved" && (
          <p role="status" className="text-sm text-muted-foreground">
            Saved
          </p>
        )
      )}
      <AlertDialog open={blocker.status === "blocked"} onOpenChange={(open) => !open && blocker.reset?.()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              Your changes to models and key specs aren't saved. Leaving discards them, and that can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={() => blocker.proceed?.()}>Discard and leave</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
    <Preview board={board} specs={specs} models={models} />
    </div>
  );
}

// A real car from the board, rendered with the unsaved settings: the order, scope and
// preferred values shown exactly as cards will show them once saved.
function Preview({ board, specs, models }: { board: BoardData; specs: DraftSpec[]; models: BoardModel[] }) {
  const withCars = models.filter((m) => board.listings.some((l) => l.modelId === m.id));
  const [modelId, setModelId] = useState(withCars[0]?.id ?? null);
  const sample = board.listings.find((l) => l.modelId === modelId) ?? board.listings[0];
  return (
    <aside aria-labelledby="preview-heading" className="space-y-3 lg:sticky lg:top-6">
      <h2 id="preview-heading" className="font-semibold">
        Preview
      </h2>
      <Separator />
      {!sample ? (
        <p className="text-sm text-muted-foreground">Add a car to the board to preview its card here.</p>
      ) : (
        <>
          {withCars.length > 1 && (
            <ToggleGroup
              aria-label="Preview a car of model"
              variant="outline"
              size="sm"
              value={modelId ? [modelId] : []}
              onValueChange={(value) => value[0] && setModelId(value[0])}
              className="flex-wrap"
            >
              {withCars.map((m) => (
                <ToggleGroupItem key={m.id} value={m.id}>
                  {m.name || "Unnamed"}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          <ListingCard
            preview
            listing={{ ...sample, keySpecs: draftSpecsFor(sample, specs) }}
            modelName={models.find((m) => m.id === sample.modelId)?.name}
            criteria={models.find((m) => m.id === sample.modelId)}
            specDefs={specs}
          />
          <p className="max-w-80 text-sm text-muted-foreground">Updates as you edit; nothing is saved until you save.</p>
        </>
      )}
    </aside>
  );
}

// The car's key specs under the draft settings. Values come from the saved board, so a
// spec that is new or newly in scope shows as unknown until saved, and so does a value the
// draft no longer takes (a changed type, a removed choice).
function draftSpecsFor(listing: BoardListing, specs: DraftSpec[]): ResolvedSpec[] {
  return specs
    .filter((s) => s.models.length === 0 || (listing.modelId !== null && s.models.includes(listing.modelId)))
    .map((s) => {
      const saved = listing.keySpecs.find((k) => k.id === s.id && k.value !== null && takesValue(s, k.value));
      return { id: s.id, name: s.name || "Untitled", kind: s.kind, value: saved?.value ?? null, source: saved?.source ?? null };
    });
}

// The model's hard limits. Digits only, so a pasted "180,000" still reads as a number;
// an empty field means no limit. The server checks the ranges on save.
function Limits({ model, onChange }: { model: BoardModel; onChange: (patch: Criteria) => void }) {
  const name = model.name || "this model";
  const field = (key: keyof Criteria, label: string, className: string, maxLength: number, grouped = false) => (
    <LimitInput
      label={`${label} for ${name}`}
      value={model[key]}
      grouped={grouped}
      maxLength={maxLength}
      onChange={(value) => onChange({ [key]: value })}
      className={className}
    />
  );
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
      <span className="flex items-center gap-2">
        <span className="text-muted-foreground">Budget up to €</span>
        {field("maxPrice", "Budget", "w-28", 9, true)}
      </span>
      <span className="flex items-center gap-2">
        <span className="text-muted-foreground">Registered</span>
        {field("minYear", "First registration year from", "w-16", 4)}
        <span aria-hidden>–</span>
        {field("maxYear", "First registration year to", "w-16", 4)}
      </span>
      <span className="flex items-center gap-2">
        <span className="text-muted-foreground">Up to</span>
        {field("maxMileageKm", "Maximum mileage in km", "w-24", 7, true)}
        <span className="text-muted-foreground">km</span>
      </span>
    </div>
  );
}

// Budgets and mileages read like the rest of the app ("165,000") while the field is not being
// edited, so a missing or extra zero shows; typing works on the bare digits, which `maxLength`
// counts (it never trims a value set from code, so the grouped one needs no room for commas).
const groupDigits = (value: number | undefined, grouped: boolean) =>
  value === undefined ? "" : grouped ? value.toLocaleString("en-IE") : String(value);

function LimitInput({
  label,
  value,
  grouped,
  maxLength,
  onChange,
  className,
}: {
  label: string;
  value: number | undefined;
  grouped: boolean;
  maxLength: number;
  onChange: (value: number | undefined) => void;
  className: string;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <Input
      aria-label={label}
      inputMode="numeric"
      maxLength={maxLength}
      value={groupDigits(value, grouped && !editing)}
      onFocus={() => setEditing(true)}
      onBlur={() => setEditing(false)}
      onChange={(event) => {
        const digits = event.target.value.replace(/\D/g, "");
        onChange(digits ? Number(digits) : undefined);
      }}
      className={cn("h-8 tabular-nums", className)}
    />
  );
}

const modelsText = (ids: string[], modelName: (id: string) => string) =>
  ids.length === 0 ? "all models" : ids.map(modelName).join(", ");

// Which values the user wants, per model: "PDK for 718 GT4, 718 GT4 RS; Manual for 991.2 GT3".
function PreferredEditor({
  spec,
  models,
  modelName,
  onChange,
}: {
  spec: DraftSpec;
  models: BoardModel[];
  modelName: (id: string) => string;
  onChange: (preferred: Preference[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [avoid, setAvoid] = useState(false);
  const [value, setValue] = useState<string | null>(null);
  const [scope, setScope] = useState<string[]>([]);
  const preferred = spec.preferred ?? [];
  const summary = (list: Preference[]) =>
    list.map((p) => `${label(p.value)} for ${modelsText(p.models, modelName)}`).join("; ");
  const breakers = preferred.filter((p) => p.avoid);
  const values = spec.kind === "check" ? ["yes", "no"] : spec.choices;
  const label = (v: string) => preferenceLabel(spec.kind, v);
  const name = spec.name || "this key spec";

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="text-muted-foreground">Preferred</span>
        <span>{summary(preferred.filter((p) => !p.avoid)) || "No preference"}</span>
        {breakers.length > 0 && (
          <>
            <span className="text-muted-foreground">Deal-breaker</span>
            <span className="font-semibold">{summary(breakers)}</span>
          </>
        )}
        <Button type="button" variant="link" size="sm" className="touch-target h-auto px-0" onClick={() => setOpen(true)}>
          Edit<span className="sr-only"> preferred values and deal-breakers for {name}</span>
        </Button>
      </div>
    );
  }
  return (
    <div data-preferences className="space-y-2 rounded-md border p-3">
      <p className="text-sm text-muted-foreground">
        Preferred values count towards a car's fit. A deal-breaker marks the car once you confirm that value.
      </p>
      {preferred.length > 0 && (
        <ul aria-label={`Preferred values and deal-breakers for ${name}`} className="flex flex-wrap gap-1.5">
          {preferred.map((p, i) => (
            <li
              key={`${p.value}-${i}`}
              className={cn(
                "inline-flex h-8 items-center gap-1 rounded-md border pr-1 pl-2.5 text-sm",
                p.avoid && "border-foreground font-semibold",
              )}
            >
              {p.avoid && <Ban className="size-3.5" aria-hidden />}
              {p.avoid && <span className="sr-only">Deal-breaker:</span>}
              {label(p.value)} for {modelsText(p.models, modelName)}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${p.avoid ? "deal-breaker" : "preference"} ${label(p.value)} for ${modelsText(p.models, modelName)}`}
                className="touch-target"
                onClick={(event) => {
                  const box = event.currentTarget.closest("[data-preferences]");
                  onChange(preferred.filter((_, j) => j !== i));
                  // Focus moves to the next preference's ×, or the first control left in the box.
                  requestAnimationFrame(() => {
                    const buttons = box?.querySelectorAll<HTMLElement>("li button");
                    (buttons?.[Math.min(i, buttons.length - 1)] ?? box?.querySelector<HTMLElement>("button"))?.focus();
                  });
                }}
              >
                <X aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {values.length === 0 ? (
        <p className="text-sm text-muted-foreground">Add choices first.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            aria-label={`Add a preference or a deal-breaker for ${name}`}
            variant="outline"
            size="sm"
            spacing={0}
            value={[avoid ? "avoid" : "want"]}
            onValueChange={(next) => next[0] && setAvoid(next[0] === "avoid")}
          >
            <ToggleGroupItem value="want">
              Prefer
            </ToggleGroupItem>
            <ToggleGroupItem value="avoid">
              Deal-breaker
            </ToggleGroupItem>
          </ToggleGroup>
          <ToggleGroup
            aria-label={`${avoid ? "Deal-breaker" : "Preferred"} value for ${name}`}
            variant="outline"
            size="sm"
            value={value ? [value] : []}
            onValueChange={(next) => setValue(next[0] ?? null)}
            className="flex-wrap"
          >
            {values.map((v) => (
              <ToggleGroupItem key={v} value={v}>
                {label(v)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {models.length > 0 && (
            <>
              <span className="text-sm text-muted-foreground">for</span>
              <ToggleGroup
                aria-label={`Models this ${avoid ? "deal-breaker" : "preference"} applies to`}
                multiple
                variant="outline"
                size="sm"
                value={scope.length === 0 ? ["all"] : scope}
                onValueChange={(next) => {
                  const picked = next.filter((v) => v !== "all");
                  setScope(next.includes("all") && scope.length > 0 ? [] : picked);
                }}
                className="flex-wrap"
              >
                <ToggleGroupItem value="all">
                  All models
                </ToggleGroupItem>
                {models.map((m) => (
                  <ToggleGroupItem key={m.id} value={m.id}>
                    {m.name || "Unnamed"}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </>
          )}
          <Button
            type="button"
            size="sm"
            disabled={value === null}
            onClick={() => {
              if (value === null) return;
              onChange([...preferred, { value, models: scope, ...(avoid && { avoid: true }) }]);
              setValue(null);
              setScope([]);
            }}
          >
            {avoid ? "Add deal-breaker" : "Add preference"}
          </Button>
        </div>
      )}
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
        Done
      </Button>
    </div>
  );
}

// Choices as removable chips plus an add field, the same values the car page offers.
function ChoiceList({
  specName,
  choices,
  onChange,
}: {
  specName: string;
  choices: string[];
  onChange: (choices: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const value = draft.trim();
    if (value && !choices.includes(value)) onChange([...choices, value]);
    setDraft("");
  };
  const list = useRef<HTMLDivElement>(null);
  const removeAt = (index: number) => {
    onChange(choices.filter((_, i) => i !== index));
    // The pressed × is gone: focus moves to the chip that took its place, or the add field.
    requestAnimationFrame(() => {
      const buttons = list.current?.querySelectorAll<HTMLElement>("li button");
      (buttons?.[Math.min(index, buttons.length - 1)] ?? list.current?.querySelector("input"))?.focus();
    });
  };
  return (
    <div ref={list} className="flex flex-wrap items-center gap-1.5">
      <ul aria-label={`Choices for ${specName}`} className="contents">
        {choices.map((choice, index) => (
          <li key={choice} className="inline-flex h-8 items-center gap-1 rounded-md border pr-1 pl-2.5 text-sm">
            {choice}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Remove ${choice}`}
              className="touch-target"
              onClick={() => removeAt(index)}
            >
              <X aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <Input
        aria-label={`Add a choice to ${specName}`}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          // Enter adds the choice instead of submitting the whole form.
          if (event.key === "Enter") {
            event.preventDefault();
            add();
          }
        }}
        placeholder="Add a choice"
        maxLength={60}
        className="h-8 w-40"
      />
      {draft.trim() && (
        <Button type="button" variant="outline" size="sm" onClick={add}>
          Add
        </Button>
      )}
    </div>
  );
}

// No touch-target: the three sit 4px apart, so a 44px tap box would cover the neighbour's edge.
const rowAction = "data-disabled:pointer-events-none data-disabled:opacity-50";

function RowActions({
  name,
  first,
  last,
  onUp,
  onDown,
  onRemove,
}: {
  name: string;
  first: boolean;
  last: boolean;
  onUp: () => void;
  onDown: () => void;
  onRemove: () => void;
}) {
  return (
    // Disabled at the ends but still focusable, so moving a row to the end keeps focus on its button.
    <div className="flex shrink-0 gap-1">
      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Move ${name} up`} disabled={first} focusableWhenDisabled onClick={onUp} className={rowAction}>
        <ArrowUp aria-hidden />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Move ${name} down`} disabled={last} focusableWhenDisabled onClick={onDown} className={rowAction}>
        <ArrowDown aria-hidden />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${name}`} onClick={onRemove} className={rowAction}>
        <Trash2 aria-hidden />
      </Button>
    </div>
  );
}
