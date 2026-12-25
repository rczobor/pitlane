import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import type { BoardSearch } from "./Board";

export function Wordmark() {
  return (
    <span className="wordmark">
      <img src="/favicon.svg" alt="" width="40" height="40" />
      <span className="max-[23rem]:sr-only">Pitlane</span>
    </span>
  );
}

export function GarageSign() {
  return (
    <div className="bay" aria-hidden>
      <div className="garage-sign">
        <span>Vice City</span>
        <b>Garage</b>
      </div>
    </div>
  );
}

export function PageHeading({ title, search }: { title: string; search?: BoardSearch }) {
  return (
    <div className="page-heading -mx-4 -mt-4 mb-6 px-4 py-4 sm:-mx-8 sm:px-8">
      <Link to="/" search={search} className="touch-target inline-flex items-center gap-1 text-sm font-medium hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        Board
      </Link>
      <h1 className="mt-1 text-3xl leading-none font-black italic uppercase sm:text-5xl">{title}</h1>
    </div>
  );
}
