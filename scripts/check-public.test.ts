import { expect, test } from "vitest";
import { siteNames } from "./check-public.ts";

test("catches the listing site's names however they are written", () => {
  for (const text of ["saved from mobile.de", "Mobile.de listing", "the mobile de app", "img.classistatic.de/x.jpg"]) {
    expect(text).toMatch(siteNames);
  }
  for (const text of ["the listing site", "mobile layout", "a classic car"]) {
    expect(text).not.toMatch(siteNames);
  }
});
