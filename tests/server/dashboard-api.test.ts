import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProject, makeReport, send, signUp, startTestServer, type TestServer } from "./support.ts";

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer("dashboard");
});
afterAll(() => server.close());

const post = (url: string, payload: object) => server.app.inject({ method: "POST", url, payload });

describe("accounts", () => {
  it("signs in with the right password only, whatever the case of the email address", async () => {
    await post("/api/auth/signup", { email: "Ada@Example.test", password: "correct horse battery" });
    const login = (email: string, password: string) => post("/api/auth/login", { email, password });
    expect((await login("ada@example.TEST", "correct horse battery")).statusCode).toBe(200);

    const wrongPassword = await login("ada@example.test", "wrong horse battery");
    const unknownUser = await login("nobody@example.test", "correct horse battery");
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownUser.json()).toEqual(wrongPassword.json());

    expect((await post("/api/auth/signup", { email: "ada@example.test", password: "another password" })).statusCode).toBe(409);
    expect((await post("/api/auth/signup", { email: "bob@example.test", password: "short" })).statusCode).toBe(400);
  });

  it("ends the session on the server when signing out", async () => {
    const user = await signUp(server.app);
    expect((await user.request("GET", "/api/me")).json()).toEqual({ email: user.email });
    await user.request("POST", "/api/auth/logout");
    expect((await user.request("GET", "/api/me")).statusCode).toBe(401);
  });

  it("stores neither passwords nor session tokens", async () => {
    const user = await signUp(server.app);
    const { rows } = await server.db.query(
      `select password_hash, encode(token_hash, 'escape') as token from users join sessions on user_id = users.id
       where email = $1`,
      [user.email],
    );
    expect(rows[0].password_hash).toMatch(/^scrypt\$/);
    expect(JSON.stringify(rows)).not.toContain(user.session);
  });

  it("does not let scripts or other websites use the session cookie", async () => {
    const response = await post("/api/auth/signup", { email: "cookie@example.test", password: "correct horse battery" });
    expect(response.cookies[0]).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    const user = await signUp(server.app);
    const forged = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      cookies: { session: user.session },
      headers: { "content-type": "text/plain" },
      payload: '{"name":"forged"}',
    });
    expect(forged.statusCode).toBe(415);
  });
});

it("hides everything from visitors and from other users", async () => {
  const owner = await signUp(server.app);
  const stranger = await signUp(server.app);
  const project = await createProject(owner);
  const report = makeReport();
  await send(server.app, project.publicKey, report);
  const issue = (await owner.request("GET", `/api/projects/${project.id}/issues`)).json().issues[0];

  const requests: [InjectOptions["method"], string, object?][] = [
    ["GET", `/api/projects/${project.id}/issues`],
    ["PATCH", `/api/projects/${project.id}`, { allowedOrigins: [] }],
    ["GET", `/api/issues/${issue.id}`],
    ["PATCH", `/api/issues/${issue.id}`, { status: "resolved" }],
    ["GET", `/api/reports/${report.id}`],
    ["GET", `/api/reports/${report.id}/recording`],
  ];
  for (const [method, url, body] of requests) {
    const name = `${method} ${url}`;
    expect((await owner.request(method, url, body)).statusCode, `owner: ${name}`).toBe(200);
    expect((await stranger.request(method, url, body)).statusCode, `stranger: ${name}`).toBe(404);
    expect((await server.app.inject({ method, url, payload: body })).statusCode, `visitor: ${name}`).toBe(401);
  }
  expect((await stranger.request("GET", "/api/projects")).json()).toEqual([]);
});

it("deletes an issue or a project for good, but only for its owner", async () => {
  const owner = await signUp(server.app);
  const stranger = await signUp(server.app);
  const project = await createProject(owner);
  const [first, second] = [makeReport("First"), makeReport("Second")];
  for (const report of [first, second]) await send(server.app, project.publicKey, report);
  const { issueId } = (await owner.request("GET", `/api/reports/${first.id}`)).json();
  const statusOf = async (user: typeof owner, method: "GET" | "DELETE", url: string) =>
    (await user.request(method, url)).statusCode;
  const recordings = async () => (await server.db.query("select id from reports where id = any($1)", [[first.id, second.id]])).rows;

  for (const url of [`/api/issues/${issueId}`, `/api/projects/${project.id}`]) {
    expect(await statusOf(stranger, "DELETE", url)).toBe(404);
    expect((await server.app.inject({ method: "DELETE", url })).statusCode).toBe(401);
  }
  expect(await recordings()).toHaveLength(2);

  expect((await owner.request("DELETE", `/api/issues/${issueId}`)).json()).toEqual({ projectId: project.id });
  expect(await statusOf(owner, "GET", `/api/issues/${issueId}`)).toBe(404);
  expect(await recordings()).toEqual([{ id: second.id }]);

  expect(await statusOf(owner, "DELETE", `/api/projects/${project.id}`)).toBe(204);
  expect(await recordings()).toEqual([]);
  expect((await send(server.app, project.publicKey, makeReport())).statusCode).toBe(404);
});

it("can close sign-up without locking out those who have an account", async () => {
  const closed = await startTestServer("closed", { SIGNUP: "false" });
  try {
    const payload = { email: "ada@example.test", password: "correct horse battery" };
    const status = async (action: string) =>
      (await closed.app.inject({ method: "POST", url: `/api/auth/${action}`, payload })).statusCode;
    expect((await closed.app.inject({ method: "GET", url: "/api/settings" })).json()).toEqual({ demo: false, signup: false });
    expect(await status("signup")).toBe(404);
    expect(await status("login")).toBe(401);
  } finally {
    await closed.close();
  }
});

it("lets nobody else keep a copy of private answers", async () => {
  const user = await signUp(server.app);
  const { headers } = await user.request("GET", "/api/me");
  expect(headers).toMatchObject({ "cache-control": "no-store", "x-content-type-options": "nosniff" });
});

it("pages through issues without gaps or repeats, even when a bug happens again in between", async () => {
  const user = await signUp(server.app);
  const project = await createProject(user);
  // Letters, because numbers in messages do not make a different bug.
  const names = Array.from({ length: 60 }, (_, i) => `Error ${String.fromCharCode(97 + (i % 26)).repeat(1 + Math.floor(i / 26))}`);
  for (const name of names) await send(server.app, project.publicKey, makeReport(name));

  const seen: string[] = [];
  let next: string | null = null;
  do {
    const query: string = next ? `?before=${next}` : "";
    const page = (await user.request("GET", `/api/projects/${project.id}/issues${query}`)).json();
    seen.push(...page.issues.map((issue: { title: string }) => issue.title));
    next = page.next;
    await send(server.app, project.publicKey, makeReport(seen.at(-1))); // The very issue the next page starts after.
  } while (next);
  expect(seen).toEqual(names.toReversed());
});

it("answers unknown addresses and bad input without details", async () => {
  const user = await signUp(server.app);
  expect((await user.request("GET", "/api/nope")).json()).toEqual({ message: "Not found." });
  expect((await user.request("GET", "/api/issues/1%20or%201=1")).statusCode).toBe(400);
  expect((await user.request("GET", "/api/issues/999999999999999999")).statusCode).toBe(404);
});
