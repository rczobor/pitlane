import { Link, Navigate, useSearch } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { Import, Send } from "lucide-react";
import { useState } from "react";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { findListingUrl } from "./sharedText";
import { CopyField } from "./AddCars";
import { SharedListing } from "./PendingCaptures";
import { useTitle } from "./useTitle";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";

const capturePrompt = "Capture my shared listings in Pitlane.";

type Shared = { title?: string; text?: string; url?: string };
type State =
  | { kind: "confirm" }
  | { kind: "saving" }
  | { kind: "queued" }
  | { kind: "open"; listingId: Id<"listings"> }
  | { kind: "failed" };

// The share sheet's three fields arrive as the address's search.
export function ShareRoute() {
  return <Share {...useSearch({ from: "/app/share" })} />;
}

// Where the installed app's share target lands (see the manifest in vite.config.ts). A car
// already on the board opens; a new one is saved to wait on the board until it is captured,
// since the app never opens listing pages itself.
export function Share({ title, text, url }: Shared) {
  const listing = findListingUrl(url, text, title);
  // Browsers send the page title; some apps send the link there instead.
  const label = title?.replace(/https?:\/\/\S+/g, "").trim() || undefined;
  const share = useMutation(api.captures.share);
  const listingUrl = listing?.canonicalUrl;
  // Any site can link here, so opening the page saves nothing: a new car waits for a tap. Null
  // until a first sign-in has set the board up, which happens after this page renders.
  const found = useQuery(api.captures.find, listingUrl ? { url: listingUrl } : "skip");
  const [state, setState] = useState<State>({ kind: "confirm" });

  const save = () => {
    if (!listingUrl) return;
    setState({ kind: "saving" });
    share({ url: listingUrl, title: label }).then(
      ({ listingId }) => setState(listingId ? { kind: "open", listingId } : { kind: "queued" }),
      () => setState({ kind: "failed" }),
    );
  };

  const checking = !!listing && !found;
  const heading = !listing
    ? "Not a listing link"
    : checking
      ? "Checking…"
      : state.kind === "queued"
        ? "Saved for capture"
        : state.kind === "failed"
          ? "Not saved"
          : state.kind === "saving"
            ? "Saving…"
            : "Not on your board yet";
  useTitle(heading);

  const opens = found?.listingId ?? (state.kind === "open" ? state.listingId : null);
  if (opens) return <Navigate to="/listings/$listingId" params={{ listingId: opens }} replace />;
  return (
    <main className="px-4 pt-4 pb-16 sm:px-8">
      <div className="max-w-prose space-y-4">
        <h1 className="condensed text-4xl leading-none font-extrabold">{heading}</h1>
        {!listing ? (
          <>
            <p>Nothing was saved. Share a car's page from the listing site's app or your browser.</p>
            {(url || text) && (
              <figure className="space-y-1">
                <figcaption className="text-sm text-muted-foreground">You shared</figcaption>
                <blockquote className="border-l-2 border-muted-foreground pl-3 break-all">{url || text}</blockquote>
              </figure>
            )}
          </>
        ) : (
          <>
            {state.kind === "failed" && (
              <Alert variant="destructive">
                <AlertDescription>The listing couldn't be saved for capture. Try again.</AlertDescription>
              </Alert>
            )}
            <SharedListing url={listing.canonicalUrl} externalId={listing.externalId} title={label} />
            {!checking && (state.kind === "confirm" || state.kind === "saving" || state.kind === "failed") && (
              <>
                <p>It waits at the top of your board until it is captured, then joins Watching.</p>
                <div>
                  <Button size="lg" onClick={save} disabled={state.kind === "saving"}>
                    Save for capture
                  </Button>
                </div>
              </>
            )}
            {state.kind === "queued" && (
              <>
                <p>It waits at the top of your board. Once captured, it joins Watching.</p>
                <p>Ask Claude or ChatGPT to capture it:</p>
                {/* Phones hand the prompt to the assistant's app through the share sheet. */}
                {"share" in navigator && (
                  <Button size="lg" onClick={() => void navigator.share({ text: capturePrompt }).catch(() => {})}>
                    <Send data-icon="inline-start" aria-hidden />
                    Send to your assistant
                  </Button>
                )}
                <CopyField value={capturePrompt} />
                <p>
                  Or open it on a computer and capture it with the extension. Not set up yet?{" "}
                  <Link to="/add" className="whitespace-nowrap underline underline-offset-4">
                    <Import className="mr-1 inline size-4 align-[-0.125em]" aria-hidden />
                    Add cars
                  </Link>
                </p>
              </>
            )}
          </>
        )}
        {(!listing || (!checking && state.kind !== "saving")) && (
          <Link to="/" className={buttonVariants({ variant: listing ? "outline" : "default", size: "lg" })}>
            Open board
          </Link>
        )}
      </div>
    </main>
  );
}
