import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { ArrowLeft, Ban, X } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef } from "react";
import { api } from "../convex/_generated/api";
import { buttonVariants, Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { evaluate } from "../shared/fit";
import {
  type BoardData,
  type BoardListing,
  dealBreakerLabel,
  formatAge,
  formatDate,
  formatDateTime,
  formatDistance,
  formatDrivetrain,
  formatKm,
  formatPower,
  formatPrice,
  formatRegistration,
} from "./format";
import { lastBoardSearch } from "./Board";
import { InkMark, specTone, specValueText, specVerdict } from "./KeySpecLedger";
import { NoPhoto } from "./ListingCard";
import { PriceChange } from "./PriceChange";
import { resizedPhoto } from "./resizedPhoto";
import { TierSlab } from "./TierSlab";
import { useMediaQuery } from "./useMediaQuery";
import { useTitle } from "./useTitle";

export const maxCompared = 3;

// `ids` is a comma-separated list, so a comparison is a plain shareable URL.
export function CompareRoute() {
  const { ids } = useSearch({ from: "/app/compare" });
  return <Compare ids={ids?.split(",").filter(Boolean) ?? []} />;
}

export function Compare({ ids }: { ids: string[] }) {
  const board = useQuery(api.board.get);
  useTitle("Compare");
  const navigate = useNavigate();
  const setIds = (next: string[]) =>
    void navigate({ to: "/compare", search: next.length > 0 ? { ids: next.join(",") } : {}, replace: true });

  return (
    <main className="max-w-[1600px] px-4 pb-16 sm:px-8">
      <Link to="/" search={lastBoardSearch()} className={buttonVariants({ variant: "ghost", className: "-ml-2.5" })}>
        <ArrowLeft data-icon="inline-start" aria-hidden />
        Board
      </Link>
      <h1 className="condensed mt-4 text-4xl leading-none font-extrabold">Compare</h1>
      {board ? <CompareTable board={board} ids={ids} onChange={setIds} /> : <CompareSkeleton cars={Math.min(ids.length, maxCompared)} />}
    </main>
  );
}

// The comparison's own frame while the board loads: the picker on its own, or the cars' header
// cells over the rows, at the table's column widths, so the cars land where they will stay.
function CompareSkeleton({ cars }: { cars: number }) {
  const stacked = useStacked();
  if (cars === 0) {
    return (
      <div className="mt-6 max-w-md space-y-3" aria-busy="true">
        <p className="text-muted-foreground">Pick up to {maxCompared} cars to see them side by side.</p>
        <Skeleton className="h-8" />
      </div>
    );
  }
  const columns = cars + (cars < maxCompared ? 1 : 0);
  return (
    <div className="mt-6 overflow-hidden" aria-busy="true">
      {/* A screen tall: the rows run past the fold once the cars arrive. */}
      <div className="flex min-h-svh" style={stacked ? undefined : { minWidth: `${8 + columns * 12}rem` }}>
        {!stacked && <div className="w-44 shrink-0" />}
        {Array.from({ length: columns }, (_, i) => (
          <div key={i} className={cn("min-w-0 flex-1 space-y-2", stacked ? "pr-2" : "px-3")}>
            {i < cars && (
              <>
                <Skeleton className="aspect-video rounded-md" />
                <Skeleton className="h-4.5 w-1/2" />
                <Skeleton className="h-10" />
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// Phones stack each row's label over the cars' values, so all three cars fit across the screen
// instead of one at a time beside a column of labels.
const useStacked = () => !useMediaQuery("(min-width: 640px)");

// A row's cells, and a key that says whether the cars differ on it. Rows where every car
// matches are quieter, so the eye lands on what sets the cars apart.
type Row = { label: string; cell: (car: BoardListing) => ReactNode; key?: (car: BoardListing) => string };

function CompareTable({ board, ids, onChange }: { board: BoardData; ids: string[]; onChange: (ids: string[]) => void }) {
  const stacked = useStacked();
  // Ids of cars no longer on the board drop out quietly.
  const cars = ids.flatMap((id) => board.listings.find((l) => l.listingId === id) ?? []).slice(0, maxCompared);
  const model = (car: BoardListing) => board.models.find((m) => m.id === car.modelId);
  const fit = (car: BoardListing) =>
    evaluate(
      { price: car.price, firstRegistration: car.specs.firstRegistration, mileageKm: car.specs.mileageKm },
      model(car),
      board.keySpecs,
      car.keySpecs,
      car.modelId,
    );
  const add = (id: string) => onChange([...cars.map((c) => c.listingId), id]);
  const remove = (id: string) => onChange(cars.filter((c) => c.listingId !== id).map((c) => c.listingId));
  // The pressed Remove goes with its column. Once the address change has removed it, focus the
  // Remove now in its place, or the picker. An effect, as the router renders the change later.
  const table = useRef<HTMLTableElement>(null);
  const focusAt = useRef<number | null>(null);
  const shown = cars.map((c) => c.listingId).join();
  useEffect(() => {
    const index = focusAt.current;
    if (index === null) return;
    focusAt.current = null;
    const buttons = table.current?.querySelectorAll<HTMLElement>("thead button");
    (buttons?.[Math.min(index, buttons.length - 1)] ??
      document.querySelector<HTMLElement>('select[aria-label="Add a car to compare"]'))?.focus();
  }, [shown]);

  if (board.listings.length === 0) {
    return <p className="mt-6 text-muted-foreground">Add cars to the board to compare them.</p>;
  }

  // The deciding facts first, so the key specs start near the fold: price, then year, mileage and
  // power set like the car page's fact plates, then the key specs and how each car fits.
  const groups: { title?: string; note?: ReactNode; rows: Row[] }[] = [
    {
      rows: [
        { label: "Tier", cell: (car) => <TierSlab tier={car.tier} className="h-10 min-w-10 px-2 text-3xl" />, key: (c) => c.tier },
        {
          label: "Price",
          cell: (car) => <Price car={car} />,
          key: (c) => `${c.price.amount} ${c.price.currency}`,
        },
        {
          label: "First registration",
          cell: (c) => <Fact>{formatRegistration(c.specs.firstRegistration)}</Fact>,
          key: (c) => c.specs.firstRegistration ?? "",
        },
        { label: "Mileage", cell: (c) => <Fact>{formatKm(c.specs.mileageKm)}</Fact>, key: (c) => String(c.specs.mileageKm) },
        {
          label: "Power",
          cell: (c) => <Fact>{c.specs.powerKw === undefined ? "—" : formatPower(c.specs.powerKw)}</Fact>,
          key: (c) => String(c.specs.powerKw),
        },
      ],
    },
    {
      title: "Key specs",
      // The ledger's fills, named once: unlike a card's ledger, the cells here carry no labels.
      // Swatches and plain text, so the key never looks like chips to tap. The ink fill marks
      // a value that is yours and preferred; a preferred value from the listing stays dashed.
      // Hidden from screen readers, whose cells say "preferred" or "from the listing" themselves.
      note: (
        <span aria-hidden className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {(
            [
              ["Yours, preferred", "you", true],
              ["Yours", "you", false],
              ["From the listing", "listing", false],
            ] as const
          ).map(([label, source, hit]) => (
            <span key={label} className="inline-flex items-center gap-1.5">
              <span className={cn("size-3", specTone({ value: "", source }, { hit }))} />
              {label}
            </span>
          ))}
        </span>
      ),
      // Only specs that apply to at least one of the cars.
      rows: board.keySpecs
        .filter((def) => cars.some((car) => car.keySpecs.some((s) => s.id === def.id)))
        .map((def) => ({
          label: def.name,
          cell: (car) => {
            const spec = car.keySpecs.find((s) => s.id === def.id);
            if (!spec) return <span className="text-muted-foreground">Not tracked for this model</span>;
            if (spec.value === null) return <span className="text-muted-foreground">Unknown</span>;
            // The cards' ledger states: filled is yours, dashed from the listing, ink fill preferred,
            // "× No" missing. No ticks: a tick reads as "verified".
            const { hit, breaker } = specVerdict(spec, def, car.modelId);
            return (
              <span className="inline-flex flex-wrap items-center gap-1">
                <span className={cn("inline-flex items-center gap-0.5 px-1.5 py-0.5 font-semibold", specTone(spec, { hit }))}>
                  {spec.kind === "check" && spec.value === "no" && <X className="size-3 shrink-0" aria-hidden />}
                  {specValueText(spec)}
                  {spec.source === "listing" && <span className="sr-only">(from the listing, not confirmed)</span>}
                  {hit && <span className="sr-only">(preferred)</span>}
                </span>
                {breaker && <InkMark mark="breaker" />}
              </span>
            );
          },
          key: (car) => {
            const spec = car.keySpecs.find((s) => s.id === def.id);
            return `${spec?.value}|${spec?.source}`;
          },
        })),
    },
    // Untitled, so it reads as the key specs' last row: the tally of every criterion above.
    { rows: [{ label: "Fit", cell: (car) => <FitCell car={car} result={fit(car)} /> }] },
    {
      // As the listings state them, like the car page's section; the key specs hold your values.
      title: "Listing details",
      rows: [
        { label: "Gearbox", cell: (c) => formatDrivetrain(c.specs), key: (c) => formatDrivetrain(c.specs) },
        { label: "Colour", cell: (c) => c.specs.color ?? "—", key: (c) => c.specs.color ?? "" },
        { label: "Previous owners", cell: (c) => c.specs.previousOwners ?? "—", key: (c) => String(c.specs.previousOwners) },
        {
          label: "VAT",
          cell: (c) =>
            c.price.vatDeductible
              ? `Reclaimable${c.price.netAmount === undefined ? "" : `, ${formatPrice({ ...c.price, amount: c.price.netAmount })} net`}`
              : "—",
          key: (c) => `${c.price.vatDeductible === true} ${c.price.netAmount}`,
        },
      ],
    },
    {
      title: "Your take",
      rows: [
        { label: "Pros", cell: (c) => <Items items={c.pros} /> },
        { label: "Cons", cell: (c) => <Items items={c.cons} /> },
        {
          label: "Notes",
          cell: (c) =>
            c.notes ? (
              <p className="line-clamp-6 whitespace-pre-line">{c.notes}</p>
            ) : (
              <span className="text-muted-foreground">—</span>
            ),
        },
      ],
    },
    {
      // Pitlane's own measures, outside the listing's details.
      title: "Location and history",
      rows: [
        {
          label: "Place",
          cell: (c) => {
            const distance = formatDistance(board.home, c.geo);
            return [c.location, distance && `${distance} away`].filter(Boolean).join(" · ") || "—";
          },
          key: (c) => c.location ?? "",
        },
        { label: "Added", cell: (c) => `${formatDate(c.firstSeenAt)}, ${formatAge(c.firstSeenAt)}` },
        {
          label: "Last checked",
          cell: (c) => (c.status === "removed" && c.removedAt ? `Ad removed ${formatDate(c.removedAt)}` : formatDateTime(c.lastCheckedAt)),
        },
      ],
    },
  ];

  const candidates = board.listings.filter((l) => !cars.some((c) => c.listingId === l.listingId));
  // Group the picker by model, cars of the compared cars' models first.
  const pickerGroups = [...board.models, { id: null, name: "No model" }]
    .map((m) => ({ ...m, cars: candidates.filter((l) => l.modelId === m.id) }))
    .filter((g) => g.cars.length > 0)
    .sort((a, b) => Number(cars.some((c) => c.modelId === b.id)) - Number(cars.some((c) => c.modelId === a.id)));
  const picker = cars.length < maxCompared && candidates.length > 0 && (
    <NativeSelect
      aria-label="Add a car to compare"
      value=""
      onChange={(event) => event.target.value && add(event.target.value)}
      className="w-full"
    >
      <NativeSelectOption value="">Add a car…</NativeSelectOption>
      {pickerGroups.map((g) => (
        <NativeSelectOptGroup key={g.id ?? "none"} label={g.name || "Unnamed"}>
          {g.cars.map((l) => (
            <NativeSelectOption key={l.listingId} value={l.listingId}>
              {formatPrice(l.price)} · {l.title}
              {l.status === "removed" ? " (ad removed)" : ""}
            </NativeSelectOption>
          ))}
        </NativeSelectOptGroup>
      ))}
    </NativeSelect>
  );

  if (cars.length === 0) {
    return (
      <div className="mt-6 max-w-md space-y-3">
        <p className="text-muted-foreground">Pick up to {maxCompared} cars to see them side by side.</p>
        {picker}
      </div>
    );
  }

  const columns = cars.length + (picker ? 1 : 0);
  const sticky = stacked ? "" : "sticky left-0 z-10 bg-background";
  // Stacked, each column keeps a gutter on its right only, so the first car lines up with the labels.
  const pad = stacked ? "pr-2" : "px-3";
  return (
    // Wider screens scroll the table sideways below its minimum width, the row labels staying
    // put. `relative` keeps the screen-reader-only labels inside the scroller instead of
    // widening the page.
    <div className="relative mt-6 overflow-x-auto">
      <table
        ref={table}
        className="w-full table-fixed border-separate border-spacing-0 text-sm"
        style={stacked ? undefined : { minWidth: `${8 + columns * 12}rem` }}
      >
        <colgroup>
          {/* Stacked, the labels sit on their own rows and this column takes no width. */}
          <col className={stacked ? "w-0" : "w-44"} />
          {Array.from({ length: columns }, (_, i) => (
            <col key={i} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <td className={sticky} />
            {cars.map((car) => (
              <th key={car.listingId} scope="col" className={cn(pad, "pb-4 text-left align-top font-normal")}>
                <div className="space-y-2">
                  <div className="aspect-video overflow-hidden rounded-md bg-muted">
                    {car.coverUrl ? (
                      <img {...resizedPhoto(car.coverUrl, 640, 1280)} alt="" className={cn("size-full object-cover", car.status === "removed" && "grayscale")} />
                    ) : (
                      <NoPhoto />
                    )}
                  </div>
                  {model(car) && <p className="condensed text-lg leading-none font-bold">{model(car)!.name}</p>}
                  <Link
                    to="/listings/$listingId"
                    params={{ listingId: car.listingId }}
                    // Three lines in a phone's narrow column, so the trim words after the model survive.
                    className={cn(
                      stacked ? "line-clamp-3" : "line-clamp-2",
                      "leading-tight font-medium underline-offset-4 hover:underline",
                    )}
                  >
                    {car.title}
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-ml-2.5"
                    onClick={() => {
                      focusAt.current = cars.indexOf(car);
                      remove(car.listingId);
                    }}
                  >
                    <X data-icon="inline-start" aria-hidden />
                    Remove<span className="sr-only"> {car.title} from the comparison</span>
                  </Button>
                </div>
              </th>
            ))}
            {picker && <td className={cn(pad, "pb-4 align-top")}>{picker}</td>}
          </tr>
        </thead>
        {groups
          .filter((group) => group.rows.length > 0)
          .map((group, g) => (
            <tbody key={g}>
              {group.title && (
                <tr>
                  {/* The car page's section heading; the first row's rule underlines it. */}
                  <th scope="colgroup" colSpan={columns + 1} className="pt-8 pb-3 text-left font-normal">
                    <span className={cn(sticky, "inline-flex flex-wrap items-center gap-x-3 gap-y-1.5 pr-3")}>
                      <span className="text-base font-semibold">{group.title}</span>
                      {group.note}
                    </span>
                  </th>
                </tr>
              )}
              {group.rows.map((row) => {
                const same = cars.length > 1 && row.key !== undefined && new Set(cars.map(row.key)).size === 1;
                return (
                  <Fragment key={row.label}>
                    {/* Stacked, the label takes a row of its own over the values; the row header
                        below still names the row for screen readers. */}
                    {stacked && (
                      <tr aria-hidden>
                        <td colSpan={columns + 1} className="border-t pt-2 text-xs text-muted-foreground">
                          {row.label}
                        </td>
                      </tr>
                    )}
                    <tr>
                      <th
                        scope="row"
                        className={cn(
                          sticky,
                          stacked ? "p-0" : "border-t py-2 pr-3 text-left align-top font-normal text-muted-foreground",
                        )}
                      >
                        {stacked ? <span className="sr-only">{row.label}</span> : row.label}
                      </th>
                      {cars.map((car) => (
                        <td
                          key={car.listingId}
                          // wrap-anywhere: a long unspaced value (a colour code) wraps inside its column.
                          className={cn(
                            pad,
                            stacked ? "pt-1 pb-2" : "border-t py-2",
                            "align-top tabular-nums wrap-anywhere",
                            same && "text-muted-foreground",
                          )}
                        >
                          {row.cell(car)}
                        </td>
                      ))}
                      {picker && <td className={stacked ? undefined : "border-t"} />}
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          ))}
      </table>
    </div>
  );
}

// Year, mileage and power as the car page's fact plates set them, one step below the price.
function Fact({ children }: { children: ReactNode }) {
  return <span className="condensed text-lg leading-none font-semibold">{children}</span>;
}

// The price, and its change since first seen as the car page shows it (the ink chip).
function Price({ car }: { car: BoardListing }) {
  const change = car.price.currency === car.firstPrice.currency ? car.price.amount - car.firstPrice.amount : 0;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="condensed text-2xl leading-none font-bold">{formatPrice(car.price)}</span>
      {change !== 0 && <PriceChange change={change} price={car.firstPrice} />}
    </span>
  );
}

function FitCell({ car, result }: { car: BoardListing; result: ReturnType<typeof evaluate> }) {
  const { met, total, dealBreakers } = result;
  if (total === 0 && dealBreakers.length === 0) return <span className="text-muted-foreground">No criteria set</span>;
  return (
    <div className="space-y-1">
      {/* Set like the numbers at the top of the table. */}
      {total > 0 && (
        <p className="condensed text-lg leading-none font-semibold">
          {met} of {total} met
        </p>
      )}
      {dealBreakers.map((d) => (
        <p key={d.specId} className="flex items-center gap-1 font-semibold">
          <Ban className="size-3.5 shrink-0" aria-hidden />
          {dealBreakerLabel(d, car.keySpecs)}
          <span className="sr-only">(deal-breaker)</span>
        </p>
      ))}
    </div>
  );
}

function Items({ items }: { items: string[] }) {
  if (items.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <ul className="list-disc space-y-0.5 pl-4">
      {items.map((item, i) => (
        <li key={`${item}-${i}`}>{item}</li>
      ))}
    </ul>
  );
}
