/**
 * Runs a private PostgreSQL for this project from an existing installation:
 *
 *   node scripts/local-db.ts start | stop
 *
 * It has its own data folder (.data/postgres) and port (5434), so it does not
 * touch any other database on this machine. It accepts local connections
 * without a password and is meant for development only.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const PORT = "5434";
const DATA = resolve(import.meta.dirname, "../.data/postgres");
const LOG = resolve(DATA, "../postgres.log");
const bin = findPostgres();

const command = process.argv[2];
if (command === "start") start();
else if (command === "stop") run("pg_ctl", ["stop", "-D", DATA, "-m", "fast"]);
else fail("Usage: node scripts/local-db.ts start | stop");

function start(): void {
  if (!existsSync(join(DATA, "PG_VERSION"))) {
    mkdirSync(DATA, { recursive: true });
    run("initdb", ["-D", DATA, "-U", "bug_replay", "-E", "UTF8", "--locale=C", "--auth=trust"]);
  }
  if (run("pg_ctl", ["status", "-D", DATA], true) !== 0) {
    run("pg_ctl", ["start", "-w", "-D", DATA, "-l", LOG, "-o", `-p ${PORT} -c listen_addresses=localhost`]);
  }
  const connection = ["-h", "localhost", "-p", PORT, "-U", "bug_replay"];
  run("createdb", [...connection, "bug_replay"], true); // Fails harmlessly when it exists.
  console.log(`PostgreSQL is running on port ${PORT}. Data: ${DATA}`);
}

function run(program: string, args: string[], allowFailure = false): number {
  // No inherited pipes: on Windows the database server would keep them open and this script would never end.
  const { status, error } = spawnSync(join(bin, program), args, { stdio: "ignore", windowsHide: true });
  if (!allowFailure && status !== 0) fail(`${program} failed${error ? `: ${error.message}` : `. See ${LOG}`}`);
  return status ?? 1;
}

function findPostgres(): string {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  const roots = ["C:/Program Files/PostgreSQL", "/usr/lib/postgresql", "/opt/homebrew/opt", "/usr/local/opt"];
  const found = roots
    .filter((root) => existsSync(root))
    .flatMap((root) => readdirSync(root).map((version) => join(root, version, "bin")))
    .filter((folder) => existsSync(join(folder, "initdb")) || existsSync(join(folder, "initdb.exe")))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  return found[0] ?? fail("PostgreSQL was not found. Install it, set PG_BIN, or use `docker compose up -d` instead.");
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
