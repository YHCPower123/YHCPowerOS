import { fileURLToPath, URL } from "node:url";

import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL("../..", import.meta.url)),
  plugins: [vue()],
  test: {
    environment: "jsdom",
    include: [
      "packages/ui-components/src/**/*.test.ts",
      "apps/admin-web/src/**/*.test.ts",
    ],
  },
});
