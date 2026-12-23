import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

import platform3d from "./platform3d";

// The local preview (scripts/local/web-preview-api.py) recognises the admin page by its own address,
// so its host name is passed on unchanged.
const preview = process.env.YHC_ADMIN_API;
const api = preview ? { target: preview, changeOrigin: false } : "http://localhost:8000";

export default defineConfig({
  plugins: [vue(), platform3d()],
  server: { proxy: { "/api": api, "/health": api, "/version": api } },
});
