import { Snowflake } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { isFestiveSeason } from "./festiveSeason";

// The snowflake toggles seasonal decorations on this device. They're opt-in
// from 25 November to 6 January. VITE_FESTIVE overrides the season for reviews.

// Flakes rest where they stand under reduced motion, by a custom property.
declare module "react" {
  interface CSSProperties {
    "--rest"?: string;
    "--cap-left"?: string;
    "--cap-width"?: string;
    "--glow"?: string;
  }
}

const storageKey = "pitlane:decorations";

const inSeason = () => {
  const forced = import.meta.env.VITE_FESTIVE;
  return forced === "on" || (forced !== "off" && isFestiveSeason(new Date()));
};

function readOn() {
  try {
    return (localStorage.getItem(storageKey) ?? import.meta.env.VITE_FESTIVE) === "on";
  } catch {
    return false;
  }
}

/** Whether the season is on, and the viewer's switch for it. The page's slabs follow
 *  `data-festive` on the root element. */
export function useFestive() {
  const [season] = useState(inSeason);
  const [on, setOn] = useState(readOn);
  const active = season && on;

  useEffect(() => {
    const root = document.documentElement;
    if (active) root.dataset.festive = "";
    else delete root.dataset.festive;
    return () => {
      delete root.dataset.festive;
    };
  }, [active]);

  const toggle = () => {
    setOn(!on);
    try {
      localStorage.setItem(storageKey, on ? "off" : "on");
    } catch {
      // Private mode: the switch lasts until the page reloads.
    }
  };

  return { season, active, toggle };
}

export function DecorationsToggle({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  return (
    <Button variant="ghost" size="icon" onClick={onToggle} title={active ? "Hide decorations" : "Show decorations"}>
      <Snowflake aria-hidden />
      <span className="sr-only">{active ? "Hide decorations" : "Show decorations"}</span>
    </Button>
  );
}

function useMedia(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const list = matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => matchMedia(query).matches,
  );
}

/** Loops `animate` on each element under the returned ref that matches `selector`, while the
 *  viewer allows motion. `count` is how many there are; the loops restart when it changes. Web Animations rather than CSS ones: React listens for CSS animation
 *  events on its root, and Chrome then wakes the main thread whenever any CSS animation loops,
 *  which for 150 of them was most frames, all day. Web Animations fire no such events, so they
 *  run on the compositor alone, as long as their element is shown: Chrome ticks an animation
 *  on a hidden element on the main thread. */
function useLoops<T extends Element>(
  selector: string,
  animate: (element: Element, index: number) => Animation,
  count: number,
) {
  const ref = useRef<T>(null);
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  useEffect(() => {
    if (reduced || !ref.current) return;
    const animations = [...ref.current.querySelectorAll(selector)].map(animate);
    return () => {
      for (const animation of animations) animation.cancel();
    };
  }, [reduced, selector, animate, count]);
  return ref;
}

// A fixed field of flakes; each falls on its own speed, start and drift. Seeded, so every
// render and every capture lays them out alike.
const flakes = (() => {
  let seed = 11;
  const random = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  return Array.from({ length: 90 }, () => {
    const size = 3 + random() * 4;
    const duration = Math.round((10 + random() * 10) * 10) * 100;
    const left = `${(random() * 100).toFixed(2)}%`;
    const opacity = 0.65 + random() * 0.35;
    // A negative delay starts every flake mid-fall, so the screen never fills from the top.
    const delay = -Math.round(random() * duration);
    const drift = Math.round((random() - 0.5) * 90);
    const style: CSSProperties = {
      left,
      width: `${size.toFixed(1)}px`,
      height: `${size.toFixed(1)}px`,
      opacity,
      "--rest": `${(random() * 100).toFixed(1)}vh`,
    };
    return { style, duration, delay, drift };
  });
})();

