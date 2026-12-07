import { Link, useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Flag,
  Languages,
  ScanSearch,
  Trash2,
  Undo2,
} from "lucide-react";
import { useMutation, useQuery } from "convex/react";
import { lazy, type ReactNode, type RefObject, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../convex/_generated/api";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { FunctionReturnType } from "convex/server";
import { type BoardData, type BoardSpecs, formatDateTime, formatDistance, formatDrivetrain } from "./format";
import { toCheck } from "../shared/fit";
import { boardView, lastBoardSearch } from "./Board";
import { neighbours } from "./boardOrder";
import { CarDriver, CarNumbers } from "./CarDriver";
import { CheckMode } from "./CheckMode";
import { FitSection } from "./Fit";
import { Gallery, galleryColumns, useTheatre } from "./Gallery";
import { mapboxToken } from "./mapbox";
import { PriceLaps } from "./PriceLaps";
import { type CarExit, RemoveCarDialog } from "./RemoveCar";
import { ShareCar } from "./ShareCar";
import { SpecSheet } from "./SpecEditor";
import { useMediaQuery } from "./useMediaQuery";
import { useTitle } from "./useTitle";
import { TakeReadout, YourTake } from "./YourTake";

const SellerMap = lazy(() => import("./SellerMap"));

type Car = NonNullable<FunctionReturnType<typeof api.board.listing>>;

// A step between cars with the page's arrows: the car it goes to, and the arrow it was taken with.
export type CarStep = { to: string; by: "previous" | "next" };

export function ListingRoute() {
  const { listingId } = useParams({ from: "/app/listings/$listingId" });
  // Outlives each car's page, so the next one can put focus back on the arrow just used.
  const steppedRef = useRef<CarStep | null>(null);
  // Keyed so check mode, open editors and unsaved notes never carry over to another car.
  return <ListingPage key={listingId} listingId={listingId} steppedRef={steppedRef} />;
}

export function ListingPage({ listingId, steppedRef }: { listingId: string; steppedRef: RefObject<CarStep | null> }) {
  const listing = useQuery(api.board.listing, { listingId });
  // Model and key-spec definitions live on the board; this shares the board's subscription.
  const board = useQuery(api.board.get);
  const [theatre] = useTheatre();
  // Set while removing: the listing query turns null before the navigation to the board lands.
  const [leaving, setLeaving] = useState(false);
  // Check mode is in the address, so Back leaves it and "Next car to check" can open it.
  const { check } = useSearch({ from: "/app/listings/$listingId" });
  const navigate = useNavigate({ from: "/listings/$listingId" });
  const router = useRouter();
  const enteredHere = useRef(false);
  const setChecking = (on: boolean) => {
    if (on) {
      enteredHere.current = true;
      void navigate({ search: { check: true } });
    } else if (enteredHere.current) {
      enteredHere.current = false;
      router.history.back();
    } else {
      void navigate({ search: {}, replace: true });
    }
  };
  useTitle(listing?.title);

  // The board holds the car's model, its place in the tier and the key-spec definitions, which
  // sit above the fold (the model picker, the key specs). Drawing the car before they arrive
  // would push the page down as each one lands, so wait for both. From the board it is already here.
  if (listing === undefined || board === undefined) return <ListingSkeleton theatre={theatre} />;
  if (listing === null && leaving) return null;
  if (listing === null) {
    return (
      <main className="max-w-[1600px] space-y-2 px-4 sm:px-8">
        <BackLink />
        <h1 className="condensed text-4xl leading-none font-extrabold">Not on your board</h1>
        <p>This car isn't on your board any more, or the link is wrong.</p>
      </main>
    );
  }
  // The next car with key specs to check, in the board's order and filter, for when this one is done.
  const current = board?.listings.find((l) => l.listingId === listingId);
  const queue = board && current && neighbours(boardView(board, { ...lastBoardSearch(), check: true }).visible, current);
  const nextId = queue && (queue.next ?? queue.first);
  const nextCar = nextId ? board?.listings.find((l) => l.listingId === nextId) : undefined;
  return (
    <CarView
      listing={listing}
      board={board}
      distance={formatDistance(board?.home, listing.geo)}
      onLeaving={setLeaving}
      steps={<CarSteps board={board} listingId={listingId} steppedRef={steppedRef} />}
      checking={check === true}
      onChecking={setChecking}
      nextToCheck={nextCar && { listingId: nextCar.listingId, title: nextCar.title }}
    />
  );
}

// Previous and next car in the board's order, as the board was last shown (its filter kept),
// so the cars can be gone through one after another without the board in between.
export function CarSteps({
  board,
  listingId,
  steppedRef,
}: {
  board: BoardData | null;
  listingId: string;
  steppedRef: RefObject<CarStep | null>;
}) {
  const nav = useRef<HTMLElement>(null);
  // Each car's page is built anew, which drops focus to the page top on every step. The arrow
  // just used takes it back (the other one when this car is at that end of the board), unless
  // focus moved on while the car loaded.
  useEffect(() => {
    const step = steppedRef.current;
    steppedRef.current = null;
    const focused = document.activeElement;
    if (step?.to !== listingId || (focused && focused !== document.body)) return;
    const arrows = [...(nav.current?.querySelectorAll<HTMLElement>("a[data-step]") ?? [])];
    (arrows.find((arrow) => arrow.dataset.step === step.by) ?? arrows[0])?.focus({ preventScroll: true });
  }, [steppedRef, listingId]);
  const current = board?.listings.find((l) => l.listingId === listingId);
  if (!board || !current) return null;
  const { visible } = boardView(board, lastBoardSearch());
  const { previous, next, index, count, listed } = neighbours(visible, current);
  if (!previous && !next) return null;
  const name = (id: string) => board.listings.find((l) => l.listingId === id)?.title ?? "car";
  const arrow = "size-11 rounded-lg";
  const step = (id: string | undefined, by: CarStep["by"], icon: ReactNode) =>
    id ? (
      <Link
        to="/listings/$listingId"
        params={{ listingId: id }}
        aria-label={`${by === "previous" ? "Previous" : "Next"} car: ${name(id)}`}
        data-step={by}
        onClick={() => {
          steppedRef.current = { to: id, by };
        }}
        className={buttonVariants({ variant: "outline", size: "icon", className: arrow })}
      >
        {icon}
      </Link>
    ) : (
      <span aria-hidden className={buttonVariants({ variant: "outline", size: "icon", className: cn(arrow, "opacity-50") })}>
        {icon}
      </span>
    );
  return (
    <nav ref={nav} aria-label="Cars on the board" className="flex items-center gap-2">
      {step(previous, "previous", <ChevronLeft aria-hidden />)}
      {/* The lot number in lap-board type, as the board numbers it; a car the view leaves out
          (just checked off the check view) has no lot there, so only the arrows show. */}
      {listed && (
        <span className="condensed leading-none font-bold whitespace-nowrap tabular-nums">
          <span className="mr-1 text-xs tracking-wide text-muted-foreground uppercase">Lot</span>
          <span aria-hidden>
            <span className="text-lg">{index + 1}</span>
            <span className="text-sm text-muted-foreground"> /{count}</span>
          </span>
          <span className="sr-only">
            {index + 1} of {count}
          </span>
        </span>
      )}
      {step(next, "next", <ChevronRight aria-hidden />)}
    </nav>
  );
}

// The car page's parts, which each layout places in its own order (see Slot).
const carParts = [
  "gallery",
  "driver",
  "numbers",
  "takeReadout",
  "offBoard",
  "keySpecs",
  "fit",
  "listingDetails",
  "history",
  "options",
  "description",
  "yourTake",
  "location",
  "share",
] as const;
type CarPart = (typeof carParts)[number];

// The car's page. The owner's (`onLeaving` set) edits it; a shared link's is read-only: no
// tier, model or key-spec controls, the notes as text, and no way off the board.
export function CarView({
  listing,
  board,
  distance,
  onLeaving,
  steps,
  checking = false,
  onChecking,
  nextToCheck,
}: {
  listing: Car;
  board: (BoardSpecs & Partial<Pick<BoardData, "home" | "canMarkRemoved">>) | null;
  distance: string | null;
  onLeaving?: (leaving: boolean) => void;
  steps?: ReactNode;
  checking?: boolean;
  onChecking?: (checking: boolean) => void;
  nextToCheck?: { listingId: string; title: string };
}) {
  const readOnly = !onLeaving;
  const putBack = useMutation(api.board.putBack);
  const [putBackFailed, setPutBackFailed] = useState(false);
  const [theatre, toggleTheatre] = useTheatre();
  // The kind stays set while the dialog animates closed, so its text does not switch.
  const [exitKind, setExitKind] = useState<CarExit>("remove");
  const [exitOpen, setExitOpen] = useState(false);
  const navigate = useNavigate();
  // Below lg the page is one column in task order; from lg up, two columns. Each gets its own
  // source order, so screen readers and Tab follow what the screen shows.
  const wide = useMediaQuery("(min-width: 1024px)");
  // Each part renders once, into a node of its own that the layout for the current width
  // adopts (see Slot). Crossing 1024px, as a tablet turning does, then moves the parts instead
  // of rebuilding them: an open photo, an open key-spec editor and half-typed text survive.
  const [nodes] = useState(() =>
    Object.fromEntries(carParts.map((part) => [part, Object.assign(document.createElement("div"), { className: "contents" })])),
  );

  const { details, seller } = listing;
  const removed = listing.status === "removed";
  // A failed re-check leaves the data as it was; say so until a later check succeeds.
  const failed = listing.lastFailedCheckAt !== undefined && listing.lastFailedCheckAt > listing.lastCheckedAt;
  // Registration, mileage and power are in the numbers beside the price.
  const specs = [
    ["Gearbox", formatDrivetrain(details)],
    ["Body", details.bodyType],
    ["Colour", details.color],
    ["Previous owners", details.previousOwners?.toString()],
  ].filter((row): row is [string, string] => row[1] !== undefined);

  const unchecked = toCheck(listing.keySpecs);
  const model = board?.models.find((m) => m.id === listing.modelId);

  if (checking && board && !readOnly) {
    return (
      <main className="max-w-[1600px] px-4 pb-16 sm:px-8">
        <BackLink />
        <CheckMode
          listingId={listing.listingId}
          title={listing.title}
          modelId={listing.modelId}
          keySpecs={listing.keySpecs}
          photos={listing.photos}
          removed={removed}
          removedAt={listing.removedAt}
          board={board}
          onDone={() => onChecking?.(false)}
          theatre={theatre}
          onTheatreToggle={toggleTheatre}
          next={nextToCheck}
        />
      </main>
    );
  }

  // The way off the board comes last at every width: it is rare, and one of its actions
  // deletes the user's take on the car. A removed ad has nothing else left to decide (put
  // back or delete), so there it follows the price and tier.
  const offBoard = !readOnly && (
    <Section title="Off the board" id="off-board">
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-[11rem_1fr] sm:items-start">
        {removed && board?.canMarkRemoved && (
          <ExitRow
            icon={<Undo2 data-icon="inline-start" aria-hidden />}
            label="Put back on board"
            hint="If the ad is still up: shows it on the board again, and re-checks resume."
            error={putBackFailed ? "Putting it back failed. Try again." : undefined}
            onClick={() => {
              setPutBackFailed(false);
              putBack({ listingId: listing.listingId }).catch(() => setPutBackFailed(true));
            }}
          />
        )}
        {!removed && board?.canMarkRemoved && (
          <ExitRow
            icon={<Flag data-icon="inline-start" aria-hidden />}
            label="Mark ad as removed"
            hint="Sold or withdrawn. Keeps everything: tier, notes, key specs, price history and photos. Hidden from the board; “Show removed” lists it."
            onClick={() => {
              setExitKind("markRemoved");
              setExitOpen(true);
            }}
          />
        )}
        <ExitRow
          icon={<Trash2 data-icon="inline-start" aria-hidden />}
          label="Delete from board"
          hint={
            removed
              ? "Deletes everything: tier, notes, key specs, price history and photos. The ad is gone, so this can't be undone."
              : "Deletes everything: tier, notes, key specs, price history and photos. Adding the listing again starts it over in Watching."
          }
          onClick={() => {
            setExitKind("remove");
            setExitOpen(true);
          }}
        />
      </div>
      <RemoveCarDialog
        kind={exitKind}
        car={listing}
        open={exitOpen}
        onOpenChange={setExitOpen}
        onLeaving={(leaving) => onLeaving?.(leaving)}
        onRemoved={() =>
          exitKind === "remove" ? navigate({ to: "/", search: lastBoardSearch(), replace: true }) : undefined
        }
      />
    </Section>
  );

  // The page's parts, placed below by width.
  const gallery = (
    <Gallery
      photos={listing.photos}
      removed={removed}
      removedAt={listing.removedAt}
      theatre={theatre}
      onTheatreToggle={toggleTheatre}
      className="max-sm:-mx-4"
    />
  );
  const keySpecs = board && listing.keySpecs.length > 0 && (
    <Section
      title="Key specs"
      note={unchecked > 0 ? `${unchecked} ${readOnly ? "unconfirmed" : "to confirm"}` : undefined}
      aside={
        // The photo-side checker; wide screens only, as phones confirm here.
        unchecked > 0 &&
        !readOnly && (
          <Button variant="outline" size="sm" onClick={() => onChecking?.(true)} className="-my-1 max-sm:hidden">
            <ScanSearch data-icon="inline-start" aria-hidden />
            Check {unchecked === 1 ? "1 key spec" : `${unchecked} key specs`}
          </Button>
        )
      }
    >
      <p className="mb-3 text-[0.8125rem] text-muted-foreground">
        {readOnly
          ? "In the owner's priority order. Dashed values come from the listing; the owner hasn't confirmed them yet."
          : "Tap a value to set it. A dashed value is what the listing says: tap it to confirm."}
      </p>
      <SpecSheet
        listingId={listing.listingId}
        modelId={listing.modelId}
        keySpecs={listing.keySpecs}
        board={board}
        readOnly={readOnly}
      />
    </Section>
  );
  const yourTake = !readOnly && (
    <div className="min-w-0">
      <YourTake listingId={listing.listingId} notes={listing.notes} pros={listing.pros} cons={listing.cons} />
    </div>
  );
  const options = details.options.length > 0 && (
    <Section title="Options">
      <ul className="gap-6 text-sm sm:columns-2">
        {details.options.map((option) => (
          <li key={option} className="break-inside-avoid py-0.5">
            {option}
          </li>
        ))}
      </ul>
    </Section>
  );
  const description = listing.description && (
    <div className="min-w-0">
      <Description original={listing.description} translation={listing.descriptionTranslation} />
    </div>
  );
  const driver = (
    <div className="min-w-0">
      <CarDriver car={listing} board={board} distance={distance} readOnly={readOnly} />
    </div>
  );
  const numbers = (
    <div className="min-w-0">
      <CarNumbers details={details} />
    </div>
  );
  // The owner's take is why a link was sent: beside the price on wide screens, and right after
  // the facts, before the key specs, on phones.
  const takeReadout = readOnly && (
    <div className="min-w-0">
      <TakeReadout notes={listing.notes} pros={listing.pros} cons={listing.cons} />
    </div>
  );
  const fit = board && (
    <div className="min-w-0">
      <FitSection
        car={{ price: listing.price, firstRegistration: details.firstRegistration, mileageKm: details.mileageKm }}
        criteria={model}
        specDefs={board.keySpecs}
        keySpecs={listing.keySpecs}
        modelId={listing.modelId}
        readOnly={readOnly}
      />
    </div>
  );
  // As the listing states them; the key specs are where the user's own values live.
  const listingDetails = (
    <Section title="Listing details" id="listing-details">
      {/* minmax(0, …) and break-words: an unspaced value such as a long colour name must
          wrap, not widen the page past a phone's screen. */}
      <dl className="mb-3.5 grid grid-cols-[7.75rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm break-words sm:grid-cols-[8.75rem_minmax(0,1fr)]">
        {specs.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        <dt className="text-muted-foreground">Seller</dt>
        <dd>
          {[seller.name, seller.location].filter(Boolean).join(", ")}
          <span className="text-muted-foreground"> ({seller.type === "dealer" ? "dealer" : "private seller"})</span>
        </dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <a
          href={listing.url}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: "outline", className: "max-sm:h-11" })}
        >
          Open the listing
          <span className="sr-only"> (opens in a new tab)</span>
          <ArrowUpRight data-icon="inline-end" aria-hidden />
        </a>
        {!readOnly && (
          <Link
            to="/compare"
            search={{ ids: listing.listingId }}
            className={buttonVariants({ variant: "outline", className: "max-sm:h-11" })}
          >
            <Columns3 data-icon="inline-start" aria-hidden />
            Compare with others
          </Link>
        )}
      </div>
    </Section>
  );
  const history = (
    <Section title="Price history" note={listing.history.length === 1 ? "1 capture" : `${listing.history.length} captures`}>
      <PriceLaps history={listing.history} removed={removed} />
      <p className="text-[0.8125rem] text-muted-foreground">
        {readOnly ? (
          <>Last checked {formatDateTime(listing.lastCheckedAt)}.</>
        ) : (
          <>
            Added {formatDateTime(listing.firstSeenAt)}; last checked {formatDateTime(listing.lastCheckedAt)}. A
            re-check that finds no change adds no line.
          </>
        )}
      </p>
      {failed && (
        <p className="mt-1 text-[0.8125rem] text-muted-foreground">
          The last re-check, {formatDateTime(listing.lastFailedCheckAt!)}, could not read the ad
          {listing.failureReason && ` (${listing.failureReason})`}. It will be tried again.
        </p>
      )}
    </Section>
  );
  // Pitlane's own measure, so it has its own section outside the listing's facts.
  const location = listing.geo && (
    <Section title="Location" id="location-heading">
      <p className="text-sm">
        {seller.location}
        {distance ? (
          <>
            {" "}
            · {distance} away
            <span className="text-muted-foreground">
              {" "}
              (straight line from {readOnly ? "the owner's home" : "home"}
              {board?.home && `, ${board.home.place}`})
            </span>
          </>
        ) : (
          !readOnly && (
            <span className="text-muted-foreground">
              {seller.location && ". "}Set your home on the{" "}
              <Link to="/map" className="text-foreground underline underline-offset-4">
                map
              </Link>{" "}
              to see how far this car is.
            </span>
          )
        )}
      </p>
      {mapboxToken && !readOnly && (
        <Link
          to="/map"
          search={{ car: listing.listingId }}
          className="mt-1 inline-block text-sm underline underline-offset-4"
        >
          Show on map
        </Link>
      )}
      {mapboxToken && (
        <Suspense fallback={<div className="mt-3 aspect-[2/1] rounded-lg bg-muted" />}>
          <SellerMap
            token={mapboxToken}
            listingId={readOnly ? undefined : listing.listingId}
            geo={listing.geo}
            home={board?.home ?? null}
            tier={listing.tier}
            live={!removed && listing.tier !== "rejected"}
            location={seller.location}
          />
        </Suspense>
      )}
    </Section>
  );
  const share = !readOnly && (
    <Section title="Share" id="share-heading">
      <ShareCar listingId={listing.listingId} />
    </Section>
  );
  const parts = {
    gallery,
    driver,
    numbers,
    takeReadout,
    offBoard,
    keySpecs,
    fit,
    listingDetails,
    history,
    options,
    description,
    yourTake,
    location,
    share,
  } satisfies Record<CarPart, ReactNode>;
  const place = (part: CarPart) => (parts[part] ? <Slot key={part} node={nodes[part]} /> : null);

  return (
    <main className="max-w-[1600px] px-4 pb-16 sm:px-8">
      {!readOnly && (
        <div className="flex items-center justify-between gap-3">
          <BackLink />
          {steps}
        </div>
      )}
      {wide ? (
        // Two columns: the car's "driver detail" (price, tier, facts) first in the source, so the
        // page's heading and its tier come first; the photos with the key specs under them (they
        // are checked against them), your take, options and description in the left column.
        <div className={cn("mt-2 grid items-start gap-x-11", galleryColumns(theatre && listing.photos.length > 0))}>
          <div className="col-start-2 row-start-1 flex min-w-0 flex-col gap-7">
            {place("driver")}
            {place("numbers")}
            {place("takeReadout")}
            {removed && place("offBoard")}
            {place("fit")}
            {place("listingDetails")}
            {place("history")}
            {place("location")}
            {place("share")}
            {!removed && place("offBoard")}
          </div>
          <div className="col-start-1 row-start-1 flex min-w-0 flex-col gap-8">
            {place("gallery")}
            {place("keySpecs")}
            {place("yourTake")}
            {place("options")}
            {place("description")}
          </div>
        </div>
      ) : (
        // One column in task order: photos, price and tier, the numbers, key specs, how it
        // fits, listing details, price history, options, description, your take, location,
        // then off the board (a removed ad's right after the price: it is all that is left).
        <div className="mt-2 flex flex-col gap-7">
          {place("gallery")}
          {place("driver")}
          {place("numbers")}
          {place("takeReadout")}
          {removed && place("offBoard")}
          {place("keySpecs")}
          {place("fit")}
          {place("listingDetails")}
          {place("history")}
          {place("options")}
          {place("description")}
          {place("yourTake")}
          {place("location")}
          {place("share")}
          {!removed && place("offBoard")}
        </div>
      )}
      {Object.entries(parts).map(([part, content]) => (content ? createPortal(content, nodes[part], part) : null))}
    </main>
  );
}

