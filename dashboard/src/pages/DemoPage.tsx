import { Form, Link, redirectDocument, useActionData, useNavigation } from "react-router";
import { api, ApiError } from "../api";

const SOURCE = "https://github.com/Kasshan-Khan/bug-replay";

/** Gives the visitor a guest account and sends them to the shop. */
export async function startDemoAction() {
  try {
    await api("/demo", "POST");
  } catch (error) {
    if (error instanceof ApiError) return error.message;
    throw error;
  }
  return redirectDocument("/shop/");
}

export function DemoPage() {
  const error = useActionData() as string | undefined;
  const busy = useNavigation().state !== "idle";
  return (
    <main className="narrow demo">
      <h1>See what a user saw before your website broke</h1>
      <p>
        Bug Replay records the run-up to a JavaScript error and plays it back. Try it on a small shop that has a real
        bug in it:
      </p>
      <ol>
        <li>
          Add the kettle and the mug, then apply the code <strong>BREW10</strong>.
        </li>
        <li>Remove the kettle and place the order. Nothing happens, and you get no reason why.</li>
        <li>Open the replay and watch what went wrong.</li>
      </ol>
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
      <Form method="post">
        <button className="primary" disabled={busy}>
          Open the demo shop
        </button>
      </Form>
      <p>
        Have an account? <Link to="/login">Sign in</Link>
      </p>
      <p>
        <small>
          You do not need an account. Only you can see your recordings. They expire after a day and are then deleted.{" "}
          <a href={SOURCE}>Source code</a>
        </small>
      </p>
    </main>
  );
}
