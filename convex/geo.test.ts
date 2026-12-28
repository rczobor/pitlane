import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules, seedOwner } from "./test.setup";
import { listingSite } from "../shared/sources";

const car = {
  title: "Porsche 911 GT3",
  price: { amount: 159_999, currency: "EUR" },
  seller: { type: "dealer" as const, location: "80331 München", country: "DE" },
  details: {
    category: "car" as const,
    make: "Porsche",
    model: "991",
    mileageKm: 39_500,
    fuel: "petrol" as const,
    gearbox: "automatic" as const,
    options: [],
  },
  photoUrls: [],
};

// A geocoder that knows two places and records what it was asked.
function stubGeocoder() {
  const asked: URL[] = [];
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input);
    asked.push(url);
    const places: Record<string, unknown> = {
      "80331 München": { lat: "48.137", lon: "11.575", display_name: "München, Bayern, Germany" },
      "1010 Wien": { lat: "48.208", lon: "16.373", display_name: "Wien, Austria" },
    };
    const hit = places[url.searchParams.get("q") ?? ""];
    return Response.json(hit ? [hit] : []);
  });
  return asked;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// The owner's user and board exist before the first sign-in, which takes them over.
async function setup() {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  await seedOwner(t);
  const me = t.withIdentity({ subject: "owner", name: "owner" });
  await me.mutation(api.users.ensureUser, {});
  const board = await t.run((ctx) => ctx.db.query("boards").first());
  const save = (seller: Partial<typeof car.seller>, id = "10000000000002") =>
    t.mutation(internal.listings.save, {
      boardId: board!._id,
      capturedBy: "test",
      url: listingSite.canonicalUrl(id),
      data: { ...car, seller: { ...car.seller, ...seller } },
    });
  const geoOf = async () => (await me.query(api.board.get, {}))!.listings[0].geo;
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  const pending = () => t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.state.kind === "pending"),
  );
  return { t, me, save, geoOf, advance, pending };
}

test("the first location starts one lookup, and re-checks never poll a completed location", async () => {
  const asked = stubGeocoder();
  const { save, geoOf, advance, pending } = await setup();
  await save({ location: undefined });
  expect(await pending()).toHaveLength(0);
  await save({});
  await save({});
  expect(await geoOf()).toBeNull();
  await advance(1_120);
  expect(await geoOf()).toEqual({ lat: 48.137, lng: 11.575 });
  expect(asked[0].searchParams.get("countrycodes")).toBe("de");

  await save({ location: undefined });
  expect(await geoOf()).toEqual({ lat: 48.137, lng: 11.575 });
  await save({ location: "1010 Wien", country: "AT" });
  expect(await geoOf()).toBeNull();
  expect(await pending()).toHaveLength(0);
  expect(asked).toHaveLength(1);
});

test("a burst uses a single queue, spacing requests and remembering misses", async () => {
  const asked = stubGeocoder();
  const { save, advance, pending } = await setup();
  await save({ location: "Nowhere" });
  await save({}, "10000000000003");
  await advance(1_120);
  expect(asked).toHaveLength(1);
  await advance(1_000);
  expect(asked).toHaveLength(1);
  await advance(120);
  expect(asked).toHaveLength(2);
  await save({ location: "Nowhere" });
  expect(await pending()).toHaveLength(0);
});

test("a temporary failure retries without a cron", async () => {
  vi.stubGlobal("fetch", async () => new Response("busy", { status: 503 }));
  const { save, geoOf, advance, pending } = await setup();
  await save({});
  await advance(1_120);
  expect(await pending()).toHaveLength(1);
  stubGeocoder();
  await advance(60_000);
  await advance(1_120);
  expect(await geoOf()).toEqual({ lat: 48.137, lng: 11.575 });
  expect(await pending()).toHaveLength(0);
});

test("a persistent failure eventually leaves the deployment idle", async () => {
  const fetch = vi.fn<() => Promise<Response>>(async () => new Response("busy", { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  const { save, advance, pending } = await setup();
  await save({});
  for (const delay of [60_000, 120_000, 240_000]) {
    await advance(1_120);
    await advance(delay);
  }
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(await pending()).toHaveLength(0);
});

test("home is looked up from a place name and can be cleared", async () => {
  stubGeocoder();
  const { me } = await setup();
  await me.action(api.board.setHome, { query: " 1010 Wien " });
  expect((await me.query(api.board.get, {}))!.home).toEqual({
    query: "1010 Wien",
    place: "Wien, Austria",
    lat: 48.208,
    lng: 16.373,
  });
  await expect(me.action(api.board.setHome, { query: "Atlantis" })).rejects.toThrow(/No place found/);

  await me.action(api.board.setHome, { query: "" });
  expect((await me.query(api.board.get, {}))!.home).toBeNull();
});

test("cards get the seller's country, or the one a location starts with", async () => {
  const { me, save } = await setup();
  const countryOf = async () => (await me.query(api.board.get, {}))!.listings[0].country;
  await save({});
  expect(await countryOf()).toBe("DE");
  await save({ location: "NL-5688HP Oirschot", country: undefined });
  expect(await countryOf()).toBe("NL");
  await save({ location: "5020 Salzburg", country: undefined });
  expect(await countryOf()).toBeUndefined();
});
