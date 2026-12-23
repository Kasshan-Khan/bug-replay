import { defineConfig } from "vitest/config";

// The random DOM test and password hashing are slow on a busy machine.
const timeouts = { testTimeout: 30_000, hookTimeout: 30_000 };

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", environment: "jsdom", include: ["tests/unit/**/*.test.ts"], ...timeouts } },
      // Needs the development database: `npm run db`.
      { test: { name: "server", environment: "node", include: ["tests/server/**/*.test.ts"], ...timeouts } },
    ],
  },
});
