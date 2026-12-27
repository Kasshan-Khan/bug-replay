import { useEffect, useState } from "react";
import { Link, useLoaderData, useRevalidator, type LoaderFunctionArgs } from "react-router";
import { api, type Issue, type IssuePage, type IssueStatus } from "../api";
import { count, timeAgo } from "../format";
import { useLayoutData } from "./Layout";

interface LoaderData extends IssuePage {
  projectId: string;
  status: IssueStatus;
}

export async function issuesLoader({ request, params }: LoaderFunctionArgs): Promise<LoaderData> {
  const status = new URL(request.url).searchParams.get("status") === "resolved" ? "resolved" : "open";
  const page = await api<IssuePage>(`/projects/${params.projectId}/issues?status=${status}`);
  return { ...page, projectId: params.projectId!, status };
}

export function IssuesPage() {
  const data = useLoaderData() as LoaderData;
  const { revalidate } = useRevalidator();

  // Refresh when coming back to the tab.
  useEffect(() => {
    const refresh = () => void revalidate();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [revalidate]);

  return (
    <main className="issues">
      <header>
        <h1>Issues</h1>
        <nav className="tabs" aria-label="Status">
          <Link to="?" aria-current={data.status === "open" ? "page" : undefined}>
            Open
          </Link>
          <Link to="?status=resolved" aria-current={data.status === "resolved" ? "page" : undefined}>
            Resolved
          </Link>
        </nav>
      </header>
      <IssueList key={`${data.projectId} ${data.status}`} {...data} />
    </main>
  );
}

function IssueList({ projectId, status, issues: firstPage, next: firstNext }: LoaderData) {
  const isGuest = useLayoutData().email === null;
  const [older, setOlder] = useState<IssuePage>();
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const next = older ? older.next : firstNext;

  // The first page may have been refreshed since, so an older issue can be on it by now.
  const shown = new Set(firstPage.map((issue) => issue.id));
  const issues = [...firstPage, ...(older?.issues ?? []).filter((issue) => !shown.has(issue.id))];

  async function loadMore() {
    setState("loading");
    try {
      const page = await api<IssuePage>(`/projects/${projectId}/issues?status=${status}&before=${next}`);
      setOlder((previous) => ({ issues: [...(previous?.issues ?? []), ...page.issues], next: page.next }));
      setState("idle");
    } catch {
      setState("failed");
    }
  }

  if (!issues.length && status === "open" && isGuest) {
    return (
      <p className="empty">
        Nothing has broken yet. <a href="/shop/">Go and break the demo shop</a>.
      </p>
    );
  }
  if (!issues.length) {
    return status === "resolved" ? (
      <p className="empty">Nothing resolved yet. Issues you mark as resolved move here.</p>
    ) : (
      <p className="empty">
        No open issues. If you expected some, <Link to={`/projects/${projectId}/setup`}>check the setup</Link>.
      </p>
    );
  }
  return (
    <>
      <ul className="issue-list">
        {issues.map((issue) => (
          <IssueRow key={issue.id} issue={issue} />
        ))}
      </ul>
      {next && (
        <button className="more" onClick={loadMore} disabled={state === "loading"}>
          {state === "failed" ? "That did not work. Try again" : "Show older issues"}
        </button>
      )}
    </>
  );
}

function IssueRow({ issue }: { issue: Issue }) {
  return (
    <li>
      <Link to={`/issues/${issue.id}`}>
        <span className="what">
          <strong>{issue.title}</strong>
          <span className="where">{issue.culprit}</span>
        </span>
        {issue.reopenedAt && <span className="tag">Came back</span>}
        <span className="number">{count(issue.reportCount, "report")}</span>
        <time dateTime={issue.lastSeen} title={new Date(issue.lastSeen).toLocaleString()}>
          {timeAgo(issue.lastSeen)}
        </time>
      </Link>
    </li>
  );
}
