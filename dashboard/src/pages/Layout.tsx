import { Form, Link, Outlet, useMatches, useNavigate, useParams, useRouteLoaderData } from "react-router";
import { api, type Issue, type Project } from "../api";

interface Storage {
  used: number;
  limit: number;
  serverFull: boolean;
}

interface LayoutData {
  /** Guests of the public demo have none. */
  email: string | null;
  projects: Project[];
  storage: Storage;
}

export async function layoutLoader(): Promise<LayoutData> {
  const [{ email }, projects, storage] = await Promise.all([
    api<{ email: string | null }>("/me"),
    api<Project[]>("/projects"),
    api<Storage>("/storage"),
  ]);
  return { email, projects, storage };
}

/** Without this, somebody would only notice that reports are refused when a bug is missing. */
function storageNotice({ used, limit, serverFull }: Storage): string | undefined {
  if (serverFull) return "This server has run out of storage. New reports are not recorded at the moment.";
  const percent = Math.min(Math.floor((used / limit) * 100), 100);
  if (percent < 80) return undefined;
  return `Your storage is ${percent}% full. New reports that do not fit are refused, so delete issues you no longer need.`;
}

export function useLayoutData(): LayoutData {
  return useRouteLoaderData("layout") as LayoutData;
}

export function useProject(): Project | undefined {
  const { projectId } = useParams();
  return useLayoutData().projects.find((project) => project.id === projectId);
}

export function Layout() {
  const { email, projects, storage } = useLayoutData();
  const { projectId } = useParams();
  const page = useMatches().at(-1)?.loaderData as Partial<Issue> | undefined;
  const navigate = useNavigate();
  const current = projectId ?? page?.projectId ?? "";
  const notice = storageNotice(storage);

  return (
    <div className="page">
      <nav className="top" aria-label="Main">
        <Link to="/" className="brand">
          Bug Replay
        </Link>
        {projects.length > 0 && (
          <select
            aria-label="Project"
            value={current}
            onChange={(event) => navigate(event.target.value ? `/projects/${event.target.value}` : "/projects/new")}
          >
            {!current && <option value="">New project</option>}
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        )}
        {current && <Link to={`/projects/${current}/setup`}>Setup</Link>}
        {email ? <Link to="/projects/new">New project</Link> : <a href="/shop/">Demo shop</a>}
        <span className="account">{email ?? "Guest"}</span>
        <Form method="post" action="/logout">
          <button>Sign out</button>
        </Form>
      </nav>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <Outlet />
    </div>
  );
}