// Where a car-page part shows at the current width: adopts the part's node, which stays
// mounted (through a portal) while layouts come and go. Moving it drops focus, so a pro or
// con being edited saves and closes, as on any blur; nothing else is lost.
function Slot({ node }: { node: HTMLElement }) {
  const adopt = useCallback(
    (slot: HTMLDivElement | null) => {
      if (slot && node.parentNode !== slot) slot.appendChild(node);
    },
    [node],
  );
  return <div ref={adopt} className="contents" />;
}

// A car-page section: heading (with an optional muted note and an action at its end), a
// hairline, then the content. No section sits in its own card.
function Section({
  title,
  note,
  aside,
  id,
  className,
  children,
}: {
  title: string;
  note?: string;
  aside?: ReactNode;
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={id ?? headingId} className={cn("min-w-0", className)}>
      <div className="flex items-center justify-between gap-3">
        <h2 id={id ?? headingId} className="font-semibold">
          {title}
          {note && <span className="font-normal text-muted-foreground"> · {note}</span>}
        </h2>
        {aside}
      </div>
      <Separator className="my-3" />
      {children}
    </section>
  );
}

// One way off the board: the button, and what it does beside it (under it on phones). The
// text's pt-1.5 sets its first line level with the button's label.
function ExitRow({
  icon,
  label,
  hint,
  error,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  hint: string;
  error?: string;
  onClick: () => void;
}) {
  return (
    <div className="contents">
      <Button variant="outline" className="justify-self-start" onClick={onClick}>
        {icon}
        {label}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive max-sm:-mt-1 max-sm:mb-2 sm:pt-1.5">
          {error}
        </p>
      ) : (
        <p className="text-sm text-pretty text-muted-foreground max-sm:-mt-1 max-sm:mb-2 sm:pt-1.5">{hint}</p>
      )}
    </div>
  );
}

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });

