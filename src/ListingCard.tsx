import { Link } from "@tanstack/react-router";
import { Ban, ImageOff, MapPin, Minus, Plus } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { type Criteria, evaluate } from "../shared/fit";
import type { Point } from "../shared/geo";
import { InkMark, KeySpecLedger, SpecRow } from "./KeySpecLedger";
import { resizedPhoto } from "./resizedPhoto";
import { TierSlab } from "./TierSlab";
import {
  type BoardListing,
  type KeySpecDef,
  formatDistance,
  formatKm,
  formatPower,
  formatPrice,
  formatRegistrationYear,
  otherFuel,
  dealBreakerLabel,
} from "./format";

export type CardProps = {
  modelName?: string;
  /** The limits of the car's model (budget, years, mileage). */
  criteria?: Criteria;
  /** The board's key specs, in priority order (or a settings draft, for the preview). */
  specDefs: KeySpecDef[];
  /** The user's home, for the distance to the seller. */
  home?: Point | null;
  /** In the check view: how many key specs are still from the listing or unknown. */
  toConfirm?: number;
};

/**
 * How much room a car gets. The catalogue gives cars less further down the board:
 * - feature: a lone S car, a spread with the photo beside the facts;
 * - lot: several S cars, A and B (and cars shown on their own), photo over a placard;
 * - compact: Watching, a smaller lot;
 * - index: Rejected, one row with a thumbnail and its key specs on one line.
 */
export type CardVariant = "feature" | "lot" | "compact" | "index";

// The card's photo and the car page's first photo are the same image, so opening a car morphs
// one into the other and coming back morphs it home (the router's view transition, main.tsx).
// A view-transition-name must be unique on the page, and the board can show hundreds of cards,
// so only the car opened last carries it.
export const carPhotoTransition = { viewTransitionName: "car-photo" };
let openedCar: string | undefined;
const openedCarListeners = new Set<() => void>();
const subscribeOpenedCar = (listener: () => void) => {
  openedCarListeners.add(listener);
  return () => openedCarListeners.delete(listener);
};
// Called by a card's click and by the car page's route, so a car opened from elsewhere (the
// comparison) still morphs into its own card on the way back to the board.
export function openCar(listingId: string) {
  if (openedCar === listingId) return;
  openedCar = listingId;
  // Synchronously, so the board's snapshot shows the name on this card and no longer on the last one.
  flushSync(() => openedCarListeners.forEach((listener) => listener()));
}

/** Whether this car's photo carries the morph to and from its page. */
export const useOpenedCar = (listingId: string) =>
  useSyncExternalStore(subscribeOpenedCar, () => openedCar === listingId);

