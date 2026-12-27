import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { connect, migrate } from "./database.ts";

const config = loadConfig();
const db = connect(config.databaseUrl, { reuse: config.reuseConnections });

try {
  const applied = await migrate(db);
  if (applied.length) console.log(`Applied migrations: ${applied.join(", ")}`);
} catch (error) {
  console.error(`Could not set up the database: ${error instanceof Error ? error.message || error.name : error}`);
  if (!config.production) console.error("Is it running? Start it with `npm run db`.");
  process.exit(1);
}

const app = await buildApp({ db, config, log: config.production });
await app.listen({ port: config.port, host: config.production ? "0.0.0.0" : "localhost" });
console.log(`Listening on http://localhost:${config.port}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close(); // Lets running requests finish.
    await db.end();
    process.exit(0);
  });
}