// Shows the English translation the capturing agent saved, with the seller's own words a click away.
function Description({ original, translation }: { original: string; translation?: { from: string; text: string } }) {
  const [showOriginal, setShowOriginal] = useState(false);
  const language = translation && languageNames.of(translation.from);
  const translated = translation && !showOriginal;
  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Seller's description</h2>
        {translation && (
          <Button variant="ghost" size="sm" className="-my-1" onClick={() => setShowOriginal(!showOriginal)}>
            <Languages data-icon="inline-start" aria-hidden />
            {showOriginal ? "Show English" : `Show original (${language})`}
          </Button>
        )}
      </div>
      <Separator className="my-3" />
      {translated && <p className="mb-2 text-xs text-muted-foreground">Translated from {language}</p>}
      <p
        lang={translated ? "en" : translation?.from}
        className="max-w-[70ch] text-sm leading-relaxed whitespace-pre-line"
      >
        {translated ? translation.text : original}
      </p>
    </section>
  );
}

function BackLink() {
  return (
    <Link to="/" search={lastBoardSearch()} className={buttonVariants({ variant: "ghost", className: "-ml-2.5" })}>
      <ArrowLeft data-icon="inline-start" aria-hidden />
      Board
    </Link>
  );
}

// The page's frame while it loads: the back link, the photo and the price column where the
// car's will land, so nothing jumps when it arrives. A screen tall, as the car's page always is.
export function ListingSkeleton({ theatre, backLink = true }: { theatre: boolean; backLink?: boolean }) {
  return (
    <main className="min-h-svh max-w-[1600px] px-4 pb-16 sm:px-8" aria-busy="true">
      {backLink && <BackLink />}
      <div className={cn("mt-2 flex flex-col gap-7 lg:grid lg:items-start lg:gap-x-11", galleryColumns(theatre))}>
        {/* The photo edge to edge on phones, then the thumbnail strip in the page's gutter. */}
        <div className="max-sm:-mx-4">
          <Skeleton className="aspect-[4/3] rounded-none sm:rounded-xl" />
          <Skeleton className="mt-2 h-24 max-sm:mx-4" />
        </div>
        <div className="space-y-3.5">
          {/* The title: two lines on phones, one beside the photos. */}
          <Skeleton className="h-12 w-3/4 sm:h-6.5" />
          <div className="flex gap-4">
            <Skeleton className="h-40 w-21 shrink-0 sm:h-48 sm:w-27" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-8 w-40" />
              <Skeleton className="h-12 w-1/2" />
            </div>
          </div>
          <Skeleton className="h-48" />
        </div>
      </div>
    </main>
  );
}
