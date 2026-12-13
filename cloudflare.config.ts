import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "openaimcp-cnb",
    entrypoint: "./src/index.mjs",
    compatibilityDate: "2026-11-01",
    compatibilityFlags: ["nodejs_compat"],
  },
});
