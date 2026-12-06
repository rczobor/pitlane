import { SignIn, UserButton, useClerk, useUser } from "@clerk/react";
import { Link, Outlet } from "@tanstack/react-router";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { Columns3, Import, MapIcon, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../convex/_generated/api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { DecorationsToggle, Lights, SnowBank, Snowfall, Tree, useFestive } from "./Festive";
import { useTitle } from "./useTitle";

export function Root() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  if (isLoading) return <LoadingShell />;
  return isAuthenticated ? <SignedIn /> : <SignInScreen />;
}

// While sign-in status loads, and while a first sign-in sets up the board: the wordmark where
// the signed-in header puts it, rather than a blank screen.
function LoadingShell() {
  const festive = useFestive();
  return (
    <div className="min-h-svh" aria-busy="true">
      <header className={cn("flex items-center px-4 pt-6 pb-4 sm:px-8", festive.active && "pt-10 sm:pt-12")}>
        <span className="condensed rounded-md bg-slab px-2 py-1 text-2xl leading-none font-extrabold tracking-tight text-slab-foreground">
          Pitlane
        </span>
      </header>
    </div>
  );
}

function SignedIn() {
  const { signOut } = useClerk();
  const { user } = useUser();
  const name = user?.firstName || user?.username || user?.primaryEmailAddress?.emailAddress || "";
  const board = useQuery(api.board.get);
  // Unused here: kept subscribed across pages so the board, which waits for this list (it sits
  // above the lanes), draws at once on the way back, before the router restores its scroll
  // (see main.tsx).
  useQuery(api.captures.pending);
  const ensureUser = useMutation(api.users.ensureUser);
  const [failed, setFailed] = useState(false);
  const festive = useFestive();

  // A first sign-in has no user or board yet; set them up, then the board query updates.
  useEffect(() => {
    if (board === null) ensureUser().catch(() => setFailed(true));
  }, [board, ensureUser]);

  if (failed) {
    return (
      <main className="mx-auto max-w-md space-y-4 px-4 pt-[24svh]">
        <Alert variant="destructive">
          <AlertDescription>Your board couldn't be set up. Reload to try again.</AlertDescription>
        </Alert>
        <Button variant="outline" onClick={() => void signOut()}>
          Sign out
        </Button>
      </main>
    );
  }
  if (board === null) return <LoadingShell />;

  return (
    // At least a screen tall with the snow bank pushed to its foot: a page still loading (or a
    // short one) then keeps the bank at the bottom of the screen instead of right under its
    // content, where it would jump down as the page fills in.
    <div className="flex min-h-svh flex-col">
      {/* Past the header's links to the page, for keyboards; shown only when focused. Focused by
          hand: a #main hash would go through the router. */}
      <a
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main")?.focus();
        }}
        className="sr-only z-50 rounded-md bg-slab px-3 py-2 text-sm font-semibold text-slab-foreground focus:not-sr-only focus:absolute focus:top-2 focus:left-4"
      >
        Skip to content
      </a>
      <header
        className={cn(
          // Wraps the nav under the wordmark when both do not fit: in season the tree and the
          // decorations button need more room than a narrow phone has.
          "relative flex flex-wrap items-center justify-between gap-4 px-4 pt-6 pb-4 sm:px-8",
          // The lights hang over the header's top; the wordmark starts under them.
          festive.active && "pt-10 sm:pt-12",
        )}
      >
        {festive.active && <Lights />}
        <div className="flex items-end gap-2.5">
          <Link
            to="/"
            className="condensed festive-slab relative rounded-md bg-slab px-2 py-1 text-2xl leading-none font-extrabold tracking-tight text-slab-foreground"
          >
            Pitlane
          </Link>
          {festive.active && <Tree />}
        </div>
        {/* Phones show the icons only; the labels stay for screen readers. Each icon takes a
            44px tap (touch-target). Neighbours' tap boxes overlap by about 2px across the 4px
            gap: wider spacing wrapped the header onto two rows on 360–375px phones in season. */}
        <nav aria-label="Main" className="ml-auto flex items-center gap-1">
          <Link
            to="/add"
            className={buttonVariants({ variant: "ghost", size: "sm", className: "touch-target" })}
            activeProps={{ className: "underline underline-offset-4 max-sm:bg-muted" }}
          >
            {/* Not a "+": it opens the setup guide, not a form to add one car. */}
            <Import data-icon="inline-start" aria-hidden />
            <span className="max-sm:sr-only">Add cars</span>
          </Link>
          <Link
            to="/compare"
            className={buttonVariants({ variant: "ghost", size: "sm", className: "touch-target" })}
            activeProps={{ className: "underline underline-offset-4 max-sm:bg-muted" }}
          >
            <Columns3 data-icon="inline-start" aria-hidden />
            <span className="max-sm:sr-only">Compare</span>
          </Link>
          <Link
            to="/map"
            className={buttonVariants({ variant: "ghost", size: "sm", className: "touch-target" })}
            activeProps={{ className: "underline underline-offset-4 max-sm:bg-muted" }}
          >
            <MapIcon data-icon="inline-start" aria-hidden />
            <span className="max-sm:sr-only">Map</span>
          </Link>
          <Link
            to="/settings"
            className={buttonVariants({ variant: "ghost", size: "sm", className: "touch-target" })}
            activeProps={{ className: "underline underline-offset-4 max-sm:bg-muted" }}
          >
            <SlidersHorizontal data-icon="inline-start" aria-hidden />
            <span className="max-sm:sr-only">Models and key specs</span>
          </Link>
          {festive.season && <DecorationsToggle active={festive.active} onToggle={festive.toggle} />}
          {/* Sized like Clerk's avatar, which mounts a moment after the rest of the header:
              without the room kept, every link in the nav would slide left when it lands. */}
          <div className="ml-2 flex size-7">
            <UserButton appearance={user && !user.hasImage ? inkAvatar(name.charAt(0).toUpperCase()) : undefined} />
          </div>
        </nav>
      </header>
      <div id="main" tabIndex={-1} className="outline-none">
        <Outlet />
      </div>
      {festive.active && (
        <>
          <SnowBank className="mt-auto" />
          <Snowfall />
        </>
      )}
    </div>
  );
}