const fall = (flake: Element, i: number) => {
  const { duration, delay, drift } = flakes[i];
  return flake.animate(
    [{ transform: "translate3d(0, 0, 0)" }, { transform: `translate3d(${drift}px, calc(100vh + 24px), 0)` }],
    { duration, delay, iterations: Infinity },
  );
};

/** Snow over the whole page, behind its content: it falls on the ground between the cards,
 *  never over a photo or a card (owner's call: more snow than the header band). It never
 *  takes a click, and stands still for people who reduce motion. */
export function Snowfall({ className }: { className?: string }) {
  // Half the flakes on phones: the same density on a narrower screen.
  const shown = useMedia("(width < 40rem)") ? flakes.slice(0, 45) : flakes;
  const ref = useLoops<HTMLDivElement>("i", fall, shown.length);
  return (
    <div ref={ref} aria-hidden className={cn("snowfall", className)}>
      {shown.map(({ style }, i) => (
        <i key={i} style={style} />
      ))}
    </div>
  );
}

const bulbColors = ["var(--festive-red)", "var(--festive-green)", "var(--signal)", "#fff"];
const sag = (t: number) => 2 * (1 - t) * t * 28 + 3;

// Each bulb dims and brightens on a phase of its own.
const twinkle = (bulb: Element, n: number) =>
  bulb.animate([{ opacity: 1, easing: "ease-in-out" }, { opacity: 0.5, easing: "ease-in-out" }, { opacity: 1 }], {
    duration: 2400,
    delay: -Math.round(((n * 0.37) % 2.4) * 1000),
    iterations: Infinity,
  });

/** A string of lights across the top of the header, hung in 240px swags: enough for a 3840px
 *  screen. */
export function Lights() {
  const swags = 16;
  const bulbs = [0.12, 0.31, 0.5, 0.69, 0.88];
  const ref = useLoops<HTMLDivElement>("ellipse", twinkle, swags * bulbs.length);
  return (
    <div ref={ref} aria-hidden className="lights pointer-events-none absolute inset-x-0 top-0 flex overflow-hidden">
      {Array.from({ length: swags }, (_, swag) => (
        <svg key={swag} viewBox="0 0 240 44" className="w-40 shrink-0 sm:w-60">
          <path d="M0 3 Q120 59 240 3" fill="none" stroke="currentColor" strokeWidth="1.5" />
          {bulbs.map((t, i) => {
            const n = swag * bulbs.length + i;
            return (
              <g key={t} transform={`translate(${t * 240} ${sag(t)})`}>
                <rect x="-2.5" y="0" width="5" height="4" rx="1" fill="currentColor" />
                <ellipse
                  cx="0"
                  cy="10"
                  rx="4.5"
                  ry="6.5"
                  fill={bulbColors[n % bulbColors.length]}
                  // White bulbs take the wire's hairline, so they hold on the pale concrete.
                  stroke={n % bulbColors.length === 3 ? "currentColor" : undefined}
                  strokeWidth="0.75"
                  style={{ "--glow": bulbColors[n % bulbColors.length] }}
                />
              </g>
            );
          })}
        </svg>
      ))}
    </div>
  );
}

/** Snow settled on about one card in four, at a spot and width of its own: the same cards and
 *  spots on every visit, since they follow the car's id. Undefined for the rest. */
export function cardSnow(id: string): CSSProperties | undefined {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  if (hash % 4 !== 0) return undefined;
  return { "--cap-left": `${4 + ((hash >>> 2) % 30)}%`, "--cap-width": `${35 + ((hash >>> 7) % 35)}%` };
}

/** A snow bank along the foot of the page. */
export function SnowBank({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 1440 48" preserveAspectRatio="none" className={cn("block h-10 w-full shrink-0 sm:h-12", className)}>
      <path
        d="M0 22 C120 8 220 26 360 16 C500 6 620 24 760 14 C900 4 1020 26 1160 16 C1280 8 1380 18 1440 12 V48 H0 Z"
        fill="var(--snow-cap)"
      />
    </svg>
  );
}
