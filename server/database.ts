import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

export type Database = pg.Pool;
export type Queryable = Pick<pg.ClientBase, "query">;

const MIGRATIONS = new URL("./migrations/", import.meta.url);
/** Any fixed number works, as long as every server instance uses the same one. */
const MIGRATION_LOCK = 7_205_501;

export function connect(databaseUrl: string, { reuse = true } = {}): Database {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    maxUses: reuse ? Infinity : 1,
    connectionTimeoutMillis: 5_000,
  });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on("error", (error) => console.error("Lost a database connection:", error.message));
  return pool;
}

export async function transaction<T>(db: Database, work: (client: Queryable) => Promise<T>): Promise<T> {
  const client = await db.connect();
  let broken = false;
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => (broken = true));
    throw error;
  } finally {
    client.release(broken);
  }
}

/** Safe to run from several servers at once. */
export async function migrate(db: Database): Promise<string[]> {
  return transaction(db, async (client) => {
    await client.query("select pg_advisory_xact_lock($1)", [MIGRATION_LOCK]);
    await client.query(
      "create table if not exists migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const { rows } = await client.query<{ name: string }>("select name from migrations");
    const done = new Set(rows.map((row) => row.name));
    const pending = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql") && !done.has(name)).sort();
    for (const name of pending) {
      await client.query(await readFile(new URL(name, MIGRATIONS), "utf8"));
      await client.query("insert into migrations (name) values ($1)", [name]);
    }
    return pending;
  });
}
