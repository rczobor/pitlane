import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules, seedOwner } from "./test.setup";
import { listingData } from "../shared/listing";
import { listingSite } from "../shared/sources";

const canonicalUrl = listingSite.canonicalUrl("10000000000001");
// A share link: extra parameters around the id that the intake must strip.
const url = canonicalUrl.replace("?id=", "?lang=en&id=") + "&utm_source=linkcopy";
const photo = (n: number) => `https://img.classistatic.de/photo-${n}.jpg`;

function listing(overrides: Record<string, unknown> = {}) {
  return {
    url,
    title: "BMW 320d Touring M Sport",
    price: { amount: 24_990, currency: "EUR" },
    seller: { type: "dealer", name: "Autohaus Beispiel", location: "10115 Berlin" },
    details: {
      category: "car",
      make: "BMW",
      model: "320d Touring",
      firstRegistration: "2020-03",
      mileageKm: 84_000,
      fuel: "diesel",
      gearbox: "automatic",
      powerKw: 140,
      options: ["Navigation system", "Heated seats"],
    },
    photoUrls: [photo(1)],
    ...overrides,
  };
}

// The intake as agents reach it: the owner's MCP client calling tools.
async function setup() {
  const t = convexTest(schema, modules);
  await seedOwner(t);
  const client = t.withIdentity({ subject: "owner", client_id: "https://claude.ai/oauth/claude-code-client-metadata" });
  let id = 0;
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.fetch("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }),
    });
    const { result } = await response.json();
    const text: string = result.content[0].text;
    // Errors from the intake are JSON too; the SDK's own input validation is plain text.
    return { isError: result.isError === true, text, body: text.startsWith("{") ? JSON.parse(text) : undefined };
  };
  return { t, call };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("reports which fields are invalid", async () => {
  const { call } = await setup();
  const response = await call("save_listing", listing({ url: "https://example.com/car/1", price: { amount: "cheap" } }));
  expect(response.isError).toBe(true);
  for (const path of ["url", "price.amount", "price.currency"]) expect(response.text).toContain(`at ${path}`);
});

test("keeps the VAT details and rejects a net price above the gross", async () => {
  const { call } = await setup();
  const vat = { amount: 159_999, currency: "EUR", vatDeductible: true, netAmount: 134_453 };
  const { body } = await call("save_listing", listing({ price: vat }));
  expect((await call("get_listing", { listingId: body.listingId })).body.price).toEqual(vat);

  const bad = await call("save_listing", listing({ price: { ...vat, netAmount: 170_000 } }));
  expect(bad.isError).toBe(true);
  expect(bad.text).toContain("at price.netAmount");
});

test("takes a lowercase country code and stores it uppercased", async () => {
  const { call } = await setup();
  const seller = { type: "dealer", location: "10115 Berlin", country: " de " };
  const { isError, body } = await call("save_listing", listing({ seller }));
  expect(isError).toBe(false);
  expect((await call("get_listing", { listingId: body.listingId })).body.seller.country).toBe("DE");
});

test("refuses photo URLs outside the source's image host", async () => {
  const { call } = await setup();
  const response = await call("save_listing", listing({ photoUrls: ["https://192.168.1.1/admin.png"] }));
  expect(response.isError).toBe(true);
  expect(response.body.error).toMatch(/image host/);
});

test("adds a new listing to Watching and archives its photos", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", async (input: string) =>
    input === photo(1)
      ? new Response(new Blob(["jpeg"]), { headers: { "content-type": "image/jpeg" } })
      : new Response("nope", { status: 404 }),
  );
  const { t, call } = await setup();

  const saved = await call("save_listing", listing({ photoUrls: [photo(1), photo(2)] }));
  expect(saved.body).toMatchObject({ created: true, changed: true, priceChange: null });
  await vi.advanceTimersByTimeAsync(50);
  await t.finishInProgressScheduledFunctions();

  const detail = await call("get_listing", { listingId: saved.body.listingId });
  expect(detail.body).toMatchObject({
    tier: "watching",
    status: "available",
    url: canonicalUrl,
  });
  expect(detail.body.photos.map((p: { status: string }) => p.status)).toEqual(["stored", "failed"]);
  expect(detail.body.photos[0].url).not.toBe(photo(1));
});

