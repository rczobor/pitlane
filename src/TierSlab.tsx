import { cn } from "@/lib/utils";
import { type Tier, tiers } from "./format";

export const tierName = (tier: Tier) => tiers.find((t) => t.tier === tier)!.label;

// The same colour follows a car from the board to its details, comparison and map.
export const tierColor = {
  S: "tier-s",
  A: "tier-a",
  B: "tier-b",
  watching: "tier-watching",
  rejected: "tier-rejected",
} satisfies Record<Tier, string>;

export function TierSlab({ tier, className }: { tier: Tier; className?: string }) {
  const label = tierName(tier);
  return (
    <span
      className={cn(
        "tier-badge condensed inline-flex shrink-0 items-center justify-center rounded-md px-3 leading-none font-black italic",
        label.length === 1 ? "text-6xl" : "text-3xl",
        tierColor[tier],
        className,
      )}
    >
      {label}
    </span>
  );
}

export function TierHeading({ tier, count }: { tier: Tier; count: number }) {
  const label = tierName(tier);
  return (
    <div
      className={cn(
        "tier-badge tier-striped tier-heading festive-slab relative flex h-11 items-center justify-between rounded-lg px-3 lg:sticky lg:top-16 lg:h-32 lg:flex-col lg:justify-center lg:gap-2 lg:px-1",
        tierColor[tier],
        count === 0 && "lg:relative lg:top-auto lg:h-18 lg:gap-1",
      )}
    >
      <h2
        className={cn(
          "condensed text-3xl leading-none font-black italic",
          label.length > 1 ? "lg:text-2xl" : count === 0 ? "lg:text-4xl" : "lg:text-[5.25rem] lg:leading-[0.85]",
        )}
      >
        {label}
      </h2>
      <p className="text-[0.8125rem] font-bold">{count} {count === 1 ? "car" : "cars"}</p>
    </div>
  );
}
