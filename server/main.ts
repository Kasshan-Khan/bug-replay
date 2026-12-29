import { buildApp } from "./app.ts";
import { cleanUp } from "./clean-up.ts";
import { loadConfig } from "./config.ts";
import { connect, migrate } from "./database.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

const config = loadConfig();
const db = connect(config.databaseUrl, { reuse: !config.serverless });

try {
  const applied = await migrate(db);
  if (applied.length) console.log(`Applied migrations: ${applied.join(", ")}`);
} catch (error) {
  console.error(`Could not set up the database: ${error instanceof Error ? error.message || error.name : error}`);
  if (!config.production) console.error("Is it running? Start it with `npm run db`.");
  process.exit(1);
}

// On Vercel, the cron job in vercel.json does this.
if (!config.serverless) {
  const tidy = () => cleanUp(db, config).catch((error) => console.error("Could not delete expired data:", error));
  await tidy();
  setInterval(tidy, DAY_MS).unref();
}

const app = await buildApp({ db, config, log: config.production });
await app.ready();
const listening = app.listen({ port: config.port, host: config.production ? "0.0.0.0" : "localhost" });
// Vercel takes the server over here, but only starts it once this file has finished. Waiting for it would never end.
if (!config.serverless) {
  await listening;
  console.log(`Listening on http://localhost:${config.port}`);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close(); // Lets running requests finish.
    await db.end();
    process.exit(0);
  });
}
