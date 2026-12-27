import { defineConfig } from "@playwright/test";

/** Not the development ports, so the tests can never end up talking to the development database. */
export const SERVER = "http://localhost:5192";
export const DEMO_SERVER = "http://localhost:5193";
export const SHOP = "http://localhost:5190";

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  use: { baseURL: SERVER, browserName: "chromium" },
  webServer: [
    { command: "npm run build && node tests/e2e/server.ts", url: `${SERVER}/api/health` },
    { command: "npm run dev:shop", url: SHOP, env: { SHOP_PORT: "5190", BUG_REPLAY_HOST: SERVER } },
  ],
});