// A removed ad's pit board across the photo's foot, in plate colours so it holds on any
// photo; the photo itself turns grey. The smallest thumbnails drop the date.
export function RemovedBand({ removedAt, size = "md" }: { removedAt?: number; size?: "sm" | "md" }) {
  return (
    <span
      className={cn(
        "condensed flex w-full items-center justify-center gap-1.5 bg-plate-foreground leading-none font-extrabold tracking-wide whitespace-nowrap text-plate uppercase",
        size === "sm" ? "py-1 text-[0.625rem]" : "removed-band h-8 text-base",
      )}
    >
      {size !== "sm" && <Ban aria-hidden className="size-4" strokeWidth={3} />}
      Ad removed
      {removedAt !== undefined && size !== "sm" && (
        <> {new Date(removedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</>
      )}
    </span>
  );
}

// The price as a pit board bolted to the photo's corner: opaque ink in both themes. Kept small
// (owner's call, 2026-11-22): a big plate hid too much of the car.
const plateSizes = {
  sm: { box: "gap-1 pt-1 pr-1.5 pb-0.75 pl-1.5", price: "text-[1.0625rem]", change: "text-[0.625rem]" },
  md: { box: "gap-1.5 pt-1.25 pr-2 pb-1 pl-2", price: "text-[1.25rem]", change: "text-[0.6875rem]" },
  xl: {
    box: "gap-2 pt-1.5 pr-2.5 pb-1.25 pl-2.5",
    price: "text-[1.625rem] lg:text-[1.875rem]",
    change: "text-xs",
  },
};

function PricePlate({ listing, size }: { listing: BoardListing; size: keyof typeof plateSizes }) {
  const change = priceChange(listing);
  const sizes = plateSizes[size];
  return (
    <p className={cn("m-2.5 flex flex-wrap items-baseline rounded-md bg-plate text-plate-foreground shadow-lg", sizes.box)}>
      {/* A removed ad keeps its price unstruck; strikethrough would read as "reduced". */}
      {listing.status === "removed" && (
        <span className="self-center text-[0.6875rem] font-semibold tracking-wide text-plate-muted uppercase">Last price</span>
      )}
      <span className={cn("leading-none font-extrabold tracking-tight tabular-nums [font-stretch:82%]", sizes.price)}>{formatPrice(listing.price)}</span>
      {/* Plain on the plate (owner's call): the chip stays for the car page and the tower. */}
      {change !== 0 && (
        <span className={cn("font-bold whitespace-nowrap tabular-nums", change < 0 ? "text-[#75e9d8]" : "text-[#ffac92]", sizes.change)}>
          <span className="sr-only">{change < 0 ? "Down" : "Up"} </span>
          <span aria-hidden>{change < 0 ? "−" : "+"}</span>
          {formatPrice({ ...listing.price, amount: Math.abs(change) })}
        </span>
      )}
    </p>
  );
}

/** How far the price has moved since the car was first seen (0 across currencies). */
export const priceChange = (listing: Pick<BoardListing, "price" | "firstPrice">) =>
  listing.price.currency === listing.firstPrice.currency ? listing.price.amount - listing.firstPrice.amount : 0;

// The photo box keeps its ratio whatever it holds (shrink-0), and the photo fills it out of
// flow, so its natural height never sizes the box.
function Photo({
  listing,
  small = false,
  className,
  children,
}: {
  listing: BoardListing;
  /** A thumbnail: the no-photo panel says less. */
  small?: boolean;
  className?: string;
  /** Laid along the photo's foot: the price plate, then a removed ad's band. */
  children?: ReactNode;
}) {
  const removed = listing.status === "removed";
  const opened = useOpenedCar(listing.listingId);
  return (
    <div className={cn("relative shrink-0 overflow-hidden bg-muted", className)}>
      {listing.coverUrl ? (
        <img
          {...resizedPhoto(listing.coverUrl, 640, 1280)}
          alt=""
          draggable={false}
          loading="lazy"
          style={opened ? carPhotoTransition : undefined}
          className={cn("absolute inset-0 size-full object-cover", removed && "brightness-65 grayscale")}
        />
      ) : small ? (
        <NoPhoto className="flex-col gap-1 text-xs" label="No photo" />
      ) : (
        <NoPhoto className="flex-col gap-1.5 text-[0.8125rem] font-medium [&_svg]:size-5.5" />
      )}
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-start">
        {children}
        {removed && <RemovedBand removedAt={listing.removedAt} size={children ? "md" : "sm"} />}
      </div>
    </div>
  );
}

export function ListingCard({
  listing,
  modelName,
  criteria,
  specDefs,
  home,
  toConfirm,
  lot,
  variant = "lot",
  lifted = false,
  preview = false,
  showTier = false,
  take = false,
  subgrid = false,
  keyShortcuts,
  className,
}: CardProps & {
  listing: BoardListing;
  /** The car's lot number on the board. */
  lot?: number;
  variant?: CardVariant;
  /** Overrides the card's width. */
  className?: string;
  lifted?: boolean;
  /** Off the board (the map), where no section says the car's tier. */
  showTier?: boolean;
  /** Show the owner's note, pros and cons: the board does for its S cars. */
  take?: boolean;
  /** A static rendering for the settings preview: no link, so unsaved edits are not lost. */
  preview?: boolean;
  /** A lot or compact card whose parent spans two rows of the catalogue's grid as a subgrid. */
  subgrid?: boolean;
  /** The keys that move the focused card on the board, for assistive tech (aria-keyshortcuts). */
  keyShortcuts?: string;
}) {
  const { specs } = listing;
  const { dealBreakers, checks } = evaluate(
    { price: listing.price, firstRegistration: specs.firstRegistration, mileageKm: specs.mileageKm },
    criteria,
    specDefs,
    listing.keySpecs,
    listing.modelId,
  );
  const outside = (kind: Limit) => checks.some((c) => c.kind === kind && c.status === "missed");
  const lotLine = <LotLine lot={lot} model={modelName} large={variant === "feature"} />;
  // In the check view, the ledger's caption: how many key specs are left to confirm, on the
  // ledger's top edge, the one place it has on every card. With none left it keeps its line, so
  // the ledgers in a catalogue row still start level.
  const caption = toConfirm !== undefined && (
    <p
      className={cn(
        "mb-1 min-h-lh text-right leading-tight font-semibold text-muted-foreground",
        variant === "feature" ? "text-xs" : "text-[0.6875rem]",
      )}
    >
      {toConfirm > 0 && `${toConfirm} to confirm`}
    </p>
  );
  const badges = <Badges listing={listing} home={home} />;
  const ledger = (
    <div>
      {caption}
      <div className="space-y-2">
        <KeySpecLedger specs={listing.keySpecs} defs={specDefs} modelId={listing.modelId} size={variant === "feature" ? "lg" : "md"} />
        {dealBreakers.length > 0 && (
          <p className="flex items-center gap-1 text-xs font-semibold">
            <Ban className="size-3.5 shrink-0" aria-hidden />
            Deal-breaker: {dealBreakers.map((d) => dealBreakerLabel(d, listing.keySpecs)).join(", ")}
          </p>
        )}
      </div>
    </div>
  );
  const tierSlab = showTier && (
    <TierSlab
      tier={listing.tier}
      className={cn("absolute top-2 left-2 h-8 min-w-8 px-2", listing.tier.length === 1 ? "text-2xl" : "text-base")}
    />
  );

  let card: ReactNode;
  if (variant === "feature") {
    card = (
      <div className="grid h-full overflow-hidden rounded-lg bg-card lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] xl:has-[.take]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.7fr)]">
        {/* Only reserve a third column when there are notes, pros or cons to show. */}
        <Photo listing={listing} className="aspect-video lg:aspect-auto lg:min-h-72">
          <PricePlate listing={listing} size="xl" />
        </Photo>
        <div className="flex min-w-0 flex-col justify-center gap-3 p-5">
          {lotLine}
          <h3 className="text-sm leading-snug wrap-anywhere text-muted-foreground">{listing.title}</h3>
          <dl className="flex flex-wrap justify-between gap-2">
            <Figure label="Year" value={formatRegistrationYear(specs.firstRegistration)} mark={outside("year") && "year"} />
            <Figure label="Mileage" value={formatKm(specs.mileageKm)} mark={outside("mileage") && "mileage"} />
            {specs.powerKw !== undefined && <Figure label="Power" value={formatPower(specs.powerKw)} />}
          </dl>
          {badges}
          {ledger}
        </div>
        {take && <TakeLines listing={listing} className="take bg-selected p-5 lg:col-span-2 xl:col-span-1 xl:justify-center xl:border-t-0 xl:border-l" />}
      </div>
    );
  } else if (variant === "index") {
    card = (
      // An index row's key specs are one line of named cells, in the ledger's states: they are
      // why the car was rejected. Wide screens lay them along the row's middle, at no less than
      // their cells' minimum (the stats wrap first); narrower ones under its stats, in the room
      // the thumbnail leaves. One line needs about 1220px for six specs, hence xl, not lg.
      <div className="grid grid-cols-[6rem_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 py-2 xl:grid-cols-[6.5rem_13rem_minmax(min-content,1fr)_auto_7rem] xl:gap-x-5">
        <Photo listing={listing} small className="row-span-3 aspect-[4/3] w-24 rounded-xs xl:row-span-1 xl:w-26" />
        <div className="min-w-0">
          {lotLine}
          <h3 className="sr-only text-[0.8125rem] leading-snug wrap-anywhere xl:not-sr-only xl:mt-0.5 xl:line-clamp-2">{listing.title}</h3>
        </div>
        <div className="col-span-2 col-start-2 row-start-3 xl:col-span-1 xl:col-start-auto xl:row-start-auto">
          {caption}
          <SpecRow specs={listing.keySpecs} defs={specDefs} modelId={listing.modelId} />
        </div>
        <div className="col-span-2 col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 xl:col-span-1 xl:col-start-auto">
          <Stats specs={specs} outside={outside} className="text-sm" />
          {badges}
        </div>
        <p className="col-start-3 row-start-1 text-right xl:col-start-auto xl:row-start-auto">
          {listing.status === "removed" && <span className="mr-1.5 text-xs text-muted-foreground">Last price</span>}
          <span className="condensed text-[1.3125rem] leading-none font-extrabold tabular-nums lg:text-2xl">
            {formatPrice(listing.price)}
          </span>
        </p>
      </div>
    );
  } else {
    const compact = variant === "compact";
    card = (
      // A lot is two rows: everything down to the stats, then the ledger. In the catalogue they
      // are its row's tracks (a subgrid), so every ledger in a row starts at one height;
      // elsewhere the ledger is pinned to the foot, so lots that end together align.
      <div className={cn("min-w-0 rounded-lg bg-card", subgrid ? "row-span-2 grid grid-rows-subgrid" : "flex h-full flex-col")}>
        <div className="relative flex flex-col">
          <Photo listing={listing} className={cn("rounded-t-lg", compact ? "aspect-[3/2]" : "aspect-video")}>
            <PricePlate listing={listing} size={compact ? "sm" : "md"} />
          </Photo>
          {tierSlab}
          <div className={cn("flex flex-col", compact ? "gap-1.5 px-2.5 pt-2.5" : "gap-2 px-3.5 pt-3")}>
            {lotLine}
            {/* wrap-anywhere: a title with no spaces ("GT3|PDLS|APPROVED") would otherwise set the
                column's minimum width and stretch the photo past the card. */}
            <h3 className={cn("line-clamp-2 leading-snug wrap-anywhere", compact ? "text-xs" : "text-[0.8125rem]")}>
              {listing.title}
            </h3>
            {/* The badges follow the stats, and wrap under them from the left. */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <Stats specs={specs} outside={outside} className={compact ? "text-[0.8125rem]" : "text-[0.9375rem]"} />
              {badges}
            </div>
          </div>
        </div>
        <div className={cn(compact ? "px-2.5 pt-1.5 pb-2.5" : "px-3.5 pt-2 pb-3.5", !subgrid && "mt-auto")}>
          {ledger}
          {take && <TakeLines listing={listing} className="mt-3" />}
        </div>
      </div>
    );
  }

  const frame = cn(
    subgrid ? "row-span-2 grid grid-rows-subgrid" : "block h-full",
    "w-(--board-card) shrink-0 scroll-mt-14 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
    variant !== "index" && "ring-1 ring-border",
    !preview && variant !== "index" && "transition-shadow hover:ring-2 hover:ring-primary",
    lifted && "-rotate-2 bg-card shadow-[0_18px_40px_rgb(0_0_0/0.28),0_2px_6px_rgb(0_0_0/0.2)]",
    className,
  );
  return preview ? (
    <div className={frame}>{card}</div>
  ) : (
    <Link
      to="/listings/$listingId"
      params={{ listingId: listing.listingId }}
      draggable={false}
      onClick={() => openCar(listing.listingId)}
      data-car={listing.listingId}
      aria-keyshortcuts={keyShortcuts}
      className={frame}
    >
      {card}
    </Link>
  );
}

/**
 * The owner's take on a board card, to read: the note, then the pros and cons as marked lines.
 * Nothing at all for a car with none. Spans only, as the phone board's card is one link.
 */
export function TakeLines({ listing, className }: { listing: Pick<BoardListing, "notes" | "pros" | "cons">; className?: string }) {
  const { pros, cons } = listing;
  const notes = listing.notes.trim();
  if (!notes && pros.length === 0 && cons.length === 0) return null;
  const lines = [
    ...pros.map((text) => ({ text, label: "Pro", icon: <Plus className="size-3.5" aria-hidden /> })),
    ...cons.map((text) => ({ text, label: "Con", icon: <Minus className="size-3.5" aria-hidden /> })),
  ];
  return (
    <span className={cn("flex flex-col gap-1.5 border-t pt-3 text-sm leading-snug", className)}>
      <span className="text-xs font-extrabold tracking-widest text-primary uppercase">Your take</span>
      {/* Clamped: a note has no length limit and the board is a glance; the car page has it whole. */}
      {notes && <span className="line-clamp-4 wrap-anywhere whitespace-pre-line">{notes}</span>}
      {lines.length > 0 && (
        <span role="list" className="flex flex-col gap-0.5">
          {lines.map(({ text, label, icon }, i) => (
            <span key={i} role="listitem" className="flex items-start gap-1.5">
              <span className={cn("mt-0.75 shrink-0", label === "Pro" ? "text-lagoon" : "text-primary")}>{icon}</span>
              <span className="sr-only">{label}: </span>
              <span className="min-w-0 wrap-anywhere">{text}</span>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

// "LOT 2  718 GT4 RS": the lot number to say out loud, then the model when the board shows several.
function LotLine({ lot, model, large }: { lot?: number; model?: string; large: boolean }) {
  if (lot === undefined && !model) return null;
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
      {lot !== undefined && (
        <span
          className={cn(
            "font-extrabold tracking-wide whitespace-nowrap text-primary uppercase [font-stretch:85%]",
            large ? "text-sm" : "text-xs",
          )}
        >
          Lot {lot}
        </span>
      )}
      {model && (
        <span className={cn("leading-none font-extrabold italic wrap-anywhere [font-stretch:80%]", large ? "text-3xl" : "text-xl")}>
          {model}
        </span>
      )}
    </p>
  );
}

function Figure({ label, value, mark = false }: { label: string; value: string; mark?: Limit | false }) {
  return (
    <div>
      <dt className="text-[0.6875rem] font-bold tracking-[0.07em] text-muted-foreground uppercase">{label}</dt>
      <dd className="condensed text-[1.6875rem] leading-tight font-bold tabular-nums sm:text-[2rem]">
        {value}
        {mark && <InkMark mark={mark} className="ml-1.5 align-middle" />}
      </dd>
    </div>
  );
}

type Limit = "year" | "mileage";

// Year, mileage and power stay at glance level, above the key specs. The values explain
// themselves; the labels are there for screen readers.
function Stats({
  specs,
  outside,
  className,
}: {
  specs: BoardListing["specs"];
  /** Whether the value is outside the model's limits. */
  outside: (limit: Limit) => boolean;
  className?: string;
}) {
  const values = [
    { label: "First registration", value: formatRegistrationYear(specs.firstRegistration), mark: outside("year") && "year" },
    { label: "Mileage", value: formatKm(specs.mileageKm), mark: outside("mileage") && "mileage" },
    ...(specs.powerKw !== undefined ? [{ label: "Power", value: formatPower(specs.powerKw), mark: false as const }] : []),
  ] satisfies { label: string; value: string; mark: Limit | false }[];
  return (
    <dl className={cn("flex flex-wrap items-baseline gap-x-1.5 font-semibold whitespace-nowrap tabular-nums", className)}>
      {values.map(({ label, value, mark }, index) => (
        <div key={label} className="flex items-baseline gap-x-1.5">
          {index > 0 && (
            <span aria-hidden className="font-normal text-muted-foreground">
              ·
            </span>
          )}
          <dt className="sr-only">{label}</dt>
          <dd>
            {value}
            {mark && <InkMark mark={mark} className="ml-1 -translate-y-px align-middle" />}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Badges({ listing, home }: { listing: BoardListing; home?: Point | null }) {
  const { specs, country } = listing;
  const fuel = otherFuel(specs.fuel);
  const distance = formatDistance(home, listing.geo);
  const place = [listing.location ?? country, distance && `${distance} away`].filter(Boolean).join(" · ");
  const vat = listing.status !== "removed" && listing.price.vatDeductible;
  if (!fuel && specs.gearbox !== "manual" && !country && !vat) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {fuel && <Badge variant="outline">{fuel}</Badge>}
      {/* Nearly every car is an automatic (PDK), so only a manual is worth a badge.
          "MT" keeps the badges on the specs line, where "Manual" wrapped them. */}
      {specs.gearbox === "manual" && (
        <Tooltip>
          <TooltipTrigger render={<Badge variant="outline" />}>
            <span aria-hidden>MT</span>
            <span className="sr-only">Manual</span>
          </TooltipTrigger>
          <TooltipContent>Manual</TooltipContent>
        </Tooltip>
      )}
      {/* The country is enough to judge the trip at a glance; the place and distance
          are on hover and on the car page. The pin marks it as a place, so "AT" (Austria)
          beside "MT" never reads as an automatic. */}
      {country && (
        <Tooltip>
          <TooltipTrigger render={<Badge variant="outline" />}>
            <MapPin data-icon="inline-start" aria-hidden />
            <span aria-hidden>{country}</span>
            <span className="sr-only">Seller: {place}</span>
          </TooltipTrigger>
          <TooltipContent>{place}</TooltipContent>
        </Tooltip>
      )}
      {vat && <Badge variant="outline">VAT reclaimable</Badge>}
    </div>
  );
}

// The title sits right below, so the panel only states what is missing.
export function NoPhoto({ className, label = "No photo saved" }: { className?: string; label?: string }) {
  return (
    // Ink at 75%, not muted grey: grey on the photo box's fill is under 4.5:1.
    <div className={cn("flex size-full items-center justify-center gap-2 text-sm text-foreground/75", className)}>
      <ImageOff className="size-4" aria-hidden />
      {label}
    </div>
  );
}
