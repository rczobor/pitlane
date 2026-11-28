import { afterEach, expect, test, vi } from "vitest";
import { resizedPhoto } from "./resizedPhoto";

const stored = "https://happy-otter-123.convex.cloud/api/storage/0a1b2c3d-made-up";
const optimized = (w: number) => `/_vercel/image?url=${encodeURIComponent(stored)}&w=${w}&q=75`;

afterEach(() => {
  vi.unstubAllEnvs();
});

test("production loads stored photos through the image optimizer", () => {
  vi.stubEnv("PROD", true);
  vi.stubEnv("CONVEX_URL", "https://happy-otter-123.convex.cloud");
  expect(resizedPhoto(stored, 640, 1280)).toMatchObject({
    src: optimized(640),
    srcSet: `${optimized(640)} 1x, ${optimized(1280)} 2x`,
  });
  expect(resizedPhoto(stored, 320)).toMatchObject({ src: optimized(320), srcSet: undefined });
  // Not in this deployment's storage: another deployment's, or the listing site's own photo.
  expect(resizedPhoto("https://other-deer-456.convex.cloud/api/storage/0a1b", 640)).toEqual({
    src: "https://other-deer-456.convex.cloud/api/storage/0a1b",
  });
  expect(resizedPhoto("https://img.example/1.jpg", 640)).toEqual({ src: "https://img.example/1.jpg" });
});

test("dev builds load the original", () => {
  vi.stubEnv("PROD", false);
  vi.stubEnv("CONVEX_URL", "https://happy-otter-123.convex.cloud");
  expect(resizedPhoto(stored, 640, 1280)).toEqual({ src: stored });
});
