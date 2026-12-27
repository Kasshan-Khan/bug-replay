/** Starts the built server twice, each with an empty database: once with the demo data, once as the public demo. */
import { buildApp } from "../../server/app.ts";
import { DEVELOPMENT_DATABASE_URL, loadConfig } from "../../server/config.ts";
import { connect, migrate } from "../../server/database.ts";

const limits = { INGEST_LIMIT: "1000", AUTH_LIMIT: "1000" };

const demo = loadConfig({ ...limits, DATABASE_URL: await emptyDatabase("bug_replay_e2e_demo"), DEMO: "true" });
const demoDb = connect(demo.databaseUrl);
await migrate(demoDb);
await (await buildApp({ db: demoDb, config: demo })).listen({ port: 5193, host: "localhost" });

Object.assign(process.env, limits, {
  DATABASE_URL: await emptyDatabase("bug_replay_e2e"),
  PORT: "5192",
  DEMO_SHOP_ORIGIN: "http://localhost:5190",
});
await import("../../server/seed.ts");
await import("../../server/main.ts");

async function emptyDatabase(name: string): Promise<string> {
  const url = new URL(process.env.TEST_DATABASE_URL ?? DEVELOPMENT_DATABASE_URL);
  const admin = connect(url.href);
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name}`);
  await admin.end();
  url.pathname = `/${name}`;
  return url.href;
}
