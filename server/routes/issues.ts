import type { FastifyInstance } from "fastify";
import type { Database } from "../database.ts";
import { requireUser } from "./auth.ts";
import { idParams, type IdParams } from "./shared.ts";

const PAGE_SIZE = 25;

const COLUMNS = `issues.id, issues.project_id as "projectId", issues.title, issues.culprit, issues.status,
  issues.report_count as "reportCount", issues.first_seen as "firstSeen", issues.last_seen as "lastSeen",
  issues.reopened_at as "reopenedAt"`;

const status = { type: "string", enum: ["open", "resolved"] } as const;
const reportParams = { type: "object", properties: { id: { type: "string", pattern: "^[0-9a-f]{24}$" } } } as const;

// Every query checks the owner. Someone else's issue is a 404, like one that does not exist.
export async function issueRoutes(app: FastifyInstance, { db }: { db: Database }) {
  app.addHook("preHandler", requireUser(db));

  app.get<{ Params: IdParams; Querystring: { status: string; before?: string } }>(
    "/api/projects/:id/issues",
    {
      schema: {
        params: idParams,
        querystring: {
          type: "object",
          properties: {
            status: { ...status, default: "open" },
            before: { type: "string", pattern: "^\\d{1,17}-\\d{1,18}$" },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const project = await db.query("select 1 from projects where id = $1 and owner_id = $2", [id, request.userId]);
      if (!project.rowCount) return reply.code(404).send({ message: "This project does not exist." });

      // Keyset pagination on (last_seen, id).
      const [micros = null, beforeId = null] = request.query.before?.split("-") ?? [];
      const { rows } = await db.query<{ position: string }>(
        `select ${COLUMNS}, (extract(epoch from last_seen) * 1000000)::bigint || '-' || id as position
         from issues
         where project_id = $1 and status = $2
           and ($3::bigint is null
             or (last_seen, id) < (timestamptz 'epoch' + $3::bigint * interval '1 microsecond', $4::bigint))
         order by last_seen desc, id desc
         limit $5`,
        [id, request.query.status, micros, beforeId, PAGE_SIZE + 1],
      );
      const page = rows.slice(0, PAGE_SIZE);
      return {
        issues: page.map(({ position: _position, ...issue }) => issue),
        next: rows.length > PAGE_SIZE ? page.at(-1)!.position : null,
      };
    },
  );

  app.get<{ Params: IdParams }>("/api/issues/:id", { schema: { params: idParams } }, async (request, reply) => {
    const { rows } = await db.query(
      `select ${COLUMNS}, projects.name as "projectName"
       from issues join projects on projects.id = issues.project_id
       where issues.id = $1 and projects.owner_id = $2`,
      [request.params.id, request.userId],
    );
    if (!rows[0]) return reply.code(404).send({ message: "This issue does not exist." });

    const reports = await db.query(
      `select id, message, stack, url, user_agent as "userAgent", received_at as "receivedAt",
         duration_ms as "durationMs", octet_length(recording) as "bytes"
       from reports where issue_id = $1 order by received_at desc, id desc`,
      [request.params.id],
    );
    return { ...rows[0], reports: reports.rows };
  });

  app.patch<{ Params: IdParams; Body: { status: string } }>(
    "/api/issues/:id",
    {
      schema: {
        params: idParams,
        body: { type: "object", required: ["status"], additionalProperties: false, properties: { status } },
      },
    },
    async (request, reply) => {
      const { rows } = await db.query(
        `update issues set status = $3, reopened_at = null
         from projects
         where issues.id = $1 and projects.id = issues.project_id and projects.owner_id = $2
         returning ${COLUMNS}`,
        [request.params.id, request.userId, request.body.status],
      );
      return rows[0] ?? reply.code(404).send({ message: "This issue does not exist." });
    },
  );

  app.delete<{ Params: IdParams }>("/api/issues/:id", { schema: { params: idParams } }, async (request, reply) => {
    const { rows } = await db.query(
      `delete from issues using projects
       where issues.id = $1 and projects.id = issues.project_id and projects.owner_id = $2
       returning issues.project_id as "projectId"`,
      [request.params.id, request.userId],
    );
    return rows[0] ?? reply.code(404).send({ message: "This issue does not exist." });
  });

  app.get<{ Params: IdParams }>("/api/reports/:id", { schema: { params: reportParams } }, async (request, reply) => {
    const { rows } = await db.query(
      `select reports.id, reports.issue_id as "issueId"
       from reports join issues on issues.id = reports.issue_id join projects on projects.id = issues.project_id
       where reports.id = $1 and projects.owner_id = $2`,
      [request.params.id, request.userId],
    );
    return rows[0] ?? reply.code(404).send({ message: "This recording does not exist, or it has been deleted." });
  });

  app.get<{ Params: IdParams }>(
    "/api/reports/:id/recording",
    { schema: { params: reportParams } },
    async (request, reply) => {
      const { rows } = await db.query<{ recording: Buffer }>(
        `select reports.recording
         from reports join issues on issues.id = reports.issue_id join projects on projects.id = issues.project_id
         where reports.id = $1 and projects.owner_id = $2`,
        [request.params.id, request.userId],
      );
      if (!rows[0]) return reply.code(404).send({ message: "This recording does not exist, or it has been deleted." });
      return reply
        .type("application/json; charset=utf-8")
        .header("content-encoding", "gzip")
        .header("cache-control", "no-store")
        .send(rows[0].recording);
    },
  );
}
