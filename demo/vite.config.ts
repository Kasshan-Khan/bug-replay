import { defineConfig } from "vite";

/**
 * The demo shop: an ordinary website that uses Bug Replay through the script tag.
 *
 * In development it has its own address, as a customer's website would. The public demo serves
 * the built shop itself, under /shop/, and fills in the visitor's key (server/routes/demo.ts).
 */
export default defineConfig(({ command }) => ({
  root: import.meta.dirname,
  cacheDir: "../node_modules/.vite/shop",
  base: command === "build" ? "/shop/" : "/",
  // Not minified, to keep the stack trace readable. There is no source map support yet.
  build: { outDir: "../dist/shop", emptyOutDir: true, target: "es2022", minify: false },
  server: { port: Number(process.env.SHOP_PORT ?? 5180), strictPort: true },
  plugins: [
    {
      name: "bug-replay-host",
      transformIndexHtml: {
        order: "pre",
        handler(html, { originalUrl = "/" }) {
          if (command === "build") return html.replaceAll("%BUG_REPLAY_HOST%", "");
          // Where the shop loads the recorder from, and where its reports go.
          const host = process.env.BUG_REPLAY_HOST ?? "http://localhost:5181";
          // Open /?key=pk_... to report to one of your own projects.
          const key = new URL(originalUrl, "http://shop").searchParams.get("key") ?? "";
          return html
            .replaceAll("%BUG_REPLAY_HOST%", host)
            .replaceAll("%BUG_REPLAY_KEY%", /^pk_\w+$/.test(key) ? key : "pk_demo_shop");
        },
      },
    },
  ],
}));
