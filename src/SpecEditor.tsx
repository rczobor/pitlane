import { useMutation } from "convex/react";
import { ChevronDown, Plus, RotateCcw } from "lucide-react";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Id } from "../convex/_generated/dataModel";
import { api } from "../convex/_generated/api";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { preferredFor } from "../shared/fit";
import { InkMark, specValueText, specVerdict } from "./KeySpecLedger";
import type { BoardSpecs, KeySpecDef, ResolvedSpec } from "./format";
import { saving } from "./SaveFailure";

export const preferenceLabel = (kind: ResolvedSpec["kind"], value: string) =>
  kind === "check" ? (value === "yes" ? "Yes" : "No") : value;

const sourceWord = { you: "Yours", listing: "From listing" } as const;

type Props = {
  listingId: Id<"listings">;
  modelId: string | null;
  keySpecs: ResolvedSpec[];
  board: BoardSpecs;
  /** For a shared link: each spec's value alone, with no way to change it. */
  readOnly?: boolean;
};

// The car's key specs as a build sheet: one row per spec in the board's priority order, with
// every value showing as a chip, so setting a value, or confirming the listing's (its dashed
// chip), is one tap. Each row says where its value came from; a preference the value misses
// sits under the chips.
export function SpecSheet({ listingId, modelId, keySpecs, board, readOnly = false }: Props) {
  const setValue = useMutation(api.board.setSpecValue);
  if (keySpecs.length === 0) return null;
  return (
    // On the page's ground with hairlines between rows, like the other car-page sections.
    <div>
      {keySpecs.map((spec, index) => (
        <SheetRow
          key={spec.id}
          spec={spec}
          def={board.keySpecs.find((s) => s.id === spec.id)}
          index={index}
          modelId={modelId}
          readOnly={readOnly}
          onSave={(value) => void saving(setValue({ listingId, specId: spec.id, value }), `${spec.name}`)}
        />
      ))}
    </div>
  );
}

