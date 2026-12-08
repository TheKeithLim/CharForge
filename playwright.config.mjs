import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  timeout: 60_000,
  fullyParallel: true,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: "http://127.0.0.1:4173/",
    browserName: "chromium",
    trace: "off",
    // Cloud sessions ship a Chromium outside Playwright's cache.
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
  webServer: {
    command: "node tests/serve.mjs",
    env: { PORT: "4173" },
    url: "http://127.0.0.1:4173/",
    reuseExistingServer: !process.env.CI,
  },
});
