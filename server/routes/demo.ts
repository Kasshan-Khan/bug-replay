import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import type { Config } from "../config.ts";
import { transaction, type Database } from "../database.ts";
import { findUser, signIn } from "./auth.ts";

const SHOP_PAGE = new URL("../../dist/shop/index.html", import.meta.url);
const SHOP_POLICY = "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

/** With the limits in ingest.ts, this leaves most of a small free database to the real accounts. */
export const MAX_GUESTS = 50;
const GUEST_DAYS = 1;

/**
 * The public demo. Every visitor gets a guest account, because on a shared one they would see,
 * and could spoil, each other's recordings.
 */
export async function demoRoutes(app: FastifyInstance, { db, config }: { db: Database; config: Config }) {
  app.post(
    "/api/demo",
    { config: { rateLimit: { max: config.limits.auth, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const user = await findUser(db, request);
      if (user && !user.isGuest) return reply.code(409).send({ message: "Sign out first to try the demo as a guest." });
      if (user) return reply.code(204).send();
      await signIn(reply, { db, config, userId: await createGuest(db), days: GUEST_DAYS });
      return reply.code(204).send();
    },
  );

  app.get("/shop", (_request, reply) => reply.redirect("/shop/"));
  app.get("/shop/", async (request, reply) => {
    const user = await findUser(db, request);
    if (!user) return reply.redirect("/demo");
    if (!user.isGuest) return reply.redirect("/"); // Not into the projects of a real account.
    const { rows } = await db.query<{ public_key: string }>("select public_key from projects where owner_id = $1", [
      user.id,
    ]);
    const html = await readFile(SHOP_PAGE, "utf8");
    return reply
      .type("text/html; charset=utf-8")
      .header("cache-control", "no-store")
      .header("content-security-policy", SHOP_POLICY)
      .send(html.replace("%BUG_REPLAY_KEY%", rows[0]!.public_key));
  });
}

async function createGuest(db: Database): Promise<string> {
  return transaction(db, async (client) => {
    // Their projects, issues and recordings go with them.
    await client.query("delete from users where expires_at < now()");
    await client.query(
      `delete from users where id in (
         select id from users where expires_at is not null order by expires_at desc, id desc offset $1
       )`,
      [MAX_GUESTS - 1],
    );
    const { rows } = await client.query<{ id: string }>(
      "insert into users (expires_at) values (now() + $1::interval) returning id",
      [`${GUEST_DAYS} days`],
    );
    await client.query("insert into projects (owner_id, name, public_key) values ($1, 'Slow Pour shop', $2)", [
      rows[0]!.id,
      `pk_${randomBytes(12).toString("hex")}`,
    ]);
    return rows[0]!.id;
  });
}
