import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanUp } from "../../server/clean-up.ts";
import { ISSUES_PER_PROJECT, RECORDINGS_PER_ISSUE } from "../../server/routes/ingest.ts";
import type { SnapshotEvent } from "../../src/shared/events.ts";
import { createProject, makeReport, send, signUp, startTestServer, type TestServer } from "./support.ts";

let server: TestServer;
let user: Awaited<ReturnType<typeof signUp>>;
let project: { id: string; publicKey: string };

beforeAll(async () => {
  server = await startTestServer("ingest");
});
afterAll(() => server.close());
beforeEach(async () => {
  user = await signUp(server.app);
  project = await createProject(user);
});

const issues = async (status = "open") =>
  (await user.request("GET", `/api/projects/${project.id}/issues?status=${status}`)).json().issues;
const issueDetails = async () => (await user.request("GET", `/api/issues/${(await issues())[0].id}`)).json();

describe("receiving reports", () => {
  it("stores a report that can be read back unchanged", async () => {
    const report = makeReport();
    expect((await send(server.app, project.publicKey, report)).statusCode).toBe(202);

    const details = await issueDetails();
    expect(details).toMatchObject({ title: "TypeError: x is undefined", culprit: "pay in /a.js", reportCount: 1 });
    expect(details.reports).toMatchObject([{ id: report.id, url: report.url, durationMs: 120 }]);
    const recording = await user.request("GET", `/api/reports/${report.id}/recording`);
    expect(recording.headers["content-encoding"]).toBe("gzip");
    expect(JSON.parse(gunzipSync(recording.rawPayload).toString())).toEqual(report);
  });

  it("makes one issue when many users hit a new bug at the same moment", async () => {
    const responses = await Promise.all(Array.from({ length: 60 }, () => send(server.app, project.publicKey, makeReport())));
    expect(new Set(responses.map((response) => response.statusCode))).toEqual(new Set([202]));
    expect(await issues()).toHaveLength(1);
    const details = await issueDetails();
    expect(details.reportCount).toBe(60);
    expect(details.reports).toHaveLength(RECORDINGS_PER_ISSUE);
  });

  it("keeps the newest recordings", async () => {
    const reports = Array.from({ length: RECORDINGS_PER_ISSUE + 3 }, () => makeReport());
    for (const report of reports) await send(server.app, project.publicKey, report);
    const kept = (await issueDetails()).reports.map((report: { id: string }) => report.id);
    expect(kept).toEqual(reports.slice(3).reverse().map((report) => report.id));
  });

  it("makes room for a new bug by deleting the one that has been quiet the longest", async () => {
    await server.db.query(
      `insert into issues (project_id, fingerprint, title, culprit, last_seen)
       select $1, n, 'Bug ' || n, '', now() - n * interval '1 minute' from generate_series(1, $2::int) as n`,
      [project.id, ISSUES_PER_PROJECT],
    );
    await send(server.app, project.publicKey, makeReport());
    const { rows } = await server.db.query(
      "select count(*)::int as total, bool_or(title = 'Bug ' || $2::int) as oldest from issues where project_id = $1",
      [project.id, ISSUES_PER_PROJECT],
    );
    expect(rows[0]).toEqual({ total: ISSUES_PER_PROJECT, oldest: false });
  });

  it("deletes recordings after some time, and bugs that have not been back since", async () => {
    const [old, quiet, recent] = [makeReport("Rare"), makeReport("Fixed"), makeReport("Rare")];
    for (const report of [old, quiet]) await send(server.app, project.publicKey, report);
    await server.db.query("update reports set received_at = now() - interval '31 days' where id = any($1)", [[old.id, quiet.id]]);
    await server.db.query("update issues set last_seen = now() - interval '31 days' where project_id = $1", [project.id]);
    await send(server.app, project.publicKey, recent);

    await cleanUp(server.db, { retentionDays: 32 });
    expect(await issues()).toHaveLength(2);
    await cleanUp(server.db, { retentionDays: 30 });
    expect(await issues()).toMatchObject([{ title: "Rare", reportCount: 2 }]);
    expect((await issueDetails()).reports).toMatchObject([{ id: recent.id }]);
  });

  it("counts a report once, however often it arrives", async () => {
    const report = makeReport();
    const copies = await Promise.all(Array.from({ length: 10 }, () => send(server.app, project.publicKey, report)));
    copies.push(await send(server.app, project.publicKey, report));
    expect(new Set(copies.map((response) => response.statusCode))).toEqual(new Set([202]));
    expect((await issueDetails()).reportCount).toBe(1);
  });

  it("does not create an empty issue when a known id comes back with another error", async () => {
    const report = makeReport();
    await send(server.app, project.publicKey, report);
    await send(server.app, project.publicKey, { ...makeReport("Something else"), id: report.id });
    expect(await issues()).toHaveLength(1);
  });

  it("reopens a resolved issue when the bug comes back", async () => {
    await send(server.app, project.publicKey, makeReport());
    const { id } = (await issues())[0];
    await user.request("PATCH", `/api/issues/${id}`, { status: "resolved" });
    expect(await issues()).toHaveLength(0);
    expect(await issues("resolved")).toHaveLength(1);

    await send(server.app, project.publicKey, makeReport());
    expect(await issues()).toMatchObject([{ id, status: "open", reportCount: 2, reopenedAt: expect.any(String) }]);
  });

  it("rejects bad reports, unknown keys and websites that are not allowed", async () => {
    const statusOf = async (...args: Parameters<typeof send> extends [unknown, ...infer Rest] ? Rest : never) =>
      (await send(server.app, ...args)).statusCode;
    expect(await statusOf(project.publicKey, { nope: true })).toBe(400);
    expect(await statusOf("pk_unknown", makeReport())).toBe(404);
    expect(await statusOf(project.publicKey, Buffer.alloc(3 * 1024 * 1024, " "))).toBe(413);

    const allowedOrigins = ["https://Shop.example:443"];
    const updated = await user.request("PATCH", `/api/projects/${project.id}`, { allowedOrigins });
    expect(updated.json().allowedOrigins).toEqual(["https://shop.example"]);
    expect(await statusOf(project.publicKey, makeReport())).toBe(403);
    expect(await statusOf(project.publicKey, makeReport(), { origin: "https://evil.example" })).toBe(403);
    expect(await statusOf(project.publicKey, makeReport(), { origin: "https://shop.example" })).toBe(202);
  });
});