function SignInScreen() {
  const festive = useFestive();
  useTitle("Sign in");
  return (
    // content-start: on phones the rows stack, and a stretched grid would hand the empty
    // screen to the pit board until Clerk's form mounts below it, then shrink it.
    <main className="relative grid min-h-svh content-start lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      {/* The pit board: the product's signature, the only yellow on the screen. In season it
          snows on the board itself, behind the wordmark: there is nothing on it to misread. */}
      <div className="relative isolate flex min-h-[28svh] items-end overflow-hidden bg-signal px-4 pt-10 pb-6 text-signal-foreground sm:px-8 lg:min-h-svh lg:px-12 lg:pb-12">
        {festive.active && <Snowfall className="snowfall-board" />}
        <p className="condensed text-[clamp(4.5rem,16vw,11rem)] leading-[0.8] font-extrabold tracking-tight">Pitlane</p>
      </div>
      {festive.active && (
        <>
          <Lights />
          <Snowfall />
        </>
      )}
      <div className="px-4 pt-10 pb-12 sm:px-8 lg:px-16 lg:pt-[18svh]">
        {/* Hash routing keeps Clerk's steps out of the app's routes, and signing in
            returns to the page that was opened. Sign-up is invite-only, so invited
            people arrive through Clerk's email link. */}
        {/* Clerk's form arrives a moment after the page (its UI loads on demand); a card-sized
            placeholder holds its place in the same cell until it does. */}
        <div className="group grid">
          <Skeleton className="col-start-1 row-start-1 h-96 w-full max-w-100 rounded-xl group-has-[.cl-rootBox]:hidden" />
          <div className="col-start-1 row-start-1 min-w-0">
            <SignIn routing="hash" fallbackRedirectUrl={location.pathname + location.search} />
          </div>
        </div>
      </div>
    </main>
  );
}

// Clerk draws a violet avatar for people without a photo: a second accent beside the signal
// yellow. They get an ink disc with their initial instead (inverted in dark mode, like the
// slabs), on the header button and in the menu it opens. A photo the user uploaded is shown
// as it is.
function inkAvatar(letter: string) {
  const disc = (fontSize: string) => ({
    backgroundColor: "var(--foreground)",
    "&::after": {
      content: JSON.stringify(letter),
      margin: "auto",
      color: "var(--background)",
      fontFamily: "inherit",
      fontSize,
      fontWeight: 700,
    },
  });
  return {
    elements: {
      userButtonAvatarImage: { display: "none" },
      userButtonAvatarBox: disc("0.875rem"),
      userPreviewAvatarImage: { display: "none" },
      userPreviewAvatarBox: disc("1rem"),
    },
  };
}
