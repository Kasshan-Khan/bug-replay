import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, redirect } from "react-router";
import { RouterProvider } from "react-router/dom";
import { api, settings, signedIn, type Project } from "./api";
import { DemoPage, startDemoAction } from "./pages/DemoPage";
import { ErrorPage } from "./pages/ErrorPage";
import { IssuePage, issueAction, issueLoader } from "./pages/IssuePage";
import { IssuesPage, issuesLoader } from "./pages/IssuesPage";
import { Layout, layoutLoader } from "./pages/Layout";
import { NewProjectPage, newProjectAction } from "./pages/NewProjectPage";
import { SetupPage, setupAction } from "./pages/SetupPage";
import { SignInPage, signInAction, signOutAction, signUpAction } from "./pages/SignInPage";
import "../../src/player/player.css";
import "./styles.css";

const signUpRoute = { path: "/signup", element: <SignInPage key="signup" mode="signup" />, action: signUpAction };
const demoRoute = { path: "/demo", element: <DemoPage />, action: startDemoAction };

const router = createBrowserRouter([
  {
    errorElement: <ErrorPage />,
    hydrateFallbackElement: <></>,
    children: [
      { path: "/login", element: <SignInPage key="login" mode="login" />, action: signInAction },
      ...(settings.signup ? [signUpRoute] : []),
      ...(settings.demo ? [demoRoute] : []),
      { path: "/logout", action: signOutAction },
      {
        id: "layout",
        path: "/",
        element: <Layout />,
        loader: signedIn(layoutLoader),
        children: [
          {
            index: true,
            loader: signedIn(async () => {
              const [first] = await api<Project[]>("/projects");
              return redirect(first ? `/projects/${first.id}` : "/projects/new");
            }),
          },
          { path: "projects/new", element: <NewProjectPage />, action: signedIn(newProjectAction) },
          { path: "projects/:projectId", element: <IssuesPage />, loader: signedIn(issuesLoader) },
          { path: "projects/:projectId/setup", element: <SetupPage />, action: signedIn(setupAction) },
          {
            path: "issues/:issueId",
            element: <IssuePage />,
            loader: signedIn(issueLoader),
            action: signedIn(issueAction),
          },
          {
            path: "reports/:reportId",
            loader: signedIn(async ({ params }: { params: { reportId?: string }; request: Request }) => {
              const { id, issueId } = await api<{ id: string; issueId: string }>(`/reports/${params.reportId}`);
              return redirect(`/issues/${issueId}?report=${id}`);
            }),
          },
        ],
      },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
