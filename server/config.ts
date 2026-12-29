export interface Config {
  databaseUrl: string;
  /** True on Vercel, which freezes the process between visits: open connections die, and timers do not run. */
  serverless: boolean;
  port: number;
  production: boolean;
  /** Whose X-Forwarded-For header to believe. Rate limits need the visitor's address and not the proxy's. */
  trustProxy: boolean | string;
  /** Requests per minute and address. */
  limits: { ingest: number; auth: number };
  /** Megabytes for the recordings of one account, and of all accounts together. */
  storage: { accountMb: number; totalMb: number };
  /** How long recordings are kept. */
  retentionDays: number;
  /** Whether strangers can create an account. */
  signup: boolean;
  /** Visitors can try it with a guest account and a shop to break. On by default on Vercel. */
  demo: boolean;
}

/** Proxies on this computer or its private network. Visitors cannot come from there, but they can send the header too. */
const PRIVATE_NETWORK = "loopback,linklocal,uniquelocal";

/** Matches docker-compose.yml and scripts/local-db.ts. */
export const DEVELOPMENT_DATABASE_URL = "postgres://bug_replay:bug_replay@localhost:5434/bug_replay";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Vercel sets VERCEL, and replaces the X-Forwarded-For header that visitors send.
  const vercel = env.VERCEL === "1";
  const production = env.NODE_ENV === "production" || vercel;
  if (production && !env.DATABASE_URL) throw new Error("DATABASE_URL must be set in production.");

  const number = (name: string, fallback: number) => {
    const value = Number(env[name] || fallback);
    if (!(value > 0)) throw new Error(`${name} must be a number above 0.`);
    return value;
  };

  return {
    databaseUrl: env.DATABASE_URL ?? DEVELOPMENT_DATABASE_URL,
    serverless: vercel,
    port: number("PORT", 5182),
    production,
    trustProxy: vercel || (env.TRUST_PROXY === "true" && PRIVATE_NETWORK),
    limits: { ingest: number("INGEST_LIMIT", 60), auth: number("AUTH_LIMIT", 10) },
    storage: { accountMb: number("ACCOUNT_MB", 50), totalMb: number("STORAGE_MB", 350) },
    retentionDays: number("RETENTION_DAYS", 90),
    signup: env.SIGNUP !== "false",
    demo: env.DEMO ? env.DEMO === "true" : vercel,
  };
}