test("stores each photo once, hides the ones the ad drops, and shows them again if it brings them back", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", async () => new Response(new Blob(["jpeg"]), { headers: { "content-type": "image/jpeg" } }));
  const { t, call } = await setup();
  // The listing site's image host takes the size in the query.
  const sized = (n: number, size: number) => `${photo(n)}?rule=mo-${size}.jpg`;
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(50);
    return t.finishInProgressScheduledFunctions();
  };
  const shown = async (listingId: string) =>
    (await call("get_listing", { listingId })).body.photos.map((p: { sourceUrl: string; status: string }) => [p.sourceUrl, p.status]);
  const files = () => t.run(async (ctx) => (await ctx.db.system.query("_storage").collect()).length);

  const { body } = await call("save_listing", listing({ photoUrls: [sized(1, 1024), sized(2, 1024)] }));
  await settle();
  // Another route asks for the largest size: the same photos, nothing downloaded again.
  await call("save_listing", listing({ photoUrls: [sized(1, 1600), sized(2, 1600)] }));
  await settle();
  expect(await shown(body.listingId)).toEqual([[sized(1, 1024), "stored"], [sized(2, 1024), "stored"]]);
  expect(await files()).toBe(2);

  // A copy left from before is deleted with its file.
  await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["jpeg"]));
    await ctx.db.insert("photos", { listingId: body.listingId, sourceUrl: sized(1, 640), position: 0, status: "stored", storageId });
  });
  // The ad drops photo 2: kept, but not shown; a capture without photos changes nothing.
  await call("save_listing", listing({ photoUrls: [sized(1, 1600)] }));
  await call("save_listing", listing({ photoUrls: [] }));
  expect(await shown(body.listingId)).toEqual([[sized(1, 1024), "stored"]]);
  expect(await files()).toBe(2);

  await call("save_listing", listing({ photoUrls: [sized(2, 1600), sized(1, 1600)] }));
  expect(await shown(body.listingId)).toEqual([[sized(2, 1024), "stored"], [sized(1, 1024), "stored"]]);
  const card = (await call("list_listings")).body.listings[0];
  const cover = await t.run(async (ctx) => {
    const photo2 = (await ctx.db.query("photos").collect()).find((p) => p.sourceUrl === sized(2, 1024));
    return ctx.storage.getUrl(photo2!.storageId!);
  });
  expect(card.coverUrl).toBe(cover);
});

test("selecting a cover reads a bounded number of rows even in a 60-photo gallery", async () => {
  vi.useFakeTimers();
  const t = convexTest({ schema, modules, transactionLimits: true });
  const boardId = await seedOwner(t);
  const { url, ...data } = listing({ photoUrls: Array.from({ length: 60 }, (_, i) => photo(i)) });
  const { listingId } = await t.mutation(internal.listings.save, {
    boardId, capturedBy: "test", url, data: listingData.parse(data),
  });
  const rows = await t.run((ctx) => ctx.db.query("photos").collect());
  const settle = async (position: number) => {
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["jpeg"])));
    const reads = await t.mutation(async (ctx) => {
      await ctx.runMutation(internal.photos.settle, { photoId: rows[position]._id, status: "stored", storageId });
      return (await ctx.meta.getTransactionMetrics()).documentsRead.used;
    });
    expect(reads).toBeLessThanOrEqual(4);
    return storageId;
  };
  const cover = () => t.run(async (ctx) => (await ctx.db.get("listings", listingId))!.cover);
  expect(await settle(59)).toBe(await cover());
  const first = await settle(0);
  await settle(20);
  expect(await cover()).toBe(first);
});

test("photo recovery runs once after a batch and stops after recovering a lost job", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", async () => new Response(new Blob(["jpeg"]), { headers: { "content-type": "image/jpeg" } }));
  const { t, call } = await setup();
  const { body } = await call("save_listing", listing({ seller: { type: "private" } }));
  await t.run(async (ctx) => {
    const jobs = await ctx.db.system.query("_scheduled_functions").collect();
    const archive = jobs.find((job) => job.name.endsWith("photos:archive"))!;
    await ctx.scheduler.cancel(archive._id);
  });
  for (const ms of [3_600_100, 100, 3_600_100]) {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  }
  expect((await call("get_listing", { listingId: body.listingId })).body.photos[0].status).toBe("stored");
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  expect(jobs.some((job) => job.state.kind === "pending")).toBe(false);
});

