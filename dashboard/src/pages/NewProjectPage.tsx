import { Form, redirect, useNavigation, type ActionFunctionArgs } from "react-router";
import { api, type Project } from "../api";

export async function newProjectAction({ request }: ActionFunctionArgs) {
  const form = await request.formData();
  const project = await api<Project>("/projects", "POST", { name: form.get("name") });
  return redirect(`/projects/${project.id}/setup`);
}

export function NewProjectPage() {
  const busy = useNavigation().state !== "idle";
  return (
    <main className="narrow">
      <h1>New project</h1>
      <p>Use one project for each website, so their bugs stay apart.</p>
      <Form method="post" className="stack">
        <label>
          Name
          <input name="name" required maxLength={80} pattern=".*\S.*" autoComplete="off" placeholder="My shop" autoFocus />
        </label>
        <button className="primary" disabled={busy}>
          Create project
        </button>
      </Form>
    </main>
  );
}
