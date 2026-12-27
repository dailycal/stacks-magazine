/**
 * Browser app entry: signs in with the stored GitHub token (or asks for one),
 * loads the workspace, and renders the routes.
 */
// The site's article styles first, so the CMS's own styles can build on them.
import "virtual:site-styles.css";
import { StrictMode, useCallback, useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import {
  AuthError,
  CLASSIC_TOKEN_URL,
  FINE_GRAINED_TOKEN_URL,
  signIn,
  signOut,
  storedToken,
  verifyToken,
  type Session,
} from "./lib/auth";
import { repoConfig } from "./lib/config";
import { SessionContext } from "./lib/hooks";
import { workspace } from "./lib/workspace";
import { Spinner } from "./components/fields";
import { Layout } from "./components/Layout";
import { IssuesPage } from "./pages/IssuesPage";
import { IssueEditor } from "./pages/IssueEditor";
import { ArticlesPage } from "./pages/ArticlesPage";
import { ArticleEditor } from "./pages/ArticleEditor";
import { CartoonsPage } from "./pages/CartoonsPage";
import { CartoonEditor } from "./pages/CartoonEditor";
import { MastheadPage } from "./pages/MastheadPage";
import { NavigationPage } from "./pages/NavigationPage";
import { RedirectsPage } from "./pages/RedirectsPage";
import { SectionsPage } from "./pages/SectionsPage";
import "./styles.css";

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { index: true, element: <Navigate to="/articles" replace /> },
      { path: "issues", element: <IssuesPage /> },
      { path: "issues/new", element: <IssueEditor /> },
      { path: "issues/:date", element: <IssueEditor /> },
      { path: "articles", element: <ArticlesPage /> },
      { path: "articles/new", element: <ArticleEditor /> },
      { path: "articles/edit", element: <ArticleEditor /> },
      { path: "cartoons", element: <CartoonsPage /> },
      { path: "cartoons/new", element: <CartoonEditor /> },
      { path: "cartoons/:slug", element: <CartoonEditor /> },
      { path: "masthead", element: <MastheadPage /> },
      { path: "sections", element: <SectionsPage /> },
      { path: "navigation", element: <NavigationPage /> },
      { path: "redirects", element: <RedirectsPage /> },
      { path: "*", element: <Navigate to="/articles" replace /> },
    ],
  },
]);

type State =
  | { status: "loading" }
  | { status: "signin"; message: string | null }
  | { status: "error"; message: string }
  | { status: "ready"; session: Session };

function App() {
  const [state, setState] = useState<State>({ status: "loading" });

  /** Loads the repo as the given (verified) session. */
  const start = useCallback(async (session: Session) => {
    setState({ status: "loading" });
    try {
      await workspace.load(session.github);
      setState({ status: "ready", session });
    } catch (error) {
      setState({ status: "error", message: (error as Error).message });
    }
  }, []);

  /** Signs in with the stored token, if there is one. */
  const resume = useCallback(async () => {
    const token = storedToken();
    if (!token) {
      setState({ status: "signin", message: null });
      return;
    }
    setState({ status: "loading" });
    try {
      await start(await verifyToken(token));
    } catch (error) {
      if (error instanceof AuthError) {
        // The stored token stopped working (expired, revoked, access removed).
        signOut();
        setState({ status: "signin", message: error.message });
      } else {
        setState({ status: "error", message: (error as Error).message });
      }
    }
  }, [start]);

  useEffect(() => {
    resume();
  }, [resume]);

  const handleSignOut = useCallback(() => {
    signOut();
    setState({ status: "signin", message: null });
  }, []);

  switch (state.status) {
    case "loading":
      return (
        <div className="center-screen">
          <Spinner />
        </div>
      );
    case "signin":
      return <SignInScreen initialMessage={state.message} onSignedIn={start} />;
    case "error":
      return (
        <div className="center-screen">
          <div className="login-card">
            <h1>Couldn't load the CMS</h1>
            <p>{state.message}</p>
            <div className="row" style={{ justifyContent: "center" }}>
              <button className="btn" onClick={handleSignOut}>
                Sign out
              </button>
              <button className="btn btn-primary" onClick={resume}>
                Retry
              </button>
            </div>
          </div>
        </div>
      );
    case "ready":
      return (
        <SessionContext.Provider value={{ ...state.session, signOut: handleSignOut }}>
          <RouterProvider router={router} />
        </SessionContext.Provider>
      );
  }
}

/** Asks for a GitHub token, explaining how to make one. */
function SignInScreen({ initialMessage, onSignedIn }: { initialMessage: string | null; onSignedIn: (session: Session) => void }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(initialMessage);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      onSignedIn(await signIn(token));
    } catch (error) {
      setMessage((error as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="center-screen">
      <div className="login-card login-card-wide">
        <img src="/favicon.png" alt="" />
        <h1>Stacks CMS</h1>
        <p style={{ textAlign: "left" }}>
          This content management system is intended only for editors of The Daily Californian. If you are not
          authorized to use this site, please exit.
        </p>
        <p style={{ textAlign: "left", marginBottom: 6 }}>
          <strong>Authentication steps:</strong>
        </p>
        <ol className="login-steps">
          <li>
            <a href={FINE_GRAINED_TOKEN_URL} target="_blank" rel="noreferrer">
              Create a fine-grained token on GitHub ↗
            </a>
            . The link fills in most of the form: check that <strong>Resource owner</strong> is{" "}
            <span className="mono">{repoConfig.owner}</span>, then under <strong>Repository access</strong> choose{" "}
            <em>Only select repositories</em> → <span className="mono">{repoConfig.name}</span>. Leave{" "}
            <strong>Contents</strong> at <em>Read and write</em>, and generate the token.
          </li>
          <li>Save this token somewhere safe, like a password manager.</li>
          <li>Paste the token below. It is stored only locally in your browser.</li>
        </ol>
        <p className="hint" style={{ textAlign: "left" }}>
          If <span className="mono">{repoConfig.owner}</span> isn't listed as a resource owner (you're an outside
          collaborator on the repo), use a{" "}
          <a href={CLASSIC_TOKEN_URL} target="_blank" rel="noreferrer">
            classic token with the public_repo scope ↗
          </a>{" "}
          instead.
        </p>

        <form className="stack" onSubmit={submit}>
          {message && <div className="alert">{message}</div>}
          <input
            className="input input-mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="github_pat_…"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            aria-label="GitHub token"
          />
          <button className="btn btn-primary" type="submit" disabled={busy || !token.trim()} style={{ width: "100%" }}>
            {busy && <Spinner />} Sign in
          </button>
        </form>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
