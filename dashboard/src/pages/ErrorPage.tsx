import { isRouteErrorResponse, Link, useRouteError } from "react-router";
import { ApiError } from "../api";

export function ErrorPage() {
  const error = useRouteError();
  const missing = (isRouteErrorResponse(error) || error instanceof ApiError) && error.status === 404;
  const message = error instanceof ApiError ? error.message : missing ? "This page does not exist." : undefined;
  return (
    <main className="narrow">
      <h1>{missing ? "Not found" : "This page could not be loaded"}</h1>
      <p>{message ?? "Something went wrong. Reload the page to try again."}</p>
      <p>
        <Link to="/">Go to your issues</Link>
      </p>
    </main>
  );
}
