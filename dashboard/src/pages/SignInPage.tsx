import { Form, Link, redirect, useActionData, useNavigation, useSearchParams, type ActionFunctionArgs } from "react-router";
import { api, ApiError, safeNext, settings } from "../api";

const submitTo = (path: string) => async ({ request }: ActionFunctionArgs) => {
  const form = await request.formData();
  try {
    await api(path, "POST", { email: form.get("email"), password: form.get("password") });
  } catch (error) {
    if (error instanceof ApiError) return error.message;
    throw error;
  }
  return redirect(safeNext(new URL(request.url).searchParams.get("next")));
};
export const signInAction = submitTo("/auth/login");
export const signUpAction = submitTo("/auth/signup");

export async function signOutAction() {
  await api("/auth/logout", "POST");
  return redirect("/");
}

export function SignInPage({ mode }: { mode: "login" | "signup" }) {
  const error = useActionData() as string | undefined;
  const busy = useNavigation().state !== "idle";
  const [params] = useSearchParams();
  const isNew = mode === "signup";
  const query = params.size ? `?${params}` : "";

  return (
    <main className="narrow">
      <h1>{isNew ? "Create your account" : "Sign in to Bug Replay"}</h1>
      {isNew && <p>See what your users saw before your website broke.</p>}
      <Form method="post" className="stack">
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required autoFocus />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={isNew ? "new-password" : "current-password"}
            minLength={10}
            maxLength={200}
            required
          />
          {isNew && <small>At least 10 characters.</small>}
        </label>
        {error && (
          <p className="problem" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {isNew ? "Create account" : "Sign in"}
        </button>
      </Form>
      {settings.signup && (
        <p>
          {isNew ? "Already have an account? " : "New here? "}
          <Link to={(isNew ? "/login" : "/signup") + query}>{isNew ? "Sign in" : "Create an account"}</Link>
        </p>
      )}
      {settings.demo && (
        <p>
          Just looking? <Link to="/demo">Try the demo</Link>
        </p>
      )}
    </main>
  );
}
