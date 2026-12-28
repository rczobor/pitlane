import type { Infer } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { ListingData } from "../shared/listing";
import type { keySpec } from "./validators";
import { takesValue } from "../shared/fit";

type KeySpec = Infer<typeof keySpec>;

export type ResolvedSpec = {
  id: string;
  name: string;
  kind: KeySpec["kind"];
  value: string | null;
  // "you": set by the user. "listing": the listing text mentions it, unconfirmed.
  source: "you" | "listing" | null;
};

export function applicableSpecs(specs: KeySpec[], modelId: string | undefined) {
  return specs.filter((spec) => spec.models.length === 0 || (modelId !== undefined && spec.models.includes(modelId)));
}

// The user's value wins while the spec still takes it. Otherwise a spec counts as present when the listing names it
// (a check by its own name, a choice by the choice's name). Absence in the text is
// never read as "no": listings often leave options out. A choice name shared by two
// specs (exterior colour and interior accent both offer "Guards Red") cannot tell
// them apart in the text, so it is never filled in from the listing.
export function suggestionsFor(specs: KeySpec[], data: ListingData) {
  const text = listingText(data);
  const owners = new Map<string, number>();
  for (const choice of specs.flatMap((s) => s.choices.map((c) => c.toLowerCase()))) {
    owners.set(choice, (owners.get(choice) ?? 0) + 1);
  }
  const unambiguous = (choice: string) => owners.get(choice.toLowerCase()) === 1;
  const suggestions: Record<string, string> = {};
  for (const spec of specs) {
    const found =
      spec.kind === "check"
        ? mentions(text, spec.name)
          ? "yes"
          : null
        : (spec.choices.find((c) => unambiguous(c) && mentions(text, c)) ?? null);
    if (found) suggestions[spec.id] = found;
  }
  return suggestions;
}

export function resolveSpecs(board: Doc<"boards">, item: Doc<"boardItems">, suggestions: Record<string, string>): ResolvedSpec[] {
  return applicableSpecs(board.keySpecs ?? [], item.modelId).map((spec) => {
    const base = { id: spec.id, name: spec.name, kind: spec.kind };
    const own = item.specValues?.[spec.id];
    if (own !== undefined && takesValue(spec, own)) return { ...base, value: own, source: "you" as const };
    const found = Object.hasOwn(suggestions, spec.id) ? suggestions[spec.id] : null;
    return { ...base, value: found, source: found ? ("listing" as const) : null };
  });
}

function listingText(data: ListingData) {
  const { title, description, details } = data;
  return [title, description ?? "", details.color ?? "", details.gearbox, ...details.options].join("\n").toLowerCase();
}

// Whole-term match, so "RS" does not hit "first" and "PDLS" does not hit "PDLS+".
function mentions(text: string, term: string) {
  const needle = term.trim().toLowerCase();
  if (!needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}+])${escaped}($|[^\\p{L}\\p{N}+])`, "u").test(text);
}
