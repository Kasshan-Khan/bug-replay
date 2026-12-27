/** Creates the demo account and the project the demo shop reports to. For development only. */
import { loadConfig } from "./config.ts";
import { connect, migrate } from "./database.ts";
import { DEMO } from "./demo-account.ts";
import { hashPassword } from "./passwords.ts";

const config = loadConfig();
if (config.production) throw new Error("The demo account has a public password. It must not exist in production.");

const db = connect(config.databaseUrl);
try {
  await migrate(db);
  await db.query("insert into users (email, password_hash) values ($1, $2) on conflict (email) do nothing", [
    DEMO.email,
    await hashPassword(DEMO.password),
  ]);
  await db.query(
    `insert into projects (owner_id, name, public_key, allowed_origins)
     select id, 'Slow Pour shop', $2, array[$3] from users where email = $1
     on conflict (public_key) do nothing`,
    [DEMO.email, DEMO.projectKey, process.env.DEMO_SHOP_ORIGIN ?? "http://localhost:5180"],
  );
} catch (error) {
  console.error(`Could not prepare the demo data: ${error instanceof Error ? error.message || error.name : error}`);
  console.error("Is the database running? Start it with `npm run db`.");
  process.exitCode = 1;
} finally {
  await db.end();
}
