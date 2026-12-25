import { useParams } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { formatKm } from "./format";
import { Wordmark } from "./Brand";
import { useTheatre } from "./Gallery";
import { CarView, ListingSkeleton } from "./ListingPage";
import { useTitle } from "./useTitle";

// A car someone shared by link: the car's page, read-only, for anyone holding the link.
// It sits outside sign-in, so it has its own plain header in place of the app's.
export function SharedRoute() {
  return <SharedCar token={useParams({ from: "/s/$token" }).token} />;
}

export function SharedCar({ token }: { token: string }) {
  const shared = useQuery(api.shares.car, { token });
  const [theatre] = useTheatre();
  useTitle(shared === null ? "Link closed" : shared?.car.title);
  return (
    <div className="min-h-svh">
      <header className="topbar mb-4 flex-wrap">
        <Wordmark />
        {shared !== null && (
          <p className="text-sm text-white/80">A car shared from someone's watchlist · read-only</p>
        )}
      </header>
      {shared === undefined ? (
        <ListingSkeleton theatre={theatre} backLink={false} />
      ) : shared === null ? (
        <main className="space-y-3 px-4 pt-[12svh] sm:px-8">
          {/* Untracked: tightened, the condensed face's narrow word space all but closes. */}
          <h1 className="condensed text-[2.75rem] leading-none font-extrabold sm:text-[3.625rem]">Link closed</h1>
          <p className="text-sm">This link doesn't work any more. Ask whoever sent it for a new one.</p>
        </main>
      ) : (
        <CarView
          listing={shared.car}
          board={{ models: shared.models, keySpecs: shared.keySpecs }}
          distance={shared.distanceKm === null ? null : shared.distanceKm === 0 ? "under 10\u00a0km" : `about ${formatKm(shared.distanceKm)}`}
        />
      )}
    </div>
  );
}
