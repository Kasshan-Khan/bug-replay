import type { Config } from "./config.ts";
import type { Database } from "./database.ts";

/** Deletes what has expired. Safe to run at any time, and from several servers at once. */
export async function cleanUp(db: Database, { retentionDays }: Pick<Config, "retentionDays">): Promise<void> {
  const age = `${retentionDays} days`;
  await db.query("delete from sessions where expires_at < now()");
  await db.query("delete from users where expires_at < now()"); // Guests, together with their recordings.
  await db.query("delete from reports where received_at < now() - $1::interval", [age]);
  await db.query("delete from issues where last_seen < now() - $1::interval", [age]);
}