test("a photo whose download job died is queued again", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", async () => new Response(new Blob(["jpeg"]), { headers: { "content-type": "image/jpeg" } }));
  const { t, call } = await setup();
  const { body } = await call("save_listing", listing({ photoUrls: [photo(1), photo(2)] }));
  // The job died before it ran: photo 1 was queued long ago (or before `queuedAt` existed),
  // photo 2 only just now.
  await t.run(async (ctx) => {
    for (const job of await ctx.db.system.query("_scheduled_functions").collect()) await ctx.scheduler.cancel(job._id);
    const [first, second] = await ctx.db.query("photos").collect();
    await ctx.db.patch("photos", first._id, { queuedAt: undefined });
    await ctx.db.patch("photos", second._id, { queuedAt: Date.now() });
  });
  await t.mutation(internal.photos.retryStalled, {});
  await vi.advanceTimersByTimeAsync(50);
  await t.finishInProgressScheduledFunctions();
  const statuses = (await call("get_listing", { listingId: body.listingId })).body.photos.map((p: { status: string }) => p.status);
  expect(statuses).toEqual(["stored", "pending"]);
});

test("a re-check only adds history when something changed", async () => {
  const { call } = await setup();
  const { body: first } = await call("save_listing", listing());

  // Same data with options reordered: not a change.
  const unchanged = await call(
    "save_listing",
    listing({ details: { ...listing().details, options: ["Heated seats", "Navigation system"] } }),
  );
  expect(unchanged.body).toMatchObject({ created: false, changed: false });

  const cheaper = await call("save_listing", listing({ price: { amount: 23_490, currency: "EUR" } }));
  expect(cheaper.body).toMatchObject({
    changed: true,
    priceChange: { from: { amount: 24_990 }, to: { amount: 23_490 } },
  });

  const detail = await call("get_listing", { listingId: first.listingId });
  expect(detail.body.history.map((h: { price: { amount: number } }) => h.price.amount)).toEqual([24_990, 23_490]);
  expect(detail.body.price.amount).toBe(23_490);
});

test("keeps a translation until the description it translates changes", async () => {
  const { call } = await setup();
  const description = "Scheckheftgepflegt, unfallfrei.";
  const translation = (text: string) => ({ from: "de", text });
  const { body: first } = await call(
    "save_listing",
    listing({ description, descriptionTranslation: translation("Full service history, accident-free.") }),
  );
  const saved = async () => (await call("get_listing", { listingId: first.listingId })).body.descriptionTranslation;

  // Reworded translation of the same text: not a change, but the newer wording is shown.
  const reworded = await call(
    "save_listing",
    listing({ description, descriptionTranslation: translation("Full dealer service history, no accidents.") }),
  );
  expect(reworded.body).toMatchObject({ changed: false });
  expect(await saved()).toEqual(translation("Full dealer service history, no accidents."));

  // A capture without a translation keeps the saved one.
  expect((await call("save_listing", listing({ description }))).body).toMatchObject({ changed: false });
  expect(await saved()).toEqual(translation("Full dealer service history, no accidents."));

  // The same text laid out differently (the extension tidies whitespace) is still the same.
  const relaid = await call("save_listing", listing({ description: "Scheckheftgepflegt,\n  unfallfrei. \n" }));
  expect(relaid.body).toMatchObject({ changed: false });
  expect(await saved()).toEqual(translation("Full dealer service history, no accidents."));

  // A new description drops the translation of the old one.
  expect((await call("save_listing", listing({ description: "Neue Bremsen." }))).body).toMatchObject({ changed: true });
  expect(await saved()).toBeUndefined();
});

test("marks a saved listing removed, and only listings on the board", async () => {
  const { call } = await setup();
  expect((await call("mark_listing_removed", { url })).isError).toBe(true);

  const { body: saved } = await call("save_listing", listing());
  expect((await call("mark_listing_removed", { url })).body).toMatchObject({ changed: true });

  const detail = await call("get_listing", { listingId: saved.listingId });
  expect(detail.body.status).toBe("removed");
  expect(detail.body.history.map((h: { status: string }) => h.status)).toEqual(["available", "removed"]);
});

