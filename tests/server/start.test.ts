import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { startTestServer } from "./support.ts";

/** What Vercel does with index.ts: it takes the server away when listen() is called, and starts it later by itself. */
const LAUNCH = `
  import http from "node:http";
  const { listen } = http.Server.prototype;
  const taken = new Promise((resolve) => {
    http.Server.prototype.listen = function () {
      http.Server.prototype.listen = listen;
      resolve(this);
      return this;
    };
  });
  await import("./index.ts");
  const server = await taken;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { status } = await fetch("http://127.0.0.1:" + server.address().port + "/api/health");
  console.log("health", status);
  process.exit();
`;

it("starts on Vercel", async () => {
  const { db, close } = await startTestServer("start");
  const env = { ...process.env, VERCEL: "1", DATABASE_URL: db.options.connectionString };
  await close();
  // Vercel's Node.js cannot require() an ES module. "overrides" in package.json holds back two packages that are one.
  const args = ["--no-experimental-require-module", "--input-type=module", "--eval", LAUNCH];
  const { stdout } = await promisify(execFile)(process.execPath, args, { env, timeout: 20_000 });
  expect(stdout).toContain("health 200");
});
