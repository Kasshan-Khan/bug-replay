import type { FormEvent } from "react";
import { redirect } from "react-router";

export interface Project {
  id: string;
  name: string;
  publicKey: string;
  allowedOrigins: string[];
  openIssues: number;
}

export type IssueStatus = "open" | "resolved";

export interface Issue {
  id: string;
  projectId: string;
  title: string;
  culprit: string;
  status: IssueStatus;
  reportCount: number;
  firstSeen: string;
  lastSeen: string;
  reopenedAt: string | null;
}

export interface IssuePage {
  issues: Issue[];
  /** Pass as `before` to get the next page. Null on the last one. */
  next: string | null;
}

export interface ReportSummary {
  id: string;
  message: string;
  stack: string | null;
  url: string;
  userAgent: string;
  receivedAt: string;
  durationMs: number;
  bytes: number;
}

export interface IssueDetails extends Issue {
  projectName: string;
  reports: ReportSummary[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError(0, "The server cannot be reached. Check your connection and try again.");
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => undefined);
  if (!response.ok) throw new ApiError(response.status, data?.message ?? "The server did not answer as expected.");
  return data as T;
}

export const settings = await api<{ demo: boolean; signup: boolean }>("/settings").catch(() => ({
  demo: false,
  signup: false,
}));

/** Without a session, redirects to the sign-in page, or from the front page to the demo if there is one. */
export function signedIn<A extends { request: Request }, T>(load: (args: A) => Promise<T>): (args: A) => Promise<T> {
  return async (args) => {
    try {
      return await load(args);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      const { pathname, search } = new URL(args.request.url);
      if (pathname === "/" && settings.demo) throw redirect("/demo");
      throw redirect(`/login?next=${encodeURIComponent(pathname + search)}`);
    }
  };
}

/** For the onSubmit of forms that cannot be undone. */
export const confirmFirst = (question: string) => (event: FormEvent) => {
  if (!window.confirm(question)) event.preventDefault();
};

/** Prevents open redirects through ?next=. */
export function safeNext(next: string | null): string {
  if (!next) return "/";
  const url = new URL(next, location.origin);
  return url.origin === location.origin ? url.pathname + url.search : "/";
}
