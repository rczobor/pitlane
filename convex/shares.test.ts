import { convexTest, type TestConvex } from "convex-test";
import { expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules, seedOwner } from "./test.setup";
import { listingSite } from "../shared/sources";

const car = {
  title: "Porsche 911 GT3",
  price: { amount: 159_999, currency: "EUR" },
  seller: { type: "dealer" as const, location: "80331 München" },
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

async function signIn(t: TestConvex<typeof schema>, subject: string) {
  const user = t.withIdentity({ subject, name: subject });
  await user.mutation(api.users.ensureUser, {});
  return user;
}

async function setup() {
  const t = convexTest(schema, modules);
  const boardId = await seedOwner(t);
  const url = listingSite.canonicalUrl("10000000000002");
  const save = (capturedBy = "test") => t.mutation(internal.listings.save, { boardId, capturedBy, url, data: car });
  const { listingId } = await save();
  const me = await signIn(t, "owner");
  await me.mutation(api.board.setNotes, { listingId, notes: "Ask about the clutch", pros: ["Manual"] });
  // Home in Berlin, the car in Munich: about 504 km apart.
  await t.run(async (ctx) => {
    const board = (await ctx.db.get("boards", boardId))!;
    await ctx.db.patch("users", board.ownerId, { home: { query: "Berlin", place: "Berlin", lat: 52.52, lng: 13.405 } });
    await ctx.db.patch("listings", listingId, { geo: { lat: 48.137, lng: 11.575 } });
  });
  return { t, me, listingId, save };
}

test("anyone with the link sees the car and the owner's notes, but not where home is", async () => {
  const { t, me, listingId } = await setup();
  expect(await me.query(api.shares.forListing, { listingId })).toBeNull();
  const token = await me.mutation(api.shares.create, { listingId });
  expect(token).toMatch(/^[\w-]{22}$/);
  // Sharing again hands back the same link.
  expect(await me.mutation(api.shares.create, { listingId })).toBe(token);
  expect(await me.query(api.shares.forListing, { listingId })).toBe(token);

  const shared = await t.query(api.shares.car, { token });
  expect(shared?.car).toMatchObject({ title: car.title, notes: "Ask about the clutch", pros: ["Manual"] });
  // Rounded to 20 km: exact distances from a few shared cars would pin the home down.
  expect(shared?.distanceKm).toBe(500);
  expect(JSON.stringify(shared)).not.toMatch(/Berlin|52\.52/);
  expect(await t.query(api.shares.car, { token: "not-a-token" })).toBeNull();
});

test("only the car's owner can share it, and stopping turns the link off", async () => {
  const { t, me, listingId } = await setup();
  await expect(t.mutation(api.shares.create, { listingId })).rejects.toThrow(/not on your board/);
  const friend = await signIn(t, "friend");
  await expect(friend.mutation(api.shares.create, { listingId })).rejects.toThrow(/not on your board/);

  const token = await me.mutation(api.shares.create, { listingId });
  // Another account's stop only touches its own board.
  await friend.mutation(api.shares.stop, { listingId });
  expect(await t.query(api.shares.car, { token })).not.toBeNull();

  await me.mutation(api.shares.stop, { listingId });
  expect(await t.query(api.shares.car, { token })).toBeNull();
  expect(await me.mutation(api.shares.create, { listingId })).not.toBe(token);
});

test("deleting the car from the board ends its link for good", async () => {
  const { t, me, listingId, save } = await setup();
  const token = await me.mutation(api.shares.create, { listingId });
  await me.mutation(api.board.remove, { listingId });
  expect(await t.run((ctx) => ctx.db.query("shareLinks").collect())).toEqual([]);
  // Added again (in the extension: agents may not add a deleted car back), it starts unshared.
  const { listingId: again } = await save("extension");
  expect(await me.query(api.shares.forListing, { listingId: again })).toBeNull();
  expect(await t.query(api.shares.car, { token })).toBeNull();
});

test("a link sends only its car's model and the preferences that apply to it", async () => {
  const { t, me, listingId } = await setup();
  await me.mutation(api.board.saveSettings, {
    models: [
      { id: "gt3", name: "GT3", maxPrice: 170_000 },
      { id: "gt4", name: "GT4", maxPrice: 99_000 },
    ],
    keySpecs: [
      {
        id: "seats",
        name: "Seats",
        kind: "choice",
        choices: ["Buckets", "Comfort"],
        models: [],
        preferred: [
          { value: "Buckets", models: ["gt3"] },
          { value: "Comfort", models: ["gt4"] },
        ],
      },
      { id: "lift", name: "Lift", kind: "check", choices: [], models: ["gt4"] },
    ],
  });
  await me.mutation(api.board.setModel, { listingId, modelId: "gt3" });
  const shared = await t.query(api.shares.car, { token: await me.mutation(api.shares.create, { listingId }) });

  expect(shared?.models).toEqual([{ id: "gt3", name: "GT3", maxPrice: 170_000 }]);
  expect(shared?.keySpecs).toEqual([
    {
      id: "seats",
      name: "Seats",
      kind: "choice",
      choices: [],
      models: [],
      preferred: [{ value: "Buckets", models: ["gt3"] }],
    },
  ]);
  expect((shared?.distanceKm ?? 1) % 20).toBe(0);
});
