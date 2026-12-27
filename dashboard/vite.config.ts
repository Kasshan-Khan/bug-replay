import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = "http://localhost:5182";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: "../dist/dashboard", emptyOutDir: true, target: "es2022" },
  server: { port: 5181, strictPort: true, proxy: { "/api": server, "/bug-replay.js": server } },
});
