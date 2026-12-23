import { defineConfig } from "vite";

/** Bundles the recorder into the single script a website includes. */
export default defineConfig({
  publicDir: false,
  build: {
    target: "es2022",
    outDir: "dist/recorder",
    lib: {
      entry: "src/recorder/script.ts",
      name: "BugReplay",
      formats: ["iife"],
      fileName: () => "bug-replay.js",
    },
  },
});
