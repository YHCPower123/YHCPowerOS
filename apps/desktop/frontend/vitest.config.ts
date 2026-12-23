import {fileURLToPath,URL} from "node:url";
import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";

export default defineConfig({
  plugins: [vue()],
  ...(process.env.YHC_DESKTOP_VITE_CACHE_DIR ? {cacheDir:process.env.YHC_DESKTOP_VITE_CACHE_DIR} : {}),
  resolve: {alias:[{find:/^vue$/,replacement:fileURLToPath(new URL("./node_modules/vue/dist/vue.runtime.esm-bundler.js",import.meta.url))}]},
  test: { environment: "jsdom", exclude: ["tests/e2e/**", "node_modules/**"] },
});