function SheetRow({
  spec,
  def,
  index,
  modelId,
  readOnly,
  onSave,
}: {
  spec: ResolvedSpec;
  def: KeySpecDef | undefined;
  index: number;
  modelId: string | null;
  readOnly: boolean;
  onSave: (value: string | null) => void;
}) {
  const nameId = useId();
  const [adding, setAdding] = useState(false);
  const plusRef = useRef<HTMLButtonElement>(null);
  const { breaker } = specVerdict(spec, def, modelId);
  const preferred = preferredFor(def, modelId);
  // Only while the value misses it: on a met row it would repeat the chip above it. It always
  // names the value: a bare "Preferred" under the first chip read as that chip.
  const preference =
    preferred.length > 0 && !(spec.value !== null && preferred.includes(spec.value))
      ? // A shared link's visitor is not "you".
        `${readOnly ? "Owner wants" : "You prefer"} ${preferred.map((v) => preferenceLabel(spec.kind, v)).join(" or ")}`
      : undefined;
  const choices = def?.choices ?? [];
  const options =
    spec.kind === "check"
      ? [
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ]
      : // A value whose choice was since removed in settings still shows, selected.
        [...choices, ...(spec.value && !choices.includes(spec.value) ? [spec.value] : [])].map((c) => ({
          value: c,
          label: c,
        }));
  // Colours and seat types vary by car, so a choice spec takes new values here.
  const plus = spec.kind === "choice" && !adding && !readOnly && (
    <Button
      ref={plusRef}
      type="button"
      variant="ghost"
      size="icon"
      className="size-10 shrink-0 text-muted-foreground sm:size-8"
      aria-label={`New ${spec.name} value`}
      title="Other value"
      onClick={() => setAdding(true)}
    >
      <Plus aria-hidden />
    </Button>
  );
  const last = plus ? options.at(-1) : undefined;
  const renderChip = (o: (typeof options)[number]) => {
    const listing = spec.source === "listing" && spec.value === o.value;
    return (
      <ToggleGroupItem
        key={o.value}
        value={o.value}
        className={cn(
          // A long value (up to 60 characters) wraps inside its chip, never past the row.
          "h-auto min-h-10 max-w-full shrink py-1 whitespace-normal wrap-anywhere sm:min-h-8",
          // Dashed and unfilled, as on the cards: a fill means confirmed.
          listing &&
            "data-pressed:border-dashed data-pressed:border-foreground/60 data-pressed:bg-transparent data-pressed:font-semibold data-pressed:text-foreground",
        )}
      >
        {o.label}
        {listing && <span className="sr-only">(from the listing, tap to confirm)</span>}
      </ToggleGroupItem>
    );
  };
  return (
    // Phones: number, name and source on one line, the chips under it, then the preference.
    // Wider: the number and name (source under it) in fixed columns, so the chips of every row
    // start at one edge and the sheet reads down like a build sheet.
    <div
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1.5 gap-y-2 py-3 shadow-[0_-1px_0_var(--border)] first:pt-0 first:shadow-none last:pb-0 sm:grid-cols-[1.25rem_8rem_minmax(0,1fr)] sm:items-start sm:gap-x-3 sm:gap-y-1.5"
    >
      {/* The rank is quieter than the name: the eye scans down by spec. */}
      <span className="condensed row-start-1 text-[0.9375rem] leading-none font-extrabold text-muted-foreground sm:row-span-2 sm:leading-8">
        {index + 1}
      </span>
      <div className="contents sm:col-start-2 sm:row-span-2 sm:block sm:pt-1.5">
        <p
          id={nameId}
          className="condensed col-start-2 row-start-1 text-[0.8125rem] leading-tight font-bold tracking-wide break-words uppercase"
        >
          {spec.name}
        </p>
        {/* Reset sits with "Yours", the state it undoes, at a fixed height so it never moves the row. */}
        <p className="col-start-3 row-start-1 flex h-6 items-center justify-end gap-1 text-xs whitespace-nowrap text-muted-foreground sm:mt-1 sm:justify-start">
          {spec.source === "you" && readOnly ? "Confirmed" : spec.source ? sourceWord[spec.source] : "Unknown"}
          {spec.source === "you" && !readOnly && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              // Compact on the line, with a touch target that reaches past it.
              className="relative -my-1 h-6 gap-1 px-1.5 text-xs text-muted-foreground after:absolute after:-inset-x-1 after:-inset-y-2"
              aria-label={`Reset ${spec.name}`}
              onClick={() => onSave(null)}
            >
              {/* No × here: on cards × means "No", so resetting must not look like it. */}
              <RotateCcw data-icon="inline-start" aria-hidden />
              Reset
            </Button>
          )}
        </p>
      </div>
      <div className="col-span-3 row-start-2 min-w-0 sm:col-span-1 sm:col-start-3 sm:row-start-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {readOnly ? (
            // Just the value, styled as its chip would be: solid when confirmed, dashed from the
            // listing. A shared page has no choice lists to show.
            spec.value !== null && (
              <span
                className={cn(
                  "inline-flex min-h-8 max-w-full items-center rounded-lg border px-2.5 py-1 text-sm font-medium wrap-anywhere",
                  spec.source === "listing"
                    ? "border-dashed border-foreground/60 font-semibold"
                    : "border-primary bg-primary text-primary-foreground",
                )}
              >
                {/* As the cards and the comparison show it. */}
                {specValueText(spec)}
                {spec.source === "listing" && <span className="sr-only">(from the listing, not confirmed)</span>}
              </span>
            )
          ) : (
            <ToggleGroup
              aria-labelledby={nameId}
              variant="outline"
              value={spec.value ? [spec.value] : []}
              onValueChange={(value) => {
                const next = value[0];
                // Tapping the dashed listing value confirms it; re-tapping your own value does
                // nothing: clearing is the explicit Reset, so a stray tap loses nothing.
                if (next) onSave(next);
                else if (spec.source === "listing") onSave(spec.value);
              }}
              // The chips flow in the row's own wrap rather than a box of their own.
              className="contents"
            >
              {(plus ? options.slice(0, -1) : options).map(renderChip)}
              {/* The last chip and "+" wrap as a pair, so "+" never sits alone on a line. "+" keeps
                  its slot as values are added, so it keeps focus. The field it opens goes after the
                  group: in it, arrow keys would move between chips. */}
              {plus && (
                <span className="flex max-w-full items-center gap-1.5">
                  {last && renderChip(last)}
                  {plus}
                </span>
              )}
            </ToggleGroup>
          )}
          {adding && (
            <NewValueForm
              onAdd={onSave}
              onClose={() => {
                // Back on "+" once it is there again, so keyboard focus is not lost to the page.
                flushSync(() => setAdding(false));
                plusRef.current?.focus();
              }}
            />
          )}
        </div>
      </div>
      {(breaker || preference) && (
        <p className="col-span-3 row-start-3 -mt-0.5 flex min-h-5 items-center gap-2 text-xs text-muted-foreground sm:col-span-1 sm:col-start-3 sm:row-start-2 sm:mt-0">
          {breaker && <InkMark mark="breaker" />}
          {preference}
        </p>
      )}
    </div>
  );
}

