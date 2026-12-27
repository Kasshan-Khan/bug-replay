/** Starts the built server with an empty database and the demo data. */
import { DEVELOPMENT_DATABASE_URL } from "../../server/config.ts";
import { connect } from "../../server/database.ts";

const url = new URL(process.env.TEST_DATABASE_URL ?? DEVELOPMENT_DATABASE_URL);
const admin = connect(url.href);
await admin.query("drop database if exists bug_replay_e2e with (force)");
await admin.query("create database bug_replay_e2e");
await admin.end();

url.pathname = "/bug_replay_e2e";
Object.assign(process.env, {
  DATABASE_URL: url.href,
  PORT: "5192",
  DEMO_SHOP_ORIGIN: "http://localhost:5190",
  INGEST_LIMIT: "1000",
  AUTH_LIMIT: "1000",
});
await import("../../server/seed.ts");
await import("../../server/main.ts");
