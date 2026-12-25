import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ArrowUpRight, ChevronDown, Inbox } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "../convex/_generated/api";
import { formatDateTime } from "./format";
import { saving } from "./SaveFailure";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";

// Restore the list's height on the first render, before the router restores board scroll.
let expanded = false;

// Listings shared from the phone that nobody has captured yet. The app knows only their
// links until an agent or the extension saves them, which takes them off this list. How
// to capture them is on the share landing; the board stays a compact list.
export function PendingCaptures({ pending }: { pending: FunctionReturnType<typeof api.captures.pending> }) {
  const dismiss = useMutation(api.captures.dismiss);
  // Kept while the dialog animates closed, so its text does not switch.
  const [removing, setRemoving] = useState<Pending | null>(null);
  const [open, setOpen] = useState(false);
  // The removed row's place in the list, so focus can land on the Remove that takes it.
  const place = useRef(0);
  const [busy, setBusy] = useState(false);
  const name = (request: Pending) => request.title || `Listing ${request.externalId}`;
  const confirm = async () => {
    if (!removing) return;
    setBusy(true);
    await saving(dismiss({ requestId: removing.requestId }), "the removal");
    setBusy(false);
    setOpen(false);
  };
  // Once the row is gone, focus goes to the Remove now in its place (the last one when it was
  // last), or the page, not the page top. A cancel goes back to the Remove that opened it.
  const afterRemoval = () => {
    if (!removing || document.querySelector(`[data-request="${removing.requestId}"]`)) return true;
    const removes = document.querySelectorAll<HTMLElement>("[data-request]");
    return removes[Math.min(place.current, removes.length - 1)] ?? document.getElementById("main") ?? true;
  };
  return (
    <>
      {!!pending?.length && (
        <details
          open={expanded}
          onToggle={(event) => { expanded = event.currentTarget.open; }}
          className="group mb-2 rounded-lg border bg-card px-3"
        >
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm font-medium">
            <Inbox className="size-4 text-primary" aria-hidden />
            {pending.length === 1 ? "1 shared car" : `${pending.length} shared cars`} waiting for capture
            <ChevronDown className="ml-auto size-4 group-open:rotate-180" aria-hidden />
          </summary>
          <Separator className="mt-2" />
          <ul className="divide-y">
            {pending.map((request, index) => (
              <li key={request.requestId} className="flex items-center justify-between gap-3 py-1.5">
                <SharedListing {...request} />
                <Button
                  variant="outline"
                  size="sm"
                  data-request={request.requestId}
                  onClick={() => {
                    setRemoving(request);
                    place.current = index;
                    setOpen(true);
                  }}
                >
                  Remove<span className="sr-only"> {name(request)}</span>
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <AlertDialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <AlertDialogContent finalFocus={afterRemoval}>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this shared car?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing && name(removing)} comes off your board before it is captured. Share it again to bring it back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={() => void confirm()}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

type Pending = NonNullable<FunctionReturnType<typeof api.captures.pending>>[number];

// A shared listing as far as the app knows it: the share sheet's title and the link.
export function SharedListing({
  url,
  externalId,
  title,
  sharedAt,
}: {
  url: string;
  externalId: string;
  title?: string | null;
  sharedAt?: number;
}) {
  return (
    <div className="min-w-0">
      <p className="font-medium">{title || `Listing ${externalId}`}</p>
      <p className="text-sm text-muted-foreground">
        <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">
          Open listing
          <span className="sr-only"> (opens in a new tab)</span>
          <ArrowUpRight className="ml-0.5 inline size-3.5 align-[-0.125em]" aria-hidden />
        </a>
        {sharedAt !== undefined && <> · shared {formatDateTime(sharedAt)}</>}
      </p>
    </div>
  );
}
