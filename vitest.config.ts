import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // As in vite.config.ts, for tests that render the app's components.
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    // convex-test runs functions in the same edge runtime Convex uses.
    environment: "edge-runtime",
    server: { deps: { inline: ["convex-test"] } },
    // .design/ links back to the code for the fixture deployment.
    exclude: ["**/node_modules/**", ".design/**", "dist/**"],
  },
});
