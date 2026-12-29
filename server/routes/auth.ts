import { createHash, randomBytes } from "node:crypto";
import type {} from "@fastify/cookie"; // Adds request.cookies.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../config.ts";
import type { Database } from "../database.ts";
import { hashPassword, verifyPassword } from "../passwords.ts";
import { readStorage } from "../storage.ts";

declare module "fastify" {
  interface FastifyRequest {
    /** Both are set by requireUser(). */
    userId: string;
    isGuest: boolean;
  }
}

const COOKIE = "session";

const credentials = {
  type: "object",
  required: ["email", "password"],
  additionalProperties: false,
  properties: {
    email: { type: "string", maxLength: 254, pattern: "^\\s*[^\\s@]+@[^\\s@]+\\s*$" },
    password: { type: "string", minLength: 10, maxLength: 200 },
  },
} as const;

interface Credentials {
  email: string;
  password: string;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest();

/** The signed-in user, if there is one. Only guests of the public demo expire. */
export async function findUser(
  db: Database,
  request: FastifyRequest,
): Promise<{ id: string; isGuest: boolean } | undefined> {
  const token = request.cookies[COOKIE];
  if (!token) return undefined;
  const { rows } = await db.query<{ id: string; isGuest: boolean }>(
    `select users.id, users.expires_at is not null as "isGuest"
     from sessions join users on users.id = user_id
     where token_hash = $1 and sessions.expires_at > now()`,
    [hashToken(token)],
  );
  return rows[0];
}

export function requireUser(db: Database) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await findUser(db, request);
    if (!user) return reply.code(401).send({ message: "Please sign in." });
    request.userId = user.id;
    request.isGuest = user.isGuest;
  };
}

const cookieOptions = (config: Config) =>
  ({ path: "/", httpOnly: true, sameSite: "lax", secure: config.production }) as const;

export async function signIn(
  reply: FastifyReply,
  { db, config, userId, days = 30 }: { db: Database; config: Config; userId: string; days?: number },
): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  await db.query("insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + $3::interval)", [
    hashToken(token),
    userId,
    `${days} days`,
  ]);
  reply.setCookie(COOKIE, token, { ...cookieOptions(config), maxAge: days * 24 * 60 * 60 });
}

export async function authRoutes(app: FastifyInstance, { db, config }: { db: Database; config: Config }) {
  app.post("/api/auth/logout", async (request, reply) => {
    const token = request.cookies[COOKIE];
    if (token) await db.query("delete from sessions where token_hash = $1", [hashToken(token)]);
    reply.clearCookie(COOKIE, cookieOptions(config));
    return reply.code(204).send();
  });

  app.get("/api/me", { preHandler: requireUser(db) }, async (request) => {
    const { rows } = await db.query<{ email: string | null }>("select email from users where id = $1", [request.userId]);
    return { email: rows[0]!.email };
  });

  app.get("/api/storage", { preHandler: requireUser(db) }, (request) =>
    readStorage(db, config, { id: request.userId, isGuest: request.isGuest }),
  );

  const limited = { rateLimit: { max: config.limits.auth, timeWindow: "1 minute" } };
  // Compared against for unknown emails, so that timing does not reveal who has an account.
  const nobody = await hashPassword(randomBytes(16).toString("hex"));

  if (config.signup) {
    app.post<{ Body: Credentials }>(
      "/api/auth/signup",
      { schema: { body: credentials }, config: limited },
      async (request, reply) => {
        const email = request.body.email.trim().toLowerCase();
        const { rows } = await db.query<{ id: string }>(
          "insert into users (email, password_hash) values ($1, $2) on conflict (email) do nothing returning id",
          [email, await hashPassword(request.body.password)],
        );
        if (!rows[0]) return reply.code(409).send({ message: "There is already an account with this email address." });
        await signIn(reply, { db, config, userId: rows[0].id });
        return reply.code(201).send({ email });
      },
    );
  }

  app.post<{ Body: Credentials }>(
    "/api/auth/login",
    { schema: { body: credentials }, config: limited },
    async (request, reply) => {
      const email = request.body.email.trim().toLowerCase();
      const { rows } = await db.query<{ id: string; password_hash: string }>(
        "select id, password_hash from users where email = $1",
        [email],
      );
      const matches = await verifyPassword(request.body.password, rows[0]?.password_hash ?? nobody);
      if (!rows[0] || !matches) return reply.code(401).send({ message: "The email address or password is wrong." });
      await signIn(reply, { db, config, userId: rows[0].id });
      return { email };
    },
  );
}
