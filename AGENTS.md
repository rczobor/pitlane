# Pitlane

A personal watchlist for cars found on listing sites: a ranked tier board, match
scores against the user's criteria, and change tracking. [README.md](README.md) holds
the product decisions; read it before changing behaviour.

`pnpm check` runs everything CI runs: types, lint, tests, build and the repository
rules. Run it before handing work off.

## Rules no check can catch

- **The repository is public.** Fixtures use made-up listing ids, photo URLs and
  dealer names; never commit real ones. `pnpm check` keeps the listing site's name
  out of prose, but cannot tell real data from made-up.
- **Only touch your own Convex dev deployment.** Never run Convex commands with
  `--prod`, or against a deployment someone else uses, unless asked.
- **Design reviews** run on a separate local deployment seeded with synthetic cars:
  `pnpm dev:design [port]`.

## Previews

Deploy a preview only when the user asks: each one creates a Convex preview
deployment, and the Convex plan caps how many are created per day. Push the branch,
then call the Vercel connector's `create_deployment` with `slug: "nethzyrs-projects"`
and `requestBody: { name: "pitlane", project: "pitlane", gitSource: { type: "github",
org: "rczobor", repo: "pitlane", ref: "<branch>" } }`, without `target`. Wait until it
is ready and give the user its URL. Do not redeploy after later pushes unless asked.
