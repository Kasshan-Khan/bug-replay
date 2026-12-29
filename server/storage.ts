import type { Config } from "./config.ts";
import type { Queryable } from "./database.ts";

const MB = 1_000_000;
const GUEST_MB = 3;

/** For the row of a report and its place in the indexes. Many tiny reports take up space too. */
const ROW_BYTES = 1_000;
const SIZE = `octet_length(recording) + coalesce(octet_length(stack), 0) + ${ROW_BYTES}`;

export interface Storage {
  used: number;
  limit: number;
  /** All accounts together have used up what the database can hold. */
  serverFull: boolean;
}

export async function readStorage(
  db: Queryable,
  config: Config,
  user: { id: string; isGuest: boolean },
): Promise<Storage> {
  const { rows } = await db.query<{ used: number; total: number }>(
    `select
       (select coalesce(sum(${SIZE}), 0)::float8 from reports
        join issues on issues.id = issue_id join projects on projects.id = project_id where owner_id = $1) as used,
       (select coalesce(sum(${SIZE}), 0)::float8 from reports) as total`,
    [user.id],
  );
  return {
    used: rows[0]!.used,
    limit: (user.isGuest ? GUEST_MB : config.storage.accountMb) * MB,
    serverFull: rows[0]!.total >= config.storage.totalMb * MB,
  };
}

/** Throws when a new report does not fit. Reports of one account wait for each other, or several could slip in at once. */
export async function reserveStorage(
  client: Queryable,
  config: Config,
  user: { id: string; isGuest: boolean },
  report: { recording: Buffer; stack?: string },
): Promise<void> {
  await client.query("select 1 from users where id = $1 for no key update", [user.id]);
  const { used, limit, serverFull } = await readStorage(client, config, user);
  if (serverFull) throw new ServerFull();
  const size = report.recording.length + Buffer.byteLength(report.stack ?? "") + ROW_BYTES;
  if (used + size > limit) throw new AccountFull();
}

export class AccountFull extends Error {
  readonly statusCode = 403;
  override message = "This account is full. Delete an issue to make room.";
}

/** The recorder keeps the report and tries again on the next visit, as after any 5xx answer. */
class ServerFull extends Error {
  readonly statusCode = 503;
  override message = "The storage for all accounts is full. Raise STORAGE_MB if the database has room.";
}