test("a re-check never adds back a car the user removed meanwhile", async () => {
  const { t, call } = await setup();
  await call("save_listing", listing());
  expect((await call("save_listing", listing({ recheck: true }))).isError).toBe(false);
  await t.run(async (ctx) => {
    for (const item of await ctx.db.query("boardItems").collect()) await ctx.db.delete("boardItems", item._id);
  });

  const recheck = await call("save_listing", listing({ recheck: true }));
  expect(recheck).toMatchObject({ isError: true, body: { error: expect.stringMatching(/no longer on the board/) } });
  expect((await call("list_listings")).body.listings).toEqual([]);
  // Adding it on purpose still works.
  expect((await call("save_listing", listing())).isError).toBe(false);
  expect((await call("list_listings")).body.listings).toHaveLength(1);
});

test("an agent never adds back a car the user deleted, unless the user shares it again", async () => {
  const { t, call } = await setup();
  const web = t.withIdentity({ subject: "owner" });
  const { body } = await call("save_listing", listing());
  await web.mutation(api.board.remove, { listingId: body.listingId });

  // An agent working through an older due list, even one that forgets `recheck`.
  const again = await call("save_listing", listing());
  expect(again).toMatchObject({ isError: true, body: { error: expect.stringMatching(/deleted this car/) } });
  expect((await call("list_listings")).body.listings).toEqual([]);

  await web.mutation(api.captures.share, { url });
  expect((await call("save_listing", listing())).isError).toBe(false);
  expect((await call("list_listings")).body.listings).toHaveLength(1);

  // The extension is the user pressing Save, so it adds a deleted car back by itself.
  const [{ listingId }] = (await call("list_listings")).body.listings;
  await web.mutation(api.board.remove, { listingId });
  const { status: _, ...snapshot } = { status: "available", ...listing() };
  expect(await web.action(api.extension.save, { snapshot: { status: "available", ...snapshot } })).toMatchObject({ status: 200 });
});

test("lists the board's listings", async () => {
  const { call } = await setup();
  await call("save_listing", listing());
  const { body } = await call("list_listings");
  expect(body.listings).toHaveLength(1);
  expect(body.listings[0]).toMatchObject({ tier: "watching", title: "BMW 320d Touring M Sport" });
  expect((await call("get_listing", { listingId: "not-an-id" })).isError).toBe(true);
});

test("re-checks are due a day after the last check, and a failure waits before retrying", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-01T08:00:00Z"));
  const { call } = await setup();
  const { body: saved } = await call("save_listing", listing());
  expect((await call("list_due_rechecks")).body.due).toEqual([]);

  vi.setSystemTime(new Date("2026-03-02T09:00:00Z"));
  const { body } = await call("list_due_rechecks");
  expect(body.due).toEqual([expect.objectContaining({ listingId: saved.listingId })]);

  // A failed check changes nothing about the listing and holds it back for a while.
  const failed = await call("report_check_failed", { url, reason: "blocked" });
  expect(failed.isError).toBe(false);
  expect((await call("list_due_rechecks")).body.due).toEqual([]);
  const detail = await call("get_listing", { listingId: saved.listingId });
  expect(detail.body).toMatchObject({ status: "available", failureReason: "blocked" });
  expect(detail.body.history).toHaveLength(1);

  vi.setSystemTime(new Date("2026-03-02T15:30:00Z"));
  expect((await call("list_due_rechecks")).body.due).toHaveLength(1);

  // A successful save clears the failure and the listing is no longer due.
  await call("save_listing", listing());
  expect((await call("get_listing", { listingId: saved.listingId })).body.failureReason).toBeUndefined();
  expect((await call("list_due_rechecks")).body.due).toEqual([]);
});

test("pages that keep failing never crowd out the rest of the due list", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-01T08:00:00Z"));
  const { call } = await setup();
  const urlOf = (n: number) => listingSite.canonicalUrl(String(10000000000100 + n));
  for (let n = 0; n < 10; n++) await call("save_listing", listing({ url: urlOf(n) }));
  vi.setSystemTime(new Date("2026-03-01T10:00:00Z"));
  for (const n of [10, 11]) await call("save_listing", listing({ url: urlOf(n) }));

  // The first ten fail their re-check; by the afternoon every car is due again.
  vi.setSystemTime(new Date("2026-03-02T09:00:00Z"));
  for (let n = 0; n < 10; n++) await call("report_check_failed", { url: urlOf(n), reason: "blocked" });
  vi.setSystemTime(new Date("2026-03-02T16:00:00Z"));

  // The failing ten were checked fine earliest, but tried most recently: the other two come first.
  const due = (await call("list_due_rechecks")).body.due as { url: string }[];
  expect(due).toHaveLength(10);
  expect(due.slice(0, 2).map((d) => d.url).sort()).toEqual([urlOf(10), urlOf(11)]);
});

