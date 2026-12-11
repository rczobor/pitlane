import { DndContext, DragOverlay, useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Link } from "@tanstack/react-router";
import { ImageOff } from "lucide-react";
import type { HTMLAttributes, Ref } from "react";
import { evaluate } from "../shared/fit";
import { keyStep } from "./boardOrder";
import { CardMenu } from "./BoardActions";
import { type BoardListing, formatKm, formatPrice, type KeySpecDef, type Tier, tiers } from "./format";
import { InkMark, SpecMarks } from "./KeySpecLedger";
import { carPhotoTransition, openCar, priceChange, RemovedBand, TakeLines, useOpenedCar } from "./ListingCard";
import { PriceChange } from "./PriceChange";
import { cardSnow } from "./Festive";
import { resizedPhoto } from "./resizedPhoto";
import { sectionSlabColor } from "./TierSlab";
import { sectionsOf, type TierViewProps, useTierDrag } from "./useTierDrag";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * The board under 640px: one card per car in rank order. Down to B each is a full-width
 * photo with the price, mileage and key specs under it (owner's call, 2026-11-22: the photo
 * decides at a glance; the car page has the rest), and an S car adds the owner's take.
 * Watching and Rejected are rows with a thumbnail (owner's call, 2026-12-06).
 */
export function Tower({
  view,
  specDefs,
}: {
  view: TierViewProps;
  /** The board's key specs, in priority order. */
  specDefs: KeySpecDef[];
}) {
  const drag = useTierDrag({ ...view, axis: "y" });
  const sections = sectionsOf(drag.lanes, view.byId, tiers);
  const { active } = drag;
  const rowProps = { view, specDefs };
  return (
    <DndContext {...drag.dndProps}>
      <div>
        {sections.map((section) => (
          <TowerSector
            key={section.tier}
            {...section}
            dragging={active !== undefined}
            target={drag.targetTier === section.tier}
            rowProps={rowProps}
          />
        ))}
      </div>
      <DragOverlay>{active && <TowerCard listing={active} lifted {...rowProps} />}</DragOverlay>
    </DndContext>
  );
}

function TowerSector({
  tier,
  label,
  listings,
  dragging,
  target,
  rowProps,
}: {
  tier: Tier;
  label: string;
  listings: BoardListing[];
  dragging: boolean;
  target: boolean;
  rowProps: RowProps;
}) {
  const { setNodeRef } = useDroppable({ id: tier });
  const count = listings.length;
  return (
    <section ref={setNodeRef} aria-label={`${label} tier`} className="mt-4 first:mt-2.5">
      {/* Every tier label shares one size on phones, so the bars match. */}
      <div className={cn("festive-slab relative flex h-11 items-center justify-between rounded-md px-3", sectionSlabColor(tier))}>
        <h2 className="condensed text-[1.875rem] leading-none font-extrabold">{label}</h2>
        <p className="text-[0.78125rem] font-semibold">
          <b className="condensed text-[1.0625rem] font-extrabold">{count}</b> {count === 1 ? "car" : "cars"}
        </p>
      </div>
      <div
        className={cn(
          "mt-2 flex flex-col rounded-md transition-colors",
          rowTier(tier) ? "gap-1.5" : "gap-3",
          // The sector a dragged car would land in tints.
          target && "bg-foreground/9",
        )}
      >
        <SortableContext items={listings.map((l) => l.listingId)} strategy={verticalListSortingStrategy}>
          {listings.map((listing) => (
            <SortableCard key={listing.listingId} listing={listing} {...rowProps} />
          ))}
        </SortableContext>
        {count === 0 && (
          <p className="flex min-h-13 items-center rounded-md bg-card px-3 font-semibold">
            {dragging ? "Drop here" : tier === "watching" ? "No cars. New cars land here." : "No cars"}
          </p>
        )}
      </div>
    </section>
  );
}

type RowProps = { view: TierViewProps; specDefs: KeySpecDef[] };

// Below B a car is a row with a thumbnail, as in the catalogue: these tiers hold the most
// cars and the least decided ones, and full photos made them most of the scroll.
const rowTier = (tier: Tier) => tier === "watching" || tier === "rejected";

// A long press lifts the card to drag it up or down the board; Alt+Shift+↑/↓ moves the focused car
// one place, into the next tier at a sector's edge.
function SortableCard({ listing, ...props }: RowProps & { listing: BoardListing }) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: listing.listingId });
  return (
    <TowerCard
      listing={listing}
      {...props}
      cardRef={setNodeRef}
      placeholder={isDragging}
      cardProps={{
        style: { transform: CSS.Translate.toString(transform), transition },
        ...listeners,
        onKeyDown: (event) => {
          const step = keyStep(event, { ArrowUp: { by: "place", delta: -1, cross: true }, ArrowDown: { by: "place", delta: 1, cross: true } });
          if (step) props.view.onStep(listing.listingId, step);
        },
      }}
    />
  );
}

