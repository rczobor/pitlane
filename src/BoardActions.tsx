import { ArrowDownUp, ChevronDown, ChevronUp, Columns3, Ellipsis, Flag, ImageOff, Trash2 } from "lucide-react";
import type { SyntheticEvent } from "react";
import { ordinal } from "./boardOrder";
import { type BoardListing, formatPrice, type Tier, tiers } from "./format";
import { resizedPhoto } from "./resizedPhoto";
import { tierName } from "./TierSlab";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

export type CarAction = "move" | "compare" | "markRemoved" | "remove";

// A car's actions, beside its link (a link cannot hold a button). Presses stop here so they
// never start a drag; React events from the menu's portal bubble through here too.
export function CardMenu({
  listing,
  canMarkRemoved,
  onAction,
  shown = false,
  className,
}: {
  listing: BoardListing;
  canMarkRemoved: boolean;
  onAction: (action: CarAction) => void;
  /** Always in view, in a column of its own; otherwise it floats over a card until hovered. */
  shown?: boolean;
  className?: string;
}) {
  const stop = (event: SyntheticEvent) => event.stopPropagation();
  return (
    // Only keeps a press on the menu from starting a drag.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className={className} onMouseDown={stop} onTouchStart={stop} onKeyDown={stop}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant={shown ? "ghost" : "secondary"}
              size="icon-sm"
              aria-label={`Actions for ${listing.title}`}
              // Over a card: shown on hover or focus where there is a mouse; always on touch screens.
              // 28px on screen, a 44px tap on touch screens, where it is the way to move a car
              // without a long press. Not with a mouse: the box would reach into the card's
              // corner while the button is still hidden.
              className={cn(
                "any-pointer-coarse:touch-target",
                !shown &&
                  "shadow-sm opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 any-pointer-coarse:opacity-100",
              )}
            />
          }
        >
          <Ellipsis aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          <DropdownMenuItem onClick={() => onAction("move")}>
            <ArrowDownUp aria-hidden />
            Move to…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onAction("compare")}>
            <Columns3 aria-hidden />
            Compare with others
          </DropdownMenuItem>
          {canMarkRemoved && listing.status !== "removed" && (
            <DropdownMenuItem onClick={() => onAction("markRemoved")}>
              <Flag aria-hidden />
              Mark ad as removed…
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => onAction("remove")}>
            <Trash2 aria-hidden />
            Delete from board…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

const stepButton = "h-11 data-disabled:pointer-events-none data-disabled:opacity-50";

// The touch and keyboard way to move a car: pick its tier, then its place in that tier. The
// sheet stays open, so a car can go to A and then up two places. Only the person moves cars.
export function MoveSheet({
  car,
  model,
  tier,
  index,
  count,
  open,
  onOpenChange,
  onTier,
  onStep,
  wide,
  announcement,
}: {
  car: BoardListing | undefined;
  model?: string;
  /** Where the car is now, in the board's current order. */
  tier: Tier | undefined;
  index: number;
  count: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTier: (tier: Tier) => void;
  onStep: (delta: -1 | 1) => void;
  /** The catalogue (tiers by ↑/↓, places by ←/→) rather than the phone stack. */
  wide: boolean;
  /** The last move, read out from inside the sheet: a modal hides live regions behind it. */
  announcement: string;
}) {
  const name = model ?? car?.title ?? "car";
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-xl">
        {car && tier && (
          <div className="mx-auto w-full max-w-lg px-4 pb-6">
            <SheetHeader className="flex-row items-center gap-3 px-0 pb-3">
              <span className="flex aspect-video w-16 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-muted text-muted-foreground">
                {car.coverUrl ? (
                  <img {...resizedPhoto(car.coverUrl, 640, 1280)} alt="" className={cn("size-full object-cover", car.status === "removed" && "grayscale")} />
                ) : (
                  <ImageOff className="size-4" aria-hidden />
                )}
              </span>
              <div className="min-w-0">
                <SheetTitle className="condensed text-xl leading-none font-bold">
                  Move {name}
                </SheetTitle>
                <SheetDescription className="mt-1 text-foreground tabular-nums">
                  {formatPrice(car.price)} · {tierName(tier)}, {ordinal(index + 1)}
                </SheetDescription>
              </div>
            </SheetHeader>
            <h3 className="border-b pb-2 font-semibold">Move to tier</h3>
            <div className="flex flex-wrap gap-2 pt-3 pb-5">
              {tiers.map(({ tier: option, label }) => (
                <Button
                  key={option}
                  variant="outline"
                  aria-pressed={option === tier}
                  onClick={() => option !== tier && onTier(option)}
                  className={cn(
                    "condensed h-11 min-w-11 px-3 font-extrabold",
                    label.length === 1 ? "text-2xl" : "text-lg",
                    // The current tier is marked in ink, never in a slab's colour.
                    option === tier && "border-foreground bg-foreground text-background hover:bg-foreground hover:text-background",
                  )}
                >
                  {label}
                </Button>
              ))}
            </div>
            <h3 className="border-b pb-2 font-semibold">Position in {tierName(tier)}</h3>
            <div className="flex items-center gap-2 pt-3">
              {/* Focusable at the ends of the tier, so focus stays in the sheet. */}
              <Button variant="outline" className={stepButton} disabled={index === 0} focusableWhenDisabled onClick={() => onStep(-1)}>
                <ChevronUp data-icon="inline-start" aria-hidden />
                Up
              </Button>
              <Button variant="outline" className={stepButton} disabled={index >= count - 1} focusableWhenDisabled onClick={() => onStep(1)}>
                <ChevronDown data-icon="inline-start" aria-hidden />
                Down
              </Button>
              <p className="ml-2 text-sm text-muted-foreground tabular-nums">
                <b className="condensed text-lg text-foreground">{index + 1}</b> of {count}
              </p>
            </div>
            <p className="mt-4 text-sm text-muted-foreground">
              Or drag the car: press and hold it, then move it.
            </p>
            {/* Only where there is a keyboard to press them. */}
            <p className="mt-1 hidden text-sm text-muted-foreground [@media(hover:hover)]:block">
              With a car focused on the board, {wide ? "Alt+Shift+↑/↓ moves it a tier and Alt+Shift+←/→ a place." : "Alt+Shift+↑/↓ moves it a place."}
            </p>
            <p aria-live="polite" className="sr-only">
              {announcement}
            </p>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
