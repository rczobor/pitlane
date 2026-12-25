import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { Import, ScanSearch, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../convex/_generated/api";
import { toCheck } from "../shared/fit";
import { type CarAction, MoveSheet } from "./BoardActions";
import { laneIds, laneOf, type Lanes, lotNumbers, moveLocally, neighbours, ordinal, placeCar, rankIn, stepCar } from "./boardOrder";
import { GarageSign } from "./Brand";
import { Catalogue } from "./Catalogue";
import { type BoardData, type BoardListing, checkLabel, formatDateTime, tiers } from "./format";
import type { CardProps } from "./ListingCard";
import { PendingCaptures } from "./PendingCaptures";
import { saving } from "./SaveFailure";
import { type CarExit, RemoveCarDialog } from "./RemoveCar";
import { tierName } from "./TierSlab";
import { Tower } from "./Tower";
import type { TierViewProps } from "./useTierDrag";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { Toggle } from "@/components/ui/toggle";
import { useMediaQuery } from "./useMediaQuery";
import { useTitle } from "./useTitle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export type BoardSearch = { model?: string; check?: true; removed?: true | "only" };

// The filter the board was last shown with, so a car's page leads back to the same view.
let lastSearch: BoardSearch = {};
export const lastBoardSearch = () => lastSearch;

// From 640px up the board is a catalogue of photo lots; under it, a stack of photo cards.
const useWide = () => useMediaQuery("(min-width: 640px)");

/**
 * The cars a board view shows: removed ads only when asked for, one model's (or the cars
 * without one), and only those with key specs to check. The car page steps through the same.
 */
export function boardView(board: BoardData, { model, check, removed }: BoardSearch) {
  // One board for every model; picking a model shows that model's own tier list.
  const filter = model === "none" || board.models.some((m) => m.id === model) ? model : undefined;
  const shown = removed === true
    ? board.listings
    : board.listings.filter((l) => l.status === (removed === "only" ? "removed" : "available"));
  const ofModel = filter ? shown.filter((l) => (l.modelId ?? "none") === filter) : shown;
  const visible = check ? ofModel.filter((l) => toCheck(l.keySpecs) > 0) : ofModel;
  return { filter, shown, ofModel, visible };
}

export function Board() {
  const board = useQuery(api.board.get);
  // Shared cars sit above the tiers; drawing the tiers first would push them down when these land.
  const pending = useQuery(api.captures.pending);
  const search = useSearch({ from: "/app/" });
  const { model, check, removed } = search;
  useEffect(() => {
    lastSearch = search;
  }, [search]);
  // A filtered board's tab carries the name its heading shows.
  const modelName = model === "none" ? "Cars without a model" : board?.models.find((m) => m.id === model)?.name;
  useTitle(modelName ? (model === "none" ? modelName : `${modelName} tier list`) : check ? "Cars to check" : undefined);
  const wide = useWide();
  const navigate = useNavigate();
  const move = useMoveListing();
  const [removing, setRemoving] = useState<{ car: BoardListing; kind: CarExit } | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [moving, setMoving] = useState<string | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  // Keyboard and sheet moves are announced, and keep focus on the car they moved.
  const [announcement, setAnnouncement] = useState("");
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    const link = document.querySelector<HTMLElement>(`[data-car="${id}"]`);
    link?.focus({ preventScroll: true });
    link?.scrollIntoView({ block: "nearest" });
  });

  if (!board || pending === undefined) return <BoardSkeleton wide={wide} />;
  const { filter, shown, ofModel, visible } = boardView(board, search);
  const modelsById = new Map(board.models.map((m) => [m.id, m]));
  const filteredModel = filter ? modelsById.get(filter) : undefined;
  // What each card needs besides its listing. The model name is noise when the board
  // already shows a single model; the model's limits feed the card's fit.
  const cardProps = (listing: BoardListing): CardProps => {
    const carModel = modelsById.get(listing.modelId ?? "");
    return {
      modelName: filter ? undefined : carModel?.name,
      criteria: carModel,
      specDefs: board.keySpecs,
      home: board.home,
      // The check view says what is left to check on each car, as its page's Check button does.
      ...(check && { toConfirm: toCheck(listing.keySpecs) }),
    };
  };
  const byId = new Map(board.listings.map((l) => [l.listingId as string, l]));
  const lanes = laneIds(visible);
  const carName = (listing: BoardListing) => modelsById.get(listing.modelId ?? "")?.name ?? listing.title;
  // The car a moved car now follows, which the server places it after; null at the top.
  const followed = (after: string | null) => (after === null ? null : byId.get(after)?.listingId);

  // Saves the car's place in `next` and says where it went.
  function place(next: Lanes, id: string) {
    const car = byId.get(id);
    const placed = rankIn(next, id, (other) => byId.get(other)?.rank);
    if (!car || !placed) return;
    void saving(move({ listingId: car.listingId, tier: placed.tier, rank: placed.rank, after: followed(placed.after) }), "the move");
    setAnnouncement(`${carName(car)} moved to ${tierName(placed.tier)}, ${ordinal(placed.index + 1)}`);
  }

  const view: TierViewProps = {
    lanes,
    byId,
    cardProps,
    lots: lotNumbers(lanes),
    canMarkRemoved: board.canMarkRemoved,
    onAction: (listing: BoardListing, action: CarAction) => {
      if (action === "move") {
        setMoving(listing.listingId);
        // Each live region starts empty, so neither repeats an older move when the sheet
        // opens or closes.
        setAnnouncement("");
        setMoveOpen(true);
      } else if (action === "compare") {
        void navigate({ to: "/compare", search: { ids: listing.listingId } });
      } else {
        setRemoving({ car: listing, kind: action });
        setRemoveOpen(true);
      }
    },
    onMove: (id, tier, rank, after) => {
      const car = byId.get(id);
      if (car) void saving(move({ listingId: car.listingId, tier, rank, after: followed(after) }), "the move");
    },
    onStep: (id, step) => {
      const next = stepCar(lanes, id, step);
      if (!next) return;
      refocus.current = id;
      place(next, id);
    },
  };

  // Once a car is off the board, focus goes to the car after it in the board's order (or the one
  // before), not to the page top where its vanished ⋯ button would drop it. A cancel goes back
  // to that button as usual.
  const afterRemoval = () => {
    const car = removing?.car;
    if (!car || document.querySelector(`[data-car="${car.listingId}"]`)) return true;
    const { next, previous } = neighbours(visible, car);
    const card = (id: string | undefined) => (id ? document.querySelector<HTMLElement>(`[data-car="${id}"]`) : null);
    return card(next) ?? card(previous) ?? document.getElementById("main") ?? true;
  };

  const movingCar = moving ? byId.get(moving) : undefined;
  const movingTier = moving ? laneOf(lanes, moving) : undefined;
  const empty = board.listings.length === 0;
  const lastCheck = Math.max(...visible.map((l) => l.lastCheckedAt ?? 0));

  return (
    <main className="px-4 pb-16 sm:px-8">
      <GarageSign />
      {/* The whole board shows no heading (the filters and tiers say what it is); screen
          readers still get one to land on. Filtered and empty boards show their own. */}
      {!filter && !check && !empty && <h1 className="sr-only">Your board</h1>}
      {!empty && (board.models.length > 0 || board.keySpecs.length > 0 || removed || hasRemoved(board.listings)) && (
        <BoardFilters board={board} search={{ ...search, model: filter }} shown={shown} ofModel={ofModel} />
      )}
      {(filter || check) && (
        <div className="mb-4">
          {/* A filtered board names itself. */}
          <h1 className="condensed text-[1.75rem] leading-none font-extrabold italic sm:text-[2.125rem]">
            {!filter ? "Cars to check" : filter === "none" ? "Cars without a model" : `${filteredModel?.name} tier list`}
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
            <span>
              {visible.length === 1 ? "1 car" : `${visible.length} cars`}
              {check && filter && " to check"}
              {/* Phone cards flag mileage against the model's targets; wide screens leave them out (owner's call). */}
              {!wide &&
                filteredModel &&
                criteriaLabels(filteredModel).map((label) => <span key={label}> · {label}</span>)}
            </span>
            {/* On phones the filter strip may have scrolled "All models" out of view. */}
            <Link to="/" search={removed ? { removed } : {}} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              <X data-icon="inline-start" aria-hidden />
              Clear filter
            </Link>
          </p>
        </div>
      )}
      {empty && (
        <div className="my-6 max-w-prose space-y-3">
          <h1 className="condensed text-4xl leading-none font-extrabold italic">Your board is empty</h1>
          <p className="text-muted-foreground">
            Set the{" "}
            <Link to="/settings" className="text-foreground underline underline-offset-4">
              models and key specs
            </Link>{" "}
            you are hunting, so cars show what decides their tier. New cars land in Watching.
          </p>
          <Link to="/add" className={buttonVariants({ variant: "outline" })}>
            <Import data-icon="inline-start" aria-hidden />
            Add cars
          </Link>
        </div>
      )}
      {/* Shared cars have no model or specs yet, so filtered views leave them out. */}
      {!filter && !check && removed !== "only" && <PendingCaptures pending={pending} />}
      {!filter && !check && !empty && !wide && (
        <p className="mb-3 text-[0.8125rem] text-muted-foreground">
          <b className="font-semibold text-foreground">{visible.length}</b> {visible.length === 1 ? "car" : "cars"} ranked
          {lastCheck > 0 && <> · Last re-check {formatDateTime(lastCheck)}</>}
        </p>
      )}
      {wide ? <Catalogue {...view} /> : <Tower view={view} specDefs={board.keySpecs} />}
      {/* While the move sheet is open its own live region reads the moves. */}
      <p aria-live="polite" className="sr-only">
        {moveOpen ? "" : announcement}
      </p>
      <MoveSheet
        car={movingCar}
        model={movingCar && carName(movingCar)}
        tier={movingTier}
        index={moving && movingTier ? lanes[movingTier].indexOf(moving) : 0}
        count={movingTier ? lanes[movingTier].length : 0}
        open={moveOpen && movingCar !== undefined}
        onOpenChange={(open) => {
          setMoveOpen(open);
          if (!open) setAnnouncement("");
        }}
        wide={wide}
        announcement={moveOpen ? announcement : ""}
        onTier={(tier) => moving && place(placeCar(lanes, moving, tier, lanes[tier].length), moving)}
        onStep={(delta) => {
          const next = moving && stepCar(lanes, moving, { by: "place", delta });
          if (moving && next) place(next, moving);
        }}
      />
      {/* Keyed by car, so one car's pending or failed removal never carries over to the next. */}
      <RemoveCarDialog
        key={removing?.car.listingId}
        kind={removing?.kind}
        car={removing?.car ?? null}
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        finalFocus={afterRemoval}
      />
    </main>
  );
}

