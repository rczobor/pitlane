import { SignIn, UserButton, useClerk, useUser } from "@clerk/react";
import { Link, Outlet } from "@tanstack/react-router";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { Columns3, Import, LayoutGrid, MapIcon, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../convex/_generated/api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { lastBoardSearch } from "./Board";
import { GarageSign, Wordmark } from "./Brand";
import { DecorationsToggle, Lights, SnowBank, Snowfall, useFestive } from "./Festive";
import { useTitle } from "./useTitle";

export function Root() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  if (isLoading) return <LoadingShell />;
  return isAuthenticated ? <SignedIn /> : <SignInScreen />;
}

// While sign-in status loads, and while a first sign-in sets up the board: the wordmark where
// the signed-in header puts it, rather than a blank screen.
function LoadingShell() {
  return (
    <div className="min-h-svh" aria-busy="true">
      <header className="topbar"><Wordmark /></header>
    </div>
  );
}

const pages = [
  { to: "/", label: "Board", Icon: LayoutGrid },
  { to: "/compare", label: "Compare", Icon: Columns3 },
  { to: "/map", label: "Map", Icon: MapIcon },
  { to: "/settings", label: "Models and key specs", Icon: SlidersHorizontal },
  { to: "/add", label: "Add cars", Icon: Import },
] as const;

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
  const upgrade = useMutation(api.board.upgrade);
  const legacy = board?.legacy;
  useEffect(() => {
    if (legacy) void upgrade({ listingIds: legacy }).catch(console.error);
  }, [legacy, upgrade]);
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
      <header className="topbar">
        {festive.active && <Lights />}
        <Link to="/" className="shrink-0"><Wordmark /></Link>
        <nav aria-label="Main" className="flex flex-1 items-center justify-end gap-0.5 sm:gap-2">
          {pages.map(({ to, label, Icon }) => (
            <Link
              key={to}
              to={to}
              search={to === "/" ? lastBoardSearch : undefined}
              activeOptions={{ exact: true, includeSearch: false }}
              className={to === "/add" ? "nav-add" : to === "/" ? "nav-board" : undefined}
              title={label}
            >
              <Icon aria-hidden />
              <span className="max-[56rem]:sr-only">{label}</span>
            </Link>
          ))}
          {festive.season && <DecorationsToggle active={festive.active} onToggle={festive.toggle} />}
          {/* Sized like Clerk's avatar, which mounts a moment after the rest of the header:
              without the room kept, every link in the nav would slide left when it lands. */}
          <div className="ml-1 flex size-7 sm:ml-3">
            <UserButton appearance={user && !user.hasImage ? inkAvatar(name.charAt(0).toUpperCase()) : undefined} />
          </div>
        </nav>
      </header>
      <div id="main" tabIndex={-1} className="pt-4 outline-none">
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
  useTitle("Sign in");
  return (
    <main className="sign-in">
      <header className="topbar"><Wordmark /></header>
      <GarageSign />
      <div className="sign-in-form">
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

// Keep the initial legible against the dark header in both themes.
function inkAvatar(letter: string) {
  const disc = (fontSize: string) => ({
    backgroundColor: "var(--signal)",
    "&::after": {
      content: JSON.stringify(letter),
      margin: "auto",
      color: "var(--signal-foreground)",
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