// The car's model, beside its price, as a labelled field like the readout's REGISTERED or
// MILEAGE: a real button (dashed while there is no model) that opens the list of models.
export function ModelControl({
  listingId,
  modelId,
  board,
  readOnly = false,
}: {
  listingId: Id<"listings">;
  modelId: string | null;
  board: BoardSpecs;
  readOnly?: boolean;
}) {
  const setModel = useMutation(api.board.setModel);
  if (board.models.length === 0) return null;
  const name = board.models.find((m) => m.id === modelId)?.name;
  if (readOnly) {
    return name ? (
      <p className="flex items-center gap-2">
        <span className="condensed text-xs font-bold tracking-wide text-muted-foreground uppercase">Model</span>
        <span className="condensed text-base font-bold">{name}</span>
      </p>
    ) : null;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="condensed text-xs font-bold tracking-wide text-muted-foreground uppercase">Model</span>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              size="sm"
              className={cn("condensed h-9 text-base font-bold", !name && "border-dashed text-muted-foreground")}
            />
          }
        >
          {name ?? "Choose model"}
          <ChevronDown data-icon="inline-end" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-auto">
          {/* "" stands for no model: the menu's values are strings. */}
          <DropdownMenuRadioGroup
            value={name ? modelId : ""}
            onValueChange={(value: string) => void saving(setModel({ listingId, modelId: value || null }), "the model")}
          >
            {board.models.map((m) => (
              <DropdownMenuRadioItem key={m.id} value={m.id} closeOnClick>
                {m.name}
              </DropdownMenuRadioItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuRadioItem value="" closeOnClick>
              No model
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// Colours and seat types vary by car, so new choices are added where they are needed.
export function OtherChoice({ onAdd }: { onAdd: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  if (open) {
    const close = () => {
      flushSync(() => setOpen(false));
      buttonRef.current?.focus();
    };
    return <NewValueForm onAdd={onAdd} onClose={close} />;
  }
  return (
    <Button ref={buttonRef} type="button" variant="ghost" size="sm" className="h-10 sm:h-8" onClick={() => setOpen(true)}>
      <Plus data-icon="inline-start" aria-hidden />
      Other
    </Button>
  );
}

function NewValueForm({ onAdd, onClose }: { onAdd: (value: string) => void; onClose: () => void }) {
  const [value, setValue] = useState("");
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim()) onAdd(value.trim());
        onClose();
      }}
    >
      <Input
        autoFocus
        aria-label="New value"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          // Closes only the field, not the full-screen viewer it can sit in.
          event.stopPropagation();
          onClose();
        }}
        placeholder="New value"
        maxLength={60}
        className="h-10 w-36 sm:h-8"
      />
      <Button type="submit" size="sm" className="h-10 sm:h-8" disabled={!value.trim()}>
        Add
      </Button>
    </form>
  );
}
