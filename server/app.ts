import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import serveStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { cleanUp } from "./clean-up.ts";
import type { Config } from "./config.ts";
import type { Database } from "./database.ts";
import { authRoutes } from "./routes/auth.ts";
import { demoRoutes } from "./routes/demo.ts";
import { ingestRoutes } from "./routes/ingest.ts";
import { issueRoutes } from "./routes/issues.ts";
import { projectRoutes } from "./routes/projects.ts";

// Written this way, Vercel notices that the server needs these files.
const DIST = fileURLToPath(new URL("../dist/", import.meta.url));

// The replay frame inherits this policy, so it has to allow images, fonts and styles from
// the recorded sites.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "connect-src 'self'",
  "img-src * data: blob:",
  "media-src *",
  "font-src * data:",
  "style-src * 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** Vercel keeps these files close to visitors until the next deployment. Its server may be asleep and slow to answer. */
const KEEP_ON_VERCEL = { "vercel-cdn-cache-control": "max-age=31536000" };

export async function buildApp(options: { db: Database; config: Config; log?: boolean }): Promise<FastifyInstance> {
  const { db, config, log = false } = options;
  const app = Fastify({
    logger: log && { level: "info" },
    trustProxy: config.trustProxy,
    requestTimeout: 60_000, // Slow senders would otherwise hold their connection forever.
  });

  // Only JSON, which a form on another site cannot send (CSRF).
  app.removeContentTypeParser("text/plain");
  app.decorateRequest("userId", "");
  app.decorateRequest("isGuest", false);

  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    const statusCode = error.statusCode ?? 500;
    if (statusCode >= 500) request.log.error(error);
    return reply.code(statusCode).send({ message: statusCode >= 500 ? "Something went wrong." : error.message });
  });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("x-content-type-options", "nosniff");
    if (request.url.startsWith("/api/")) reply.header("cache-control", "no-store");
  });

  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  app.get("/api/health", async () => {
    await db.query("select 1");
    return { ok: true };
  });
  app.get("/api/settings", async () => ({ demo: config.demo, signup: config.signup }));
  // For the cron job in vercel.json. It only deletes what has expired, so it does not matter who calls it.
  app.get(
    "/api/clean-up",
    { config: { rateLimit: { max: config.limits.auth, timeWindow: "1 minute" } } },
    async (_request, reply) => {
      await cleanUp(db, config);
      return reply.code(204).send();
    },
  );
  await app.register(ingestRoutes, { db, config });
  await app.register(authRoutes, { db, config });
  if (config.demo) await app.register(demoRoutes, { db, config });
  await app.register(projectRoutes, { db });
  await app.register(issueRoutes, { db });
  await registerFiles(app);
  return app;
}

async function registerFiles(app: FastifyInstance): Promise<void> {
  const dashboard = resolve(DIST, "dashboard");
  await app.register(serveStatic, { root: resolve(DIST, "recorder"), serve: false });

  app.get("/bug-replay.js", (_request, reply) =>
    reply
      .headers({ "cross-origin-resource-policy": "cross-origin", ...KEEP_ON_VERCEL })
      .sendFile("bug-replay.js", resolve(DIST, "recorder"), { maxAge: "5m" }),
  );

  for (const [folder, prefix] of [
    ["dashboard/assets", "/assets/"],
    ["shop/assets", "/shop/assets/"],
  ] as const) {
    if (!existsSync(resolve(DIST, folder))) continue;
    await app.register(serveStatic, {
      root: resolve(DIST, folder),
      prefix,
      decorateReply: false,
      immutable: true, // The file names contain a hash of the content.
      maxAge: "1y",
      setHeaders: (reply) => void reply.headers(KEEP_ON_VERCEL),
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const { method, url } = request;
    const isPage = /^(GET|HEAD)$/.test(method) && !url.startsWith("/api/") && !/\.\w+$/.test(url);
    if (!isPage || !existsSync(resolve(dashboard, "index.html"))) {
      return reply.code(404).send({ message: "Not found." });
    }
    return reply
      .headers({
        "content-security-policy": CONTENT_SECURITY_POLICY,
        "referrer-policy": "same-origin",
        ...KEEP_ON_VERCEL,
      })
      .sendFile("index.html", dashboard, { maxAge: 0 });
  });
}