it("limits how many reports one address can send", async () => {
  const limited = await startTestServer("limits", { INGEST_LIMIT: "3" });
  try {
    const { publicKey } = await createProject(await signUp(limited.app));
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await send(limited.app, publicKey, makeReport())).statusCode);
    expect(codes).toEqual([202, 202, 202, 429, 429]);
  } finally {
    await limited.close();
  }
});

/** Takes up about 150 kB, because random data does not compress. */
function makeLargeReport() {
  const [snapshot, click, error] = makeReport().events;
  const attrs = { text: randomBytes(150_000).toString("base64") };
  const root = { k: "el" as const, id: 1, tag: "html", attrs, children: [] };
  return makeReport(undefined, { events: [{ ...snapshot, root } as SnapshotEvent, click!, error!] });
}

it("limits what one account can store, but not the others", async () => {
  const small = await startTestServer("account_storage", { ACCOUNT_MB: "0.5" });
  try {
    const [ada, bob] = [await signUp(small.app), await signUp(small.app)];
    const projects = [await createProject(ada, "First"), await createProject(ada, "Second")];
    // At the same moment and to two projects, neither of which may be a way around the limit.
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, i) => send(small.app, projects[i % 2]!.publicKey, makeLargeReport())),
    );
    expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([202, 202, 202, 403, 403, 403, 403, 403]);
    expect(answers.find(({ statusCode }) => statusCode === 403)!.json().message).toMatch(/account is full/);

    const { used, limit, serverFull } = (await ada.request("GET", "/api/storage")).json();
    expect(limit).toBe(500_000);
    expect(used / limit).toBeGreaterThan(0.8);
    expect(serverFull).toBe(false);
    expect((await bob.request("GET", "/api/storage")).json().used).toBe(0);
    expect((await send(small.app, (await createProject(bob)).publicKey, makeLargeReport())).statusCode).toBe(202);

    await ada.request("DELETE", `/api/projects/${projects[0]!.id}`);
    expect((await send(small.app, projects[1]!.publicKey, makeLargeReport())).statusCode).toBe(202);
  } finally {
    await small.close();
  }
});

it("only stops recording when the database is full, so that nobody is locked out", async () => {
  const full = await startTestServer("total_storage", { STORAGE_MB: "0.1" });
  try {
    const user = await signUp(full.app);
    const { publicKey } = await createProject(user);
    expect((await send(full.app, publicKey, makeLargeReport())).statusCode).toBe(202);
    expect((await send(full.app, publicKey, makeReport())).statusCode).toBe(503); // The recorder tries again later.
    expect((await user.request("GET", "/api/storage")).json().serverFull).toBe(true);
    expect((await (await signUp(full.app)).request("GET", "/api/projects")).statusCode).toBe(200);
  } finally {
    await full.close();
  }
});

it("cannot be tricked about the address behind a proxy", async () => {
  const proxied = await startTestServer("proxied", { INGEST_LIMIT: "1", TRUST_PROXY: "true" });
  try {
    const { publicKey } = await createProject(await signUp(proxied.app));
    // Proxies add the real address at the end of whatever the visitor sent.
    const statusFor = async (forwarded: string) =>
      (await send(proxied.app, publicKey, makeReport(), { "x-forwarded-for": forwarded })).statusCode;
    expect(await statusFor("1.1.1.1, 203.0.113.7")).toBe(202);
    expect(await statusFor("2.2.2.2, 203.0.113.7")).toBe(429);
    expect(await statusFor("203.0.113.8")).toBe(202);
  } finally {
    await proxied.close();
  }
});
