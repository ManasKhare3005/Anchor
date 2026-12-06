import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  // Live websites are opt-in (`npm run test:live`): they need the network and change daily.
  testIgnore: "live.spec.ts",
  timeout: 30_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
});
