import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  use: { baseURL: "http://127.0.0.1:18133", browserName: "chromium" },
  webServer: {
    command: "pnpm exec vite --configLoader runner --host 127.0.0.1 --port 18133",
    url: "http://127.0.0.1:18133",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
