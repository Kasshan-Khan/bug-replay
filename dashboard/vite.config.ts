import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = "http://localhost:5182";

export default defineConfig({
  root: import.meta.dirname,
  // Not shared with the shop. They start at the same time, and would delete each other's files.
  cacheDir: "../node_modules/.vite/dashboard",
  plugins: [react()],
  build: { outDir: "../dist/dashboard", emptyOutDir: true, target: "es2022" },
  server: { port: 5181, strictPort: true, proxy: { "/api": server, "/bug-replay.js": server } },
});
