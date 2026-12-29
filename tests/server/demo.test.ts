import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../server/config.ts";
import { MAX_GUESTS } from "../../server/routes/demo.ts";
import { createProject, makeReport, send, signUp, startTestServer, type TestServer } from "./support.ts";

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer("demo", { DEMO: "true" });
});
afterAll(() => server.close());

async function newGuest() {
  const response = await server.app.inject({ method: "POST", url: "/api/demo" });
  const cookie = response.cookies.find(({ name }) => name === "session")!;
  const request = (method: InjectOptions["method"], url: string, payload?: object) =>
    server.app.inject({ method, url, payload, cookies: { session: cookie.value } });
  const [project] = (await request("GET", "/api/projects")).json();
  return { cookie, request, project: project as { id: string; publicKey: string } };
}

describe("the public demo", () => {
  it("gives every visitor an account that others cannot look into", async () => {
    const [ada, bob] = [await newGuest(), await newGuest()];
    const report = makeReport();
    expect((await send(server.app, ada.project.publicKey, report)).statusCode).toBe(202);
    expect((await ada.request("GET", "/api/me")).json()).toEqual({ email: null });
    expect((await ada.request("GET", `/api/reports/${report.id}/recording`)).statusCode).toBe(200);
    expect((await bob.request("GET", `/api/reports/${report.id}/recording`)).statusCode).toBe(404);
    expect((await bob.request("GET", `/api/projects/${ada.project.id}/issues`)).statusCode).toBe(404);
  });

  it("keeps the account when a guest starts the demo again", async () => {
    const guest = await newGuest();
    const again = await guest.request("POST", "/api/demo");
    expect(again.statusCode).toBe(204);
    expect(again.cookies).toEqual([]);
  });

  it("deletes guests and their recordings after a day", async () => {
    const guest = await newGuest();
    expect(guest.cookie.maxAge).toBe(24 * 60 * 60);
    const report = makeReport();
    await send(server.app, guest.project.publicKey, report);
    const stored = async () => (await server.db.query("select 1 from reports where id = $1", [report.id])).rowCount;
    await newGuest();
    expect(await stored()).toBe(1);

    await server.db.query(
      "update users set expires_at = now() where id = (select owner_id from projects where public_key = $1)",
      [guest.project.publicKey],
    );
    expect((await server.app.inject({ method: "GET", url: "/api/clean-up" })).statusCode).toBe(204);
    expect(await stored()).toBe(0);
    expect((await guest.request("GET", "/api/me")).statusCode).toBe(401);
  });

  it("keeps the newest guests", async () => {
    const { email, request } = await signUp(server.app);
    const oldest = await newGuest();
    const second = await newGuest();
    for (let i = 0; i < MAX_GUESTS - 1; i++) await server.app.inject({ method: "POST", url: "/api/demo" });
    expect((await oldest.request("GET", "/api/me")).statusCode).toBe(401);
    expect((await second.request("GET", "/api/me")).statusCode).toBe(200);
    const { rows } = await server.db.query("select count(*)::int as total from users where expires_at is not null");
    expect(rows[0].total).toBe(MAX_GUESTS);
    expect((await request("GET", "/api/me")).json()).toEqual({ email }); // Accounts are never pushed out.
  });

  it("limits what one guest can store", async () => {
    const { project, request } = await newGuest();
    expect((await request("POST", "/api/projects", { name: "Second" })).statusCode).toBe(403);
    expect((await request("DELETE", `/api/projects/${project.id}`)).statusCode).toBe(403);
    expect((await send(server.app, project.publicKey, Buffer.alloc(1_000_001, " "))).statusCode).toBe(413);
    for (let i = 0; i < 30; i++) {
      const report = makeReport(`Error in ${"abcdefghijklmnopqrstuvwxyz1234"[i]}`);
      expect((await send(server.app, project.publicKey, report)).statusCode).toBe(202);
    }
    expect((await send(server.app, project.publicKey, makeReport())).statusCode).toBe(403);
  });

  it("has room for a few large websites, even when their reports arrive together", async () => {
    const { project, request } = await newGuest();
    const sendLarge = () => {
      const [snapshot, , error] = makeReport().events;
      const text = randomBytes(450_000).toString("hex"); // Compresses to about 500 kB.
      const large = { ...snapshot, root: { k: "el", id: 1, tag: "html", attrs: { text }, children: [] } };
      return send(server.app, project.publicKey, gzipSync(JSON.stringify({ ...makeReport(), events: [large, error] })));
    };
    const responses = await Promise.all(Array.from({ length: 8 }, sendLarge));
    const accepted = responses.filter(({ statusCode }) => statusCode === 202).length;
    expect(accepted).toBeGreaterThanOrEqual(4);
    expect(accepted).toBeLessThanOrEqual(6);
    const refused = responses.find(({ statusCode }) => statusCode !== 202)!;
    expect(refused.json()).toEqual({ message: "This account is full. Delete an issue to make room." });

    const { issues } = (await request("GET", `/api/projects/${project.id}/issues`)).json();
    await request("DELETE", `/api/issues/${issues[0].id}`);
    expect((await sendLarge()).statusCode).toBe(202);
  });

  it("does not limit real accounts, which share the server with the guests", async () => {
    const user = await signUp(server.app);
    const projects = [await createProject(user, "First"), await createProject(user, "Second")];
    const tooLargeForGuests = Buffer.alloc(1_000_001, " "); // Not a report, so 400 means that its size was fine.
    expect((await send(server.app, projects[1]!.publicKey, tooLargeForGuests)).statusCode).toBe(400);
    for (let i = 0; i < 31; i++) {
      expect((await send(server.app, projects[0]!.publicKey, makeReport())).statusCode).toBe(202);
    }
    expect((await user.request("DELETE", `/api/projects/${projects[1]!.id}`)).statusCode).toBe(204);
  });

  it("keeps the shop out of the projects of real accounts", async () => {
    const user = await signUp(server.app);
    await createProject(user);
    expect((await user.request("GET", "/shop/")).headers.location).toBe("/");
    expect((await user.request("POST", "/api/demo")).statusCode).toBe(409);
    expect((await user.request("GET", "/api/me")).json()).toEqual({ email: user.email });
  });

  it("needs an email address and a password for everyone but guests", async () => {
    await expect(server.db.query("insert into users (email) values ('ada@example.test')")).rejects.toThrow(/anonymous/);
  });

  it("sends visitors without an account to the start page", async () => {
    const response = await server.app.inject({ method: "GET", url: "/shop/" });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe("/demo");
  });
});

it("is on by default on Vercel only", () => {
  const demo = (env: NodeJS.ProcessEnv) => loadConfig({ DATABASE_URL: "postgres://localhost/x", ...env }).demo;
  expect([demo({ VERCEL: "1" }), demo({ VERCEL: "1", DEMO: "false" }), demo({ DEMO: "true" }), demo({})]).toEqual([
    true,
    false,
    true,
    false,
  ]);
});

it("is off by default", async () => {
  const normal = await startTestServer("no_demo");
  expect((await normal.app.inject({ method: "GET", url: "/api/settings" })).json()).toEqual({ demo: false, signup: true });
  expect((await normal.app.inject({ method: "POST", url: "/api/demo" })).statusCode).toBe(404);
  await signUp(normal.app);
  await normal.close();
});