test("a page that keeps failing waits as long as it has been failing, up to a week", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-01T08:00:00Z"));
  const { call } = await setup();
  const { body: saved } = await call("save_listing", listing());
  const dueUrls = async () => (await call("list_due_rechecks")).body.due.map((d: { listingId: string }) => d.listingId);
  const day = 86_400_000;

  // First failed on 2 March and still failing three days later: it waits three more.
  vi.setSystemTime(new Date("2026-03-02T09:00:00Z"));
  await call("report_check_failed", { url });
  vi.setSystemTime(new Date("2026-03-05T09:00:00Z"));
  const { retryAfter } = (await call("report_check_failed", { url })).body;
  expect(retryAfter).toBe(Date.now() + 3 * day);
  vi.setSystemTime(retryAfter - 1);
  expect(await dueUrls()).toEqual([]);
  vi.setSystemTime(retryAfter);
  expect(await dueUrls()).toEqual([saved.listingId]);

  // A month on, it is still tried weekly.
  vi.setSystemTime(new Date("2026-04-01T09:00:00Z"));
  expect((await call("report_check_failed", { url })).body.retryAfter).toBe(Date.now() + 7 * day);
});

test("a first failure waits six hours, however overdue the re-check was", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-01T08:00:00Z"));
  const { call } = await setup();
  await call("save_listing", listing());
  vi.setSystemTime(new Date("2026-03-10T08:00:00Z"));
  expect((await call("report_check_failed", { url })).body.retryAfter).toBe(Date.now() + 6 * 3_600_000);
});

test("a capture without the seller's country keeps the saved one while the location is unchanged", async () => {
  const { t, call } = await setup();
  const web = t.withIdentity({ subject: "owner" });
  // An agent copies the location as the page renders it, here with a non-breaking space.
  const seller = { type: "dealer", location: "10115\u00a0Berlin", country: "DE" };
  const { body } = await call("save_listing", listing({ seller }));
  await t.run((ctx) => ctx.db.patch("listings", body.listingId, { geo: { lat: 52.53, lng: 13.38 }, geoPending: undefined }));

  // The extension has no country field and tidies whitespace, so its re-check of the same
  // page leaves the country out and spells the place with a plain space.
  const withoutCountry = { type: "dealer", location: "10115 Berlin" };
  const recheck = await web.action(api.extension.save, { snapshot: { status: "available", ...listing({ seller: withoutCountry }) } });
  expect(recheck).toMatchObject({ status: 200, body: { changed: false } });
  const stored = await t.run((ctx) => ctx.db.get("listings", body.listingId));
  expect(stored).toMatchObject({ current: { seller }, geo: { lat: 52.53, lng: 13.38 } });
  expect(stored!.geoPending).toBeUndefined();

  // A seller who moved may be in another country, so the saved one goes with the old place.
  const moved = await call("save_listing", listing({ seller: { ...withoutCountry, location: "1010 Wien" } }));
  expect(moved.body).toMatchObject({ changed: true });
  expect((await call("get_listing", { listingId: body.listingId })).body.seller.country).toBeUndefined();
});

test("agents never read the user's notes, pros or cons", async () => {
  const { t, call } = await setup();
  const { body } = await call("save_listing", listing());
  await t.withIdentity({ subject: "owner" }).mutation(api.board.setNotes, {
    listingId: body.listingId,
    notes: "The most I would pay is 22k",
    pros: ["One owner"],
    cons: ["Seller seems in a hurry"],
  });
  const [listed] = (await call("list_listings")).body.listings;
  const detail = (await call("get_listing", { listingId: body.listingId })).body;
  for (const car of [listed, detail]) {
    expect(car).toMatchObject({ title: "BMW 320d Touring M Sport" });
    expect(car).not.toHaveProperty("notes");
    expect(car).not.toHaveProperty("pros");
    expect(car).not.toHaveProperty("cons");
  }
});
