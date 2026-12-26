import { randomBytes } from "node:crypto";
import type { FastifyInstance, InjectOptions } from "fastify";
import { buildApp } from "../../server/app.ts";
import { DEVELOPMENT_DATABASE_URL, loadConfig } from "../../server/config.ts";
import { connect, migrate, type Database } from "../../server/database.ts";
import type { Report } from "../../src/shared/events.ts";

export interface TestServer {
  app: FastifyInstance;
  db: Database;
  close(): Promise<void>;
}

/** A server with its own empty database, so test files can run side by side. */
export async function startTestServer(name: string, env: NodeJS.ProcessEnv = {}): Promise<TestServer> {
  const url = new URL(process.env.TEST_DATABASE_URL ?? DEVELOPMENT_DATABASE_URL);
  const admin = connect(url.href);
  const database = `bug_replay_test_${name}`;
  await admin.query(`drop database if exists ${database} with (force)`);
  await admin.query(`create database ${database}`);
  await admin.end();

  url.pathname = `/${database}`;
  const db = connect(url.href);
  await migrate(db);
  const config = loadConfig({ DATABASE_URL: url.href, INGEST_LIMIT: "100000", AUTH_LIMIT: "100000", ...env });
  const app = await buildApp({ db, config });
  return {
    app,
    db,
    async close() {
      await app.close();
      await db.end();
    },
  };
}

export async function signUp(app: FastifyInstance, email = `${randomBytes(6).toString("hex")}@example.test`) {
  const payload = { email, password: "correct horse battery" };
  const response = await app.inject({ method: "POST", url: "/api/auth/signup", payload });
  const session = response.cookies.find((cookie) => cookie.name === "session")!.value;
  const request = (method: InjectOptions["method"], url: string, body?: object) =>
    app.inject({ method, url, payload: body, cookies: { session } });
  return { email, session, request };
}

export async function createProject(user: Awaited<ReturnType<typeof signUp>>, name = "Shop") {
  return (await user.request("POST", "/api/projects", { name })).json<{ id: string; publicKey: string }>();
}

export function makeReport(message = "Uncaught TypeError: x is undefined", changes: Partial<Report> = {}): Report {
  return {
    version: 1,
    id: randomBytes(12).toString("hex"),
    url: "https://shop.example/cart",
    startedAt: Date.now() - 5_000,
    userAgent: "Test browser",
    events: [
      {
        type: "snapshot",
        t: 0,
        root: { k: "el", id: 1, tag: "html", attrs: {}, children: [] },
        viewport: [800, 600],
        scroll: [0, 0],
      },
      { type: "click", t: 100, x: 1, y: 1, label: 'button "Pay"' },
      { type: "error", t: 120, source: "error", message, stack: "TypeError\n    at pay (https://shop.example/a.js:1:2)" },
    ],
    ...changes,
  };
}

export function send(app: FastifyInstance, key: string, report: unknown, headers: Record<string, string> = {}) {
  const payload = Buffer.isBuffer(report) ? report : Buffer.from(JSON.stringify(report));
  return app.inject({ method: "POST", url: `/api/ingest/${key}`, payload, headers });
}
