import { useState } from "react";
import { Form, redirect, useActionData, useNavigation, type ActionFunctionArgs } from "react-router";
import { api, ApiError, confirmFirst } from "../api";
import { ErrorPage } from "./ErrorPage";
import { useLayoutData, useProject } from "./Layout";

interface Result {
  ok: boolean;
  message: string;
}

export async function setupAction({ request, params }: ActionFunctionArgs): Promise<Result | Response> {
  if (request.method === "DELETE") {
    await api(`/projects/${params.projectId}`, "DELETE");
    return redirect("/");
  }
  const text = String((await request.formData()).get("origins"));
  const allowedOrigins = text.split(/\s+/).filter(Boolean).map((line) => line.replace(/\/+$/, ""));
  const wrong = allowedOrigins.find((origin) => !/^https?:\/\/[^/\s?#@]+$/i.test(origin));
  if (wrong) return { ok: false, message: `"${wrong}" should look like https://shop.example, without a path.` };
  try {
    await api(`/projects/${params.projectId}`, "PATCH", { allowedOrigins });
    return { ok: true, message: "Saved." };
  } catch (error) {
    if (error instanceof ApiError && error.status !== 401) return { ok: false, message: error.message };
    throw error;
  }
}

export function SetupPage() {
  const project = useProject();
  const isGuest = useLayoutData().email === null;
  const result = useActionData() as Result | undefined;
  const busy = useNavigation().state !== "idle";
  const [copied, setCopied] = useState(false);
  if (!project) return <ErrorPage />;

  const snippet = `<script src="${location.origin}/bug-replay.js" data-key="${project.publicKey}"></script>`;
  const copy = () => navigator.clipboard.writeText(snippet).then(() => setCopied(true), () => setCopied(false));

  return (
    <main className="narrow wide">
      <h1>Set up {project.name}</h1>
      <section>
        <h2>Add the script</h2>
        <p>Put this first in the &lt;head&gt; of every page. It sends a recording only when an error happens.</p>
        <pre tabIndex={0}>{snippet}</pre>
        <button onClick={copy}>{copied ? "Copied" : "Copy"}</button>
      </section>
      <section>
        <h2>Protect your users' data</h2>
        <p>Everything typed into a form is masked before it leaves the browser. You can adjust this in your HTML:</p>
        <dl className="attributes">
          <dt>data-replay-mask</dt>
          <dd>Also masks the text inside this element. Use it for names, addresses and messages on the page.</dd>
          <dt>data-replay-block</dt>
          <dd>Replaces the element with an empty box.</dd>
          <dt>data-replay-unmask</dt>
          <dd>Records what is typed here. Passwords and card numbers stay masked.</dd>
        </dl>
      </section>
      <section>
        <h2>Allowed websites</h2>
        <Form method="post" className="stack" key={project.id}>
          <label>
            One address per line. Leave this empty to accept reports from any website.
            <textarea
              name="origins"
              rows={3}
              spellCheck={false}
              placeholder="https://shop.example"
              defaultValue={project.allowedOrigins.join("\n")}
            />
          </label>
          {result && (
            <p className={result.ok ? "success" : "problem"} role="status">
              {result.message}
            </p>
          )}
          <button disabled={busy}>Save</button>
        </Form>
      </section>
      {!isGuest && (
        <section>
          <h2>Delete this project</h2>
          <p>Its issues and recordings go with it. Websites that still have the script keep working.</p>
          <Form method="delete" onSubmit={confirmFirst(`Delete ${project.name} and all its recordings for good?`)}>
            <button disabled={busy}>Delete project</button>
          </Form>
        </section>
      )}
    </main>
  );
}
