import { ChevronDown, ChevronUp } from "lucide-react";
import type { ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../convex/_generated/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { type BoardData, type BoardSpecs, formatDate, formatKm, formatPower, formatPrice, formatRegistration, type Tier, tiers } from "./format";
import { PriceChange } from "./PriceChange";
import { saving } from "./SaveFailure";
import { ModelControl } from "./SpecEditor";
import { useMoveListing } from "./Board";
import { ordinal, rankBetween } from "./boardOrder";
import { tierColor, tierName } from "./TierSlab";

type Car = NonNullable<FunctionReturnType<typeof api.board.listing>>;

const shortDate = (timestamp: number) =>
  new Date(timestamp).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

// The "driver detail" of a timing screen: the car's title, its tier slab beside the model
// and price, and the tier control with its place in the tier. The facts that decide a trip
// (price change, VAT, distance) sit under the price. Read-only (a shared link), it shows the
// tier and model without their controls; without the board's cars it leaves out the place in
// the tier.
export function CarDriver({
  car,
  board,
  distance,
  readOnly = false,
}: {
  car: Car;
  board: (BoardSpecs & { listings?: BoardData["listings"] }) | null | undefined;
  distance: string | null;
  readOnly?: boolean;
}) {
  const move = useMoveListing();
  const removed = car.status === "removed";
  const { price } = car;
  const prices = car.history.flatMap((entry) => (entry.price ? [{ ...entry.price, at: entry.capturedAt }] : []));
  const change = prices.length > 1 && prices[0].currency === price.currency ? price.amount - prices[0].amount : 0;

  // The car's place among the tier's cars on the board, which hides removed ads.
  const lane = (board?.listings ?? [])
    .filter((l) => l.tier === car.tier && l.status !== "removed")
    .toSorted((a, b) => a.rank - b.rank);
  const place = lane.findIndex((l) => l.listingId === car.listingId);
  const step = (by: -1 | 1) => {
    const [before, after] = by < 0 ? [lane[place - 2], lane[place - 1]] : [lane[place + 1], lane[place + 2]];
    void saving(
      move({ listingId: car.listingId, tier: car.tier, rank: rankBetween(before?.rank, after?.rank), after: before?.listingId ?? null }),
      "the move",
    );
  };
  const label = tierName(car.tier);

  return (
    <section aria-label="Price and tier" className="min-w-0 rounded-xl border bg-card p-3 sm:p-5">
      {/* With photos, the band across the photo says it. */}
      {removed && car.removedAt && car.photos.length === 0 && (
        <Badge className="mb-2">Ad removed {formatDate(car.removedAt)}</Badge>
      )}
      <h1 className="mb-3.5 text-xl leading-tight font-bold wrap-anywhere sm:text-2xl">{car.title}</h1>
      <div className="flex items-stretch gap-4">
        <div
          className={cn(
            "tier-badge tier-striped condensed festive-slab relative flex w-21 shrink-0 flex-col items-center justify-center rounded-lg px-2 py-3 sm:w-27",
            tierColor[car.tier],
          )}
        >
          <span
            className={cn(
              "leading-[0.82] font-black italic",
              label.length === 1 ? "text-[4.375rem] sm:text-[5.75rem]" : "text-xl leading-none sm:text-2xl",
            )}
          >
            {label}
          </span>
          {/* The car's place in its tier in lap-board type: the number large, "/8" quieter. */}
          {/* Read-only there is no place to count; the foot names the slab, so a lone "S" beside
              the model never reads as a trim. */}
          {readOnly && place < 0 && (
            <span className="mt-2 text-xs leading-none font-bold tracking-wide uppercase opacity-70">Tier</span>
          )}
          {place >= 0 && (
            <span className="mt-2 leading-none font-bold whitespace-nowrap tabular-nums">
              <span aria-hidden>
                <span className="text-[1.375rem] sm:text-[1.625rem]">{place + 1}</span>
                <span className="text-sm opacity-70 sm:text-base"> /{lane.length}</span>
              </span>
              <span className="sr-only">
                {ordinal(place + 1)} of {lane.length}
              </span>
            </span>
          )}
        </div>
        <div className="min-w-0 space-y-1">
          {board && <ModelControl listingId={car.listingId} modelId={car.modelId} board={board} readOnly={readOnly} />}
          {removed && <p className="text-sm text-muted-foreground">Last price</p>}
          <p className="condensed text-lagoon text-[2.75rem] leading-[0.95] max-[23rem]:text-4xl font-bold tracking-tight tabular-nums sm:text-[3.625rem]">
            {formatPrice(price)}
          </p>
          {change !== 0 && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-sm">
              <PriceChange change={change} price={prices[0]} className="h-6 text-[0.9375rem]" />
              <span>since first seen, {shortDate(prices[0].at)}</span>
            </p>
          )}
          {price.vatDeductible && (
            <p className="text-[0.8125rem] text-muted-foreground">
              VAT reclaimable
              {price.netAmount !== undefined && `, ${formatPrice({ ...price, amount: price.netAmount })} net`}
            </p>
          )}
          {/* How far is a buy-or-skip fact, so it sits with the price (details in Location). */}
          {/* A shared link's visitor would take the distance as their own, so they get the place
              alone; Location says whose home the distance is from. */}
          {readOnly
            ? car.seller.location && <p className="text-[0.8125rem]">{car.seller.location}</p>
            : distance && (
                <p className="text-[0.8125rem]">
                  {car.seller.location} · <span className="font-semibold">{distance} away</span>
                </p>
              )}
        </div>
      </div>

      {!readOnly && (
        <>
      <ToggleGroup
        aria-label="Tier"
        variant="outline"
        value={[car.tier]}
        onValueChange={(value) => {
          const tier = tiers.find((t) => t.tier === value[0])?.tier;
          if (tier) void saving(move({ listingId: car.listingId, tier, rank: Date.now() }), "the tier");
        }}
        className="mt-4 grid w-full grid-cols-[1fr_1fr_1fr_2fr_2fr] gap-1.5"
      >
        {tiers.map(({ tier, label }) => (
          <ToggleGroupItem
            key={tier}
            value={tier}
            className={cn(
              "condensed h-12 w-full rounded-md bg-card px-1 font-extrabold data-pressed:border-transparent data-pressed:bg-(--tier) data-pressed:text-signal-foreground sm:h-11.5",
              tierColor[tier],
              label.length === 1 ? "text-[1.625rem] sm:text-[1.75rem]" : "text-base sm:text-lg",
            )}
          >
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {place >= 0 && (
        <TierPosition tier={car.tier} place={place} count={lane.length} onStep={step} />
      )}
        </>
      )}
    </section>
  );
}

function TierPosition({
  tier,
  place,
  count,
  onStep,
}: {
  tier: Tier;
  place: number;
  count: number;
  onStep: (by: -1 | 1) => void;
}) {
  return (
    <div className="mt-2.5 flex items-center gap-1.5 text-[0.8125rem]">
      {/* The slab's foot already counts the place; this line only moves it. */}
      <span className="text-muted-foreground">Move within {tierName(tier)}</span>
      <span className="ml-auto flex gap-1.5">
        <Button
          type="button"
          variant="outline"
          // Stays focusable at the end of the tier, so focus is not dropped to the page top.
          className="max-sm:h-11 data-disabled:pointer-events-none data-disabled:opacity-50"
          disabled={place === 0}
          focusableWhenDisabled
          aria-label={`Move up in ${tierName(tier)}`}
          onClick={() => onStep(-1)}
        >
          <ChevronUp data-icon="inline-start" aria-hidden />
          Up
        </Button>
        <Button
          type="button"
          variant="outline"
          className="max-sm:h-11 data-disabled:pointer-events-none data-disabled:opacity-50"
          disabled={place === count - 1}
          focusableWhenDisabled
          aria-label={`Move down in ${tierName(tier)}`}
          onClick={() => onStep(1)}
        >
          <ChevronDown data-icon="inline-start" aria-hidden />
          Down
        </Button>
      </span>
    </div>
  );
}

// Registration, mileage and power as a three-cell readout, read at a glance like the
// board's year, mileage and power columns.
export function CarNumbers({ details }: { details: Car["details"] }) {
  const { powerKw } = details;
  const cells: [string, ReactNode][] = [
    ["Registered", formatRegistration(details.firstRegistration)],
    ["Mileage", formatKm(details.mileageKm)],
    [
      "Power",
      powerKw === undefined ? (
        "—"
      ) : (
        <>
          <span className="whitespace-nowrap">{formatPower(powerKw)}</span>{" "}
          <span className="text-sm whitespace-nowrap text-muted-foreground @md:text-base">{powerKw}&nbsp;kW</span>
        </>
      ),
    ],
  ];
  return (
    <dl aria-label="Registration, mileage and power" className="@container grid grid-cols-3 rounded-lg border bg-card">
      {cells.map(([label, value]) => (
        <div key={label} className="flex min-w-0 flex-col gap-0.5 border-l px-2.5 py-2.5 first:border-l-0 @md:px-3.5">
          <dt className="condensed text-xs font-bold tracking-wide text-muted-foreground uppercase">{label}</dt>
          <dd className="condensed text-[1.375rem] leading-none font-bold tabular-nums @md:text-[1.75rem]">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