// The model's limits, in the words the car page uses ("Budget up to €165,000").
function criteriaLabels(model: BoardData["models"][number]) {
  const labels: string[] = [];
  if (model.maxPrice !== undefined) labels.push(checkLabel({ kind: "price", limit: model.maxPrice, status: "unknown" }));
  if (model.minYear !== undefined || model.maxYear !== undefined) {
    labels.push(checkLabel({ kind: "year", min: model.minYear, max: model.maxYear, status: "unknown" }));
  }
  if (model.maxMileageKm !== undefined) labels.push(checkLabel({ kind: "mileage", limit: model.maxMileageKm, status: "unknown" }));
  return labels;
}

function BoardFilters({
  board,
  search,
  shown,
  ofModel,
}: {
  board: BoardData;
  /** With an unknown model already dropped. */
  search: BoardSearch;
  /** The cars the board shows, removed ads included only when asked for. */
  shown: BoardListing[];
  /** The shown cars of the selected model, for the to-check count. */
  ofModel: BoardListing[];
}) {
  const { model: selected, check, removed } = search;
  const navigate = useNavigate({ from: "/" });
  // Each control changes its own part of the view and keeps the rest.
  const go = (next: BoardSearch) =>
    void navigate({
      search: {
        ...(next.model && { model: next.model }),
        ...(next.check && { check: true }),
        ...(next.removed && { removed: next.removed }),
      },
    });
  const nav = useRef<HTMLElement>(null);
  // On phones the strip scrolls; keep the selected model in view.
  useEffect(() => {
    nav.current?.querySelector("[data-pressed]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [selected]);
  const count = (id: string) => shown.filter((l) => (l.modelId ?? "none") === id).length;
  const options = [
    { id: "all", label: "All models", count: shown.length },
    ...board.models.map((m) => ({ id: m.id, label: m.name, count: count(m.id) })),
    ...(selected === "none" || count("none") > 0 ? [{ id: "none", label: "No model", count: count("none") }] : []),
  ];
  const unchecked = ofModel.filter((l) => toCheck(l.keySpecs) > 0).length;
  const gone = board.listings.filter(
    (l) => l.status === "removed" && (!selected || (l.modelId ?? "none") === selected),
  ).length;
  // shrink-0: the strip scrolls on phones, and the Toggle's min-w-7 would otherwise let it squeeze a chip.
  const chip = "h-9 shrink-0 gap-1.5 max-[23rem]:gap-1 max-[23rem]:px-2 text-sm font-semibold [font-stretch:85%]";
  return (
    <nav
      ref={nav}
      aria-label="Filter the board"
      className="mb-3 flex flex-wrap items-center gap-2 sm:gap-3"
    >
      {board.models.length > 0 && (
        <ToggleGroup
          aria-label="Model"
          className="relative max-w-full overflow-x-auto [scrollbar-width:thin] lg:mr-auto"
          variant="outline"
          size="sm"
          value={[selected ?? "all"]}
          onValueChange={(value) => {
            const next = value[0];
            // Clicking the selected model again is a no-op rather than an empty selection.
            if (next) go({ ...search, model: next === "all" ? undefined : next });
          }}
        >
          {options.map((option) => (
            <ToggleGroupItem key={option.id} value={option.id} className={chip}>
              {option.label}
              <span className="tabular-nums opacity-75">{option.count}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      {board.keySpecs.length > 0 && (
        <>
          {/* Cars whose key specs still need a look at the photos; combines with the model. */}
          <Toggle
            variant="outline"
            size="sm"
            pressed={check === true}
            onPressedChange={(pressed) => go({ ...search, check: pressed || undefined })}
            className={chip}
          >
            <ScanSearch aria-hidden />
            To check
            <span className="tabular-nums opacity-75">{unchecked}</span>
          </Toggle>
        </>
      )}
      {(removed || hasRemoved(board.listings)) && (
        <ToggleGroup
          aria-label="Ad status"
          variant="outline"
          size="sm"
          spacing={0}
          value={[removed === "only" ? "removed" : removed ? "all" : "active"]}
          onValueChange={([status]) => {
            if (status) go({ ...search, removed: status === "removed" ? "only" : status === "all" ? true : undefined });
          }}
        >
          <ToggleGroupItem value="active" className={chip}>Active</ToggleGroupItem>
          <ToggleGroupItem value="all" className={chip}>All</ToggleGroupItem>
          <ToggleGroupItem value="removed" className={chip}>
            Removed
            <span className="tabular-nums opacity-75">{gone}</span>
          </ToggleGroupItem>
        </ToggleGroup>
      )}
    </nav>
  );
}

// Stands in for the board in its own frame: the filter strip, then each tier's pit board and
// a car under it, with the catalogue's and the tower's spacing, so the board lands in place.
function BoardSkeleton({ wide }: { wide: boolean }) {
  return (
    <main className="px-4 pb-16 sm:px-8" aria-busy="true">
      <GarageSign />
      {/* Leave room for the filters above the tier list. */}
      <Skeleton className="mb-3 h-9 max-w-2xl" />
      {wide
        ? tiers.map(({ tier }, i) => (
            <div
              key={tier}
              className={cn(
                "-mx-4 px-4 py-5 sm:-mx-8 sm:px-8 lg:grid lg:grid-cols-[6rem_minmax(0,1fr)] lg:items-start lg:gap-5",
                i > 0 && "border-t",
              )}
            >
              <Skeleton className="mb-3 h-11 rounded-lg lg:mb-0 lg:h-32" />
              <Skeleton className="aspect-video rounded-md lg:aspect-auto lg:h-72" />
            </div>
          ))
        : (
            <>
              {/* The phone board's "N cars ranked" line. */}
              <Skeleton className="mb-3 h-5 w-52" />
              {tiers.map(({ tier }, i) => (
                <div key={tier} className={i === 0 ? "mt-2.5" : "mt-4"}>
                  <Skeleton className="h-11 rounded-md" />
                  <Skeleton className="mt-2 aspect-[3/2] rounded-md" />
                </div>
              ))}
            </>
          )}
    </main>
  );
}

const hasRemoved = (listings: BoardListing[]) => listings.some((l) => l.status === "removed");

// Moves the car locally at once (board and car page); Convex replaces this with the server's answer.
export function useMoveListing() {
  return useMutation(api.board.move).withOptimisticUpdate(moveLocally);
}
