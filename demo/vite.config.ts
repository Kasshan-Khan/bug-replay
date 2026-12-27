import { defineConfig } from "vite";

/** Where the shop loads the recorder from, and where its reports go. */
const host = process.env.BUG_REPLAY_HOST ?? "http://localhost:5181";

/** The demo shop: an ordinary website on its own address that uses Bug Replay through the script tag. */
export default defineConfig({
  root: import.meta.dirname,
  server: { port: Number(process.env.SHOP_PORT ?? 5180), strictPort: true },
  plugins: [
    {
      name: "bug-replay-host",
      transformIndexHtml: {
        order: "pre",
        handler(html, { originalUrl = "/" }) {
          // Open /?key=pk_... to report to one of your own projects.
          const key = new URL(originalUrl, "http://shop").searchParams.get("key") ?? "";
          return html
            .replaceAll("%BUG_REPLAY_HOST%", host)
            .replaceAll("%BUG_REPLAY_KEY%", /^pk_\w+$/.test(key) ? key : "pk_demo_shop");
        },
      },
    },
  ],
});
