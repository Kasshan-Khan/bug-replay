import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, it } from "vitest";

// Vercel's Node.js cannot require() an ES module, which any other current version can. Two small packages deep in the
// dependencies have become ES modules only, so "overrides" in package.json holds them back.
it("starts where require() cannot load ES modules", async () => {
  const load = 'await import("./server/app.ts"); console.log("loaded");';
  const args = ["--no-experimental-require-module", "--input-type=module", "--eval", load];
  expect((await promisify(execFile)(process.execPath, args)).stdout).toBe("loaded\n");
});
