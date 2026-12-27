import { Form, Link, Outlet, useMatches, useNavigate, useParams, useRouteLoaderData } from "react-router";
import { api, type Issue, type Project } from "../api";

interface LayoutData {
  /** Guests of the public demo have none. */
  email: string | null;
  projects: Project[];
}

export async function layoutLoader(): Promise<LayoutData> {
  const [{ email }, projects] = await Promise.all([api<{ email: string | null }>("/me"), api<Project[]>("/projects")]);
  return { email, projects };
}

export function useLayoutData(): LayoutData {
  return useRouteLoaderData("layout") as LayoutData;
}

export function useProject(): Project | undefined {
  const { projectId } = useParams();
  return useLayoutData().projects.find((project) => project.id === projectId);
}

export function Layout() {
  const { email, projects } = useLayoutData();
  const { projectId } = useParams();
  const page = useMatches().at(-1)?.loaderData as Partial<Issue> | undefined;
  const navigate = useNavigate();
  const current = projectId ?? page?.projectId ?? "";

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
      <Outlet />
    </div>
  );
}
