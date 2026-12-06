import { useEffect } from "react";

/** Names the page in the browser's tab and history: "<title> · Pitlane", or "Pitlane" alone. */
export function useTitle(title: string | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · Pitlane` : "Pitlane";
  }, [title]);
}
