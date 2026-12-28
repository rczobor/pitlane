import { v } from "convex/values";
import { zodToConvex } from "convex-helpers/server/zod4";
import { carDetails, listingData } from "../shared/listing";

export const cardDetails = zodToConvex(carDetails.omit({ options: true }));
export const listingDataValidator = zodToConvex(listingData);

export const listingStatus = v.union(v.literal("available"), v.literal("removed"));

export const point = v.object({ lat: v.number(), lng: v.number() });

// Where distances to sellers are measured from: what the user typed, and the place it resolved to.
export const homeLocation = v.object({ query: v.string(), place: v.string(), lat: v.number(), lng: v.number() });

// What the user tracks: car models, and the key specs that decide a car's tier.
// Both are defined per board; ids are stable, array order is display priority.
export const boardModel = v.object({
  id: v.string(),
  name: v.string(),
  // What a car of this model must meet to fit; unset means no limit.
  maxPrice: v.optional(v.number()),
  minYear: v.optional(v.number()),
  maxYear: v.optional(v.number()),
  maxMileageKm: v.optional(v.number()),
});

export const keySpec = v.object({
  id: v.string(),
  name: v.string(),
  // "check" is yes/no; "choice" picks one of `choices`.
  kind: v.union(v.literal("check"), v.literal("choice")),
  choices: v.array(v.string()),
  // Model ids it applies to; empty means every model.
  models: v.array(v.string()),
  // The values the user wants, each for some models (empty: every model). A car's fit
  // counts its confirmed values that match. `avoid` marks a deal-breaker instead.
  preferred: v.optional(
    v.array(v.object({ value: v.string(), models: v.array(v.string()), avoid: v.optional(v.boolean()) })),
  ),
});

export const tiers = v.union(
  v.literal("S"),
  v.literal("A"),
  v.literal("B"),
  v.literal("watching"),
  v.literal("rejected"),
);
