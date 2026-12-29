import {
  redirect,
  useFetcher,
  useLoaderData,
  useSearchParams,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "react-router";
import { api, confirmFirst, type IssueDetails } from "../api";
import { browserName, count, timeAgo } from "../format";
import { Replay } from "../Replay";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export async function issueLoader({ params }: LoaderFunctionArgs): Promise<IssueDetails> {
  return api<IssueDetails>(`/issues/${params.issueId}`);
}

export async function issueAction({ request, params }: ActionFunctionArgs) {
  if (request.method === "DELETE") {
    const { projectId } = await api<{ projectId: string }>(`/issues/${params.issueId}`, "DELETE");
    return redirect(`/projects/${projectId}`);
  }
  const status = (await request.formData()).get("status");
  return api(`/issues/${params.issueId}`, "PATCH", { status });
}

export function IssuePage() {
  const issue = useLoaderData() as IssueDetails;
  const [params, setParams] = useSearchParams();
  const fetcher = useFetcher();
  const wanted = params.get("report");
  const report = issue.reports.find(({ id }) => id === wanted) ?? issue.reports[0];
  const isOpen = issue.status === "open";

  return (
    <main className="issue">
      <header>
        <div>
          <h1>{issue.title}</h1>
          <p>
            {issue.culprit}. {count(issue.reportCount, "report")},{" "}
            {issue.reportCount > 1 && `first ${timeAgo(issue.firstSeen)}, last `}
            {timeAgo(issue.lastSeen)}.{issue.reopenedAt && <span className="tag">Came back</span>}
          </p>
        </div>
        <label>
          Recording
          <select
            value={report?.id}
            onChange={(event) => setParams({ report: event.target.value }, { replace: true })}
          >
            {issue.reports.map(({ id, receivedAt, userAgent }) => (
              <option key={id} value={id}>
                {dateFormat.format(new Date(receivedAt))}, {browserName(userAgent)}
              </option>
            ))}
          </select>
        </label>
        <fetcher.Form method="post">
          <button name="status" value={isOpen ? "resolved" : "open"} disabled={fetcher.state !== "idle"}>
            {isOpen ? "Mark as resolved" : "Reopen"}
          </button>
        </fetcher.Form>
        <fetcher.Form method="delete" onSubmit={confirmFirst("Delete this issue and its recordings for good?")}>
          <button disabled={fetcher.state !== "idle"}>Delete</button>
        </fetcher.Form>
      </header>
      {report && <Replay key={report.id} report={report} />}
    </main>
  );
}