function TowerCard({
  listing,
  view,
  specDefs,
  lifted = false,
  placeholder = false,
  cardRef,
  cardProps,
}: RowProps & {
  listing: BoardListing;
  lifted?: boolean;
  /** The card's old place while it is dragged: a flat tint. */
  placeholder?: boolean;
  cardRef?: Ref<HTMLDivElement>;
  cardProps?: HTMLAttributes<HTMLDivElement>;
}) {
  const { specs } = listing;
  const { criteria, modelName, toConfirm } = view.cardProps(listing);
  const { checks } = evaluate(
    { price: listing.price, firstRegistration: specs.firstRegistration, mileageKm: specs.mileageKm },
    criteria,
    specDefs,
    listing.keySpecs,
    listing.modelId,
  );
  const overMileage = checks.some((c) => c.kind === "mileage" && c.status === "missed");
  // By the car's own tier, not the section it is dragged through: its slot then keeps its
  // size, and the board does not shift under the finger as it changes tier.
  const row = rowTier(listing.tier);
  const snow = row ? undefined : cardSnow(listing.listingId);
  const lot = (
    // The car's lot number, as the catalogue shows it.
    <span className="condensed text-base font-bold text-muted-foreground tabular-nums">
      {view.lots.get(listing.listingId)}
      <span className="sr-only">.</span>
    </span>
  );
  const mileage = (
    <span className={cn("condensed ml-auto font-bold whitespace-nowrap tabular-nums", row ? "text-[0.9375rem]" : "text-[1.0625rem]")}>
      {formatKm(specs.mileageKm)}
      {overMileage && <InkMark mark="mileage" className="ml-1 align-[2px]" />}
    </span>
  );
  const marks = <SpecMarks specs={listing.keySpecs} defs={specDefs} modelId={listing.modelId} />;
  const confirm = toConfirm !== undefined && <span className="text-xs leading-tight font-semibold">{toConfirm} to confirm</span>;
  return (
    <div
      ref={cardRef}
      {...cardProps}
      style={{ ...cardProps?.style, ...snow }}
      className={cn(
        "group/card relative overflow-hidden rounded-md bg-card select-none [-webkit-touch-callout:none]",
        // The card clips its photo's corners, so its snow lies inside, along the photo's top.
        snow && !placeholder && "festive-card festive-card-inset",
        // A removed ad sits on the concrete.
        listing.status === "removed" && "bg-background ring-1 ring-border ring-inset",
        lifted && "-rotate-[0.6deg] shadow-[0_14px_30px_-8px_rgb(0_0_0/0.35),0_0_0_1px_var(--color-input)]",
        placeholder && "bg-foreground/8 *:invisible",
      )}
    >
      <Link
        to="/listings/$listingId"
        params={{ listingId: listing.listingId }}
        draggable={false}
        onClick={() => openCar(listing.listingId)}
        data-car={listing.listingId}
        aria-keyshortcuts="Alt+Shift+ArrowUp Alt+Shift+ArrowDown"
        className="block rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        {row ? (
          // The thumbnail is too small to name the car, so the row does; the title stays for
          // screen readers and find-in-page.
          <span className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 p-2">
            <Photo listing={listing} small />
            <span className="flex min-w-0 flex-col gap-1.5">
              {/* The menu sits over this line's end. */}
              <span className="flex items-baseline gap-x-2 pr-9">
                {lot}
                <span className="condensed truncate text-[1.0625rem] leading-tight font-bold">{modelName ?? listing.title}</span>
                {modelName && <span className="sr-only">: {listing.title}</span>}
              </span>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="condensed text-[1.375rem] leading-none font-extrabold tabular-nums">{formatPrice(listing.price)}</span>
                <PriceNote listing={listing} />
                {mileage}
              </span>
            </span>
            <span className="col-span-2 flex flex-col gap-1.5 empty:hidden">
              {marks}
              {confirm}
            </span>
          </span>
        ) : (
          <>
            <Photo listing={listing} />
            <span className="flex flex-col gap-2 px-3 pt-2.5 pb-3">
              {/* Wraps rather than clipping the mileage beside a long price and its chip. */}
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {lot}
                <span className="condensed text-[1.625rem] leading-none font-extrabold tabular-nums">{formatPrice(listing.price)}</span>
                <PriceNote listing={listing} />
                {mileage}
              </span>
              {marks}
              {confirm}
              {/* Your own words on the cars at the top of the board. */}
              {listing.tier === "S" && <TakeLines listing={listing} className="mt-1" />}
              {/* The title and model name the car for screen readers and find-in-page; the card shows the photo. */}
              <span className="sr-only">
                {modelName && `${modelName}: `}
                {listing.title}
              </span>
            </span>
          </>
        )}
      </Link>
      {!lifted && (
        <CardMenu
          listing={listing}
          canMarkRemoved={view.canMarkRemoved}
          onAction={(action) => view.onAction(listing, action)}
          className={cn("absolute z-2", row ? "top-1.5 right-1.5" : "top-2 right-2")}
        />
      )}
    </div>
  );
}

