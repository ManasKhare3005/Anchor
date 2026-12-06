import { defineConfig } from "@playwright/test";

/** Live websites, opt-in only (`npm run test:live`). See e2e/live.spec.ts. */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "live.spec.ts",
  retries: 0,
  workers: 1,
  reporter: [["list"]],
});
