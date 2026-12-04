// The repository is public: the listing site's name stays out of prose, docs and pull
// requests. Only code that has to match its URLs may name it. Run by `pnpm check`, and
// in CI with the pull request's title and body in PR_TITLE and PR_BODY.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { listingSite } from "../shared/sources.ts";

// Files that match the site's URLs or test that matching.
const mayNameSite = (path: string) =>
  path === "shared/sources.ts" || path === "extension/manifest.json" || path.endsWith(".test.ts");

// "a.example" from /(^|\.)a\.example$/, so the names live only in shared/sources.ts.
const hostOf = (pattern: RegExp) => pattern.source.replace(/^\(\^\|\\\.\)/, "").replace(/\$$/, "").replaceAll("\\.", ".");

/** Matches the site's and its image host's names, also written with a space or dash. */
export const siteNames = new RegExp(
  [listingSite.hostPattern, listingSite.photoHostPattern]
    .map((pattern) => hostOf(pattern).split(".").join("[.\\s-]"))
    .join("|"),
  "i",
);

if (import.meta.main) {
  const found: string[] = [];
  const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
  for (const path of tracked) {
    if (mayNameSite(path) || path === "pnpm-lock.yaml" || /\.(png|ico|jpe?g|webp|woff2?)$/.test(path)) continue;
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      continue; // A tracked file deleted in the working tree.
    }
    text.split("\n").forEach((line, i) => siteNames.test(line) && found.push(`${path}:${i + 1}`));
  }
  for (const field of ["PR_TITLE", "PR_BODY"]) {
    if (siteNames.test(process.env[field] ?? "")) found.push(`the pull request's ${field === "PR_TITLE" ? "title" : "description"}`);
  }
  if (found.length > 0) {
    console.error("The listing site is named outside the code that matches its URLs. Say \"the listing site\" instead:");
    for (const where of found) console.error(`  ${where}`);
    process.exit(1);
  }
}
