import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { FastifyInstance } from "fastify";
import type { Config } from "../config.ts";
import { transaction, type Database, type Queryable } from "../database.ts";
import { groupError } from "../fingerprint.ts";
import { parseReport, type ParsedReport } from "../parse-report.ts";
import { AccountFull, reserveStorage } from "../storage.ts";

const zip = promisify(gzip);

/** Older recordings of the same bug are deleted, and so are the bugs of a project that have been quiet the longest. */
export const RECORDINGS_PER_ISSUE = 20;
export const ISSUES_PER_PROJECT = 1_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** For each guest of the public demo. The shop needs a few kilobytes, a large website may need several hundred. */
const GUEST_MAX_REPORTS = 30;
const GUEST_MAX_BODY_BYTES = 1_000_000;

export async function ingestRoutes(app: FastifyInstance, { db, config }: { db: Database; config: Config }) {
  // Reports are sent without a JSON content type to avoid a CORS preflight.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_request, body, done) => done(null, body));

  app.addHook("onRequest", async (_request, reply) => {
    reply.header("access-control-allow-origin", "*");
  });

  app.post<{ Params: { key: string } }>(
    "/api/ingest/:key",
    {
      bodyLimit: MAX_BODY_BYTES,
      config: { rateLimit: { max: config.limits.ingest, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const { rows } = await db.query<Project>(
        `select projects.id, allowed_origins as "allowedOrigins", owner_id as "ownerId",
           users.expires_at is not null as "isGuest"
         from projects join users on users.id = owner_id where public_key = $1`,
        [request.params.key],
      );
      const project = rows[0];
      if (!project) return reply.code(404).send({ message: "There is no project with this key." });

      // Only stops other websites. Anything but a browser can fake this header.
      const allowed = project.allowedOrigins;
      if (allowed.length && !allowed.includes(request.headers.origin ?? "")) {
        return reply.code(403).send({ message: "This website is not allowed to report to this project." });
      }

      const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      if (project.isGuest && body.length > GUEST_MAX_BODY_BYTES) {
        return reply.code(413).send({ message: "This page is too large for the demo." });
      }
      const parsed = await parseReport(body);
      await store(db, config, project, parsed);
      return reply.code(202).send({ id: parsed.report.id });
    },
  );
}

interface Project {
  id: string;
  allowedOrigins: string[];
  ownerId: string;
  isGuest: boolean;
}

async function store(
  db: Database,
  config: Config,
  { id: projectId, ownerId, isGuest }: Project,
  { report, json, error, durationMs }: ParsedReport,
): Promise<void> {
  const { fingerprint, title, culprit } = groupError(error, report.url);
  const recording = await zip(json);

  const work = transaction(db, async (client) => {
    await reserveStorage(client, config, { id: ownerId, isGuest }, { recording, stack: error.stack });
    if (isGuest && (await countReports(client, projectId)) >= GUEST_MAX_REPORTS) throw new AccountFull();

    // An upsert, because the same new bug often arrives many times at once. It also locks the
    // issue until commit, so the clean-up below cannot race.
    const { rows } = await client.query<{ id: string; reportCount: number }>(
      `insert into issues (project_id, fingerprint, title, culprit)
       values ($1, $2, $3, $4)
       on conflict (project_id, fingerprint) do update set
         report_count = issues.report_count + 1,
         last_seen = greatest(issues.last_seen, now()),
         title = excluded.title,
         -- A resolved bug that comes back was not fixed.
         reopened_at = case when issues.status = 'resolved' then now() else issues.reopened_at end,
         status = 'open'
       returning id, report_count as "reportCount"`,
      [projectId, fingerprint, title, culprit],
    );
    const { id: issueId, reportCount } = rows[0]!;

    const inserted = await client.query(
      `insert into reports (id, issue_id, message, stack, url, user_agent, started_at, duration_ms, recording)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (id) do nothing`,
      [
        report.id,
        issueId,
        error.message,
        error.stack ?? null,
        report.url,
        report.userAgent,
        new Date(report.startedAt),
        durationMs,
        recording,
      ],
    );
    if (!inserted.rowCount) throw new DuplicateReport(); // Rolls back the count.

    await client.query(
      `delete from reports where id in (
         select id from reports where issue_id = $1 order by received_at desc, id desc offset $2
       )`,
      [issueId, RECORDINGS_PER_ISSUE],
    );
    if (reportCount > 1) return;
    await client.query(
      `delete from issues where id in (
         select id from issues where project_id = $1 order by last_seen desc, id desc offset $2
       )`,
      [projectId, ISSUES_PER_PROJECT],
    );
  });

  await work.catch((failure: unknown) => {
    // A retry of a report that did arrive. Nothing to do.
    if (!(failure instanceof DuplicateReport)) throw failure;
  });
}

async function countReports(client: Queryable, projectId: string): Promise<number> {
  const { rows } = await client.query<{ total: number }>(
    "select coalesce(sum(report_count), 0)::int as total from issues where project_id = $1",
    [projectId],
  );
  return rows[0]!.total;
}

class DuplicateReport extends Error {}