// Beside the price: an ink flag where the price moved (colour only marks change), the VAT
// badge, or "Last price" on a removed ad.
function PriceNote({ listing }: { listing: BoardListing }) {
  if (listing.status === "removed") return <span className="text-xs font-semibold text-muted-foreground">Last price</span>;
  const change = priceChange(listing);
  if (change !== 0) {
    return (
      <span>
        <PriceChange change={change} price={listing.firstPrice} amountClassName="sr-only" className="gap-0.5 px-1" />
        <span className="sr-only"> since first seen</span>
      </span>
    );
  }
  return listing.price.vatDeductible ? (
    <Badge variant="outline" className="h-4.5 rounded-sm px-1 text-[0.625rem]">
      VAT<span className="sr-only"> reclaimable</span>
    </Badge>
  ) : null;
}

function Photo({ listing, small = false }: { listing: BoardListing; /** A row's thumbnail. */ small?: boolean }) {
  const removed = listing.status === "removed";
  const opened = useOpenedCar(listing.listingId);
  return (
    <span
      className={cn(
        "relative flex w-full items-center justify-center overflow-hidden bg-muted text-muted-foreground",
        small ? "aspect-[4/3] rounded-xs" : "aspect-[3/2]",
      )}
    >
      {listing.coverUrl ? (
        <img
          {...resizedPhoto(listing.coverUrl, 640, 1280)}
          alt=""
          draggable={false}
          loading="lazy"
          style={opened ? carPhotoTransition : undefined}
          className={cn("size-full object-cover", removed && "brightness-65 grayscale")}
        />
      ) : small ? (
        <span className="flex flex-col items-center gap-1 text-xs text-foreground/75">
          <ImageOff className="size-4" aria-hidden />
          No photo
        </span>
      ) : (
        // The card shows no model, so the panel names the car (screen readers hear the title once, below).
        // Ink at 75%, not muted grey: grey on the panel's fill is under 4.5:1.
        <span className="flex flex-col items-center gap-1.5 px-8 text-center text-[0.8125rem] font-medium text-foreground/75">
          <ImageOff className="size-5.5" aria-hidden />
          <span aria-hidden className="line-clamp-2 text-sm font-semibold text-foreground">
            {listing.title}
          </span>
          No photo saved
        </span>
      )}
      {removed && (
        <span className="absolute inset-x-0 bottom-0">
          <RemovedBand removedAt={listing.removedAt} size={small ? "sm" : "md"} />
        </span>
      )}
    </span>
  );
}
