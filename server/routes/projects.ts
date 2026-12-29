import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Database } from "../database.ts";
import { requireUser } from "./auth.ts";
import { idParams, type IdParams } from "./shared.ts";

const COLUMNS = `id, name, public_key as "publicKey", allowed_origins as "allowedOrigins"`;

const name = { type: "string", minLength: 1, maxLength: 80, pattern: "\\S" } as const;
const allowedOrigins = {
  type: "array",
  maxItems: 20,
  items: { type: "string", maxLength: 200, pattern: "^https?://[^/\\s?#@]+$" },
} as const;

export async function projectRoutes(app: FastifyInstance, { db }: { db: Database }) {
  app.addHook("preHandler", requireUser(db));

  app.get("/api/projects", async (request) => {
    const { rows } = await db.query(
      `select ${COLUMNS},
         (select count(*)::int from issues where project_id = projects.id and status = 'open') as "openIssues"
       from projects where owner_id = $1 order by name, id`,
      [request.userId],
    );
    return rows;
  });

  app.post<{ Body: { name: string } }>(
    "/api/projects",
    { schema: { body: { type: "object", required: ["name"], additionalProperties: false, properties: { name } } } },
    async (request, reply) => {
      // The limit on a guest's reports is per project.
      if (request.isGuest) return reply.code(403).send({ message: "Guests have only one project." });
      const key = `pk_${randomBytes(12).toString("hex")}`;
      const { rows } = await db.query(
        `insert into projects (owner_id, name, public_key) values ($1, $2, $3) returning ${COLUMNS}`,
        [request.userId, request.body.name.trim(), key],
      );
      return reply.code(201).send(rows[0]);
    },
  );

  app.patch<{ Params: IdParams; Body: { allowedOrigins: string[] } }>(
    "/api/projects/:id",
    {
      schema: {
        params: idParams,
        body: {
          type: "object",
          required: ["allowedOrigins"],
          additionalProperties: false,
          properties: { allowedOrigins },
        },
      },
    },
    async (request, reply) => {
      // Normalise to what browsers send in the Origin header.
      const typed = request.body.allowedOrigins;
      if (!typed.every((origin) => URL.canParse(origin))) {
        return reply.code(400).send({ message: "One of the addresses is not valid." });
      }
      const origins = [...new Set(typed.map((origin) => new URL(origin).origin))];
      const { rows } = await db.query(
        `update projects set allowed_origins = $3 where id = $1 and owner_id = $2 returning ${COLUMNS}`,
        [request.params.id, request.userId, origins],
      );
      return rows[0] ?? reply.code(404).send({ message: "This project does not exist." });
    },
  );

  // Its issues and recordings go with it.
  app.delete<{ Params: IdParams }>("/api/projects/:id", { schema: { params: idParams } }, async (request, reply) => {
    if (request.isGuest) return reply.code(403).send({ message: "The demo needs its project." });
    const { rowCount } = await db.query("delete from projects where id = $1 and owner_id = $2", [
      request.params.id,
      request.userId,
    ]);
    if (!rowCount) return reply.code(404).send({ message: "This project does not exist." });
    return reply.code(204).send();
  });
}
