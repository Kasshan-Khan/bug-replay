export interface Config {
  databaseUrl: string;
  /** Off on Vercel, which freezes the process between visits. Open connections would be dead when it wakes up. */
  reuseConnections: boolean;
  port: number;
  production: boolean;
  /** Set when running behind a reverse proxy, so rate limits see the visitor's address and not the proxy's. */
  trustProxy: boolean;
  /** Requests per minute and address. */
  limits: { ingest: number; auth: number };
  /** Visitors can try it with a guest account and a shop to break. */
  demo: boolean;
}

/** Matches docker-compose.yml and scripts/local-db.ts. */
export const DEVELOPMENT_DATABASE_URL = "postgres://bug_replay:bug_replay@localhost:5434/bug_replay";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Vercel sets VERCEL, and replaces the X-Forwarded-For header that visitors send.
  const vercel = env.VERCEL === "1";
  const production = env.NODE_ENV === "production" || vercel;
  if (production && !env.DATABASE_URL) throw new Error("DATABASE_URL must be set in production.");
  return {
    databaseUrl: env.DATABASE_URL ?? DEVELOPMENT_DATABASE_URL,
    reuseConnections: !vercel,
    port: Number(env.PORT ?? 5182),
    production,
    trustProxy: env.TRUST_PROXY === "true" || vercel,
    limits: { ingest: Number(env.INGEST_LIMIT ?? 60), auth: Number(env.AUTH_LIMIT ?? 10) },
    demo: env.DEMO === "true",
  };
}
