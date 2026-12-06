import { useMutation, useQuery } from "convex/react";
import { Link2, Link2Off, Send } from "lucide-react";
import { useRef, useState } from "react";
import type { Id } from "../convex/_generated/dataModel";
import { api } from "../convex/_generated/api";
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
import { CopyField } from "./AddCars";

// A read-only link to this car for someone without an account. It shows the whole page,
// notes included, but not where home is; stopping it turns the link off for good.
export function ShareCar({ listingId }: { listingId: Id<"listings"> }) {
  const token = useQuery(api.shares.forListing, { listingId });
  const create = useMutation(api.shares.create);
  const stop = useMutation(api.shares.stop);
  const [failed, setFailed] = useState<string | null>(null);
  const run = (action: Promise<unknown>, what: string) => {
    setFailed(null);
    return action.catch(() => setFailed(`${what} failed. Try again.`));
  };
  // Stopping can't be undone (a new link has a new address), so it asks first.
  const [confirming, setConfirming] = useState(false);
  const [stopping, setStopping] = useState(false);
  // Where focus goes once stopped: Stop sharing is gone, Make a link is in its place.
  const makeLink = useRef<HTMLButtonElement>(null);
  const confirmStop = async () => {
    setStopping(true);
    await run(stop({ listingId }), "Stopping");
    setStopping(false);
    setConfirming(false);
  };

  // Kept a line tall while the link loads, so the section does not grow when it lands.
  if (token === undefined) return <div className="h-9" />;
  const url = token && `${location.origin}/s/${token}`;
  return (
    <div className="space-y-3">
      <p className="text-sm text-pretty text-muted-foreground">
        {url
          ? "Anyone with this link sees this page without signing in: your notes, pros and cons, and this model's criteria, budget included, and the distance from your home. They can't change anything or see where home is."
          : "A read-only link to this page for someone without an account: your notes, pros and cons, and this model's criteria, budget included, and the distance from your home, but not where home is."}
      </p>
      {url ? (
        <>
          <CopyField value={url} />
          {/* Phones hand the link to a messaging app through the share sheet. */}
          {"share" in navigator && (
            <div>
              <Button variant="outline" className="max-sm:h-11" onClick={() => void navigator.share({ url }).catch(() => {})}>
                <Send data-icon="inline-start" aria-hidden />
                Send link
              </Button>
            </div>
          )}
          {/* Laid out like the Off the board rows below: the button, and what it does beside it. */}
          <div className="grid gap-x-4 gap-y-1 sm:grid-cols-[11rem_1fr] sm:items-start">
            <Button variant="outline" className="justify-self-start" onClick={() => setConfirming(true)}>
              <Link2Off data-icon="inline-start" aria-hidden />
              Stop sharing
            </Button>
            <p className="text-sm text-pretty text-muted-foreground sm:pt-1.5">
              The link stops working for everyone who has it.
            </p>
          </div>
        </>
      ) : (
        <Button ref={makeLink} variant="outline" onClick={() => void run(create({ listingId }), "Making the link")}>
          <Link2 data-icon="inline-start" aria-hidden />
          Make a link
        </Button>
      )}
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {failed}
        </p>
      )}
      <AlertDialog open={confirming} onOpenChange={(open) => !stopping && setConfirming(open)}>
        <AlertDialogContent finalFocus={() => makeLink.current ?? true}>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop sharing this car?</AlertDialogTitle>
            <AlertDialogDescription>
              The link stops working for everyone who has it, for good. A new link would have a different address.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={stopping}>Keep sharing</AlertDialogCancel>
            <AlertDialogAction disabled={stopping} onClick={() => void confirmStop()}>
              Stop sharing
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
