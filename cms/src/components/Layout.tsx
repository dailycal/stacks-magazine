/**
 * The app shell: sidebar navigation on the left, the current page on the
 * right, and the "Unpushed changes" bar along the bottom when there are drafts.
 */
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { repoFullName, repoUrl, SITE_URL } from "../lib/config";
import { useSession, useWorkspace } from "../lib/hooks";
import { Modal } from "./Modal";
import { PushBar } from "./PushBar";

const NAV = [
  { to: "/issues", label: "Issues" },
  { to: "/articles", label: "Articles" },
  { to: "/cartoons", label: "Cartoons" },
];

// Pages that edit the site's configuration files, under the "Config" dropdown.
const CONFIG_NAV = [
  { to: "/masthead", label: "Masthead" },
  { to: "/sections", label: "Sections" },
  { to: "/navigation", label: "Navigation" },
  { to: "/redirects", label: "Redirects" },
];

export function Layout() {
  const session = useSession();
  const ws = useWorkspace();
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  return (
    <div className="app">
      <aside className="sidebar">
        <NavLink to="/" className="sidebar-brand">
          <img src="/favicon.png" alt="" />
          <span className="sidebar-brand-name">Stacks</span>
          <span className="sidebar-brand-tag">CMS</span>
        </NavLink>
        <div className="sidebar-brand-repo">{repoFullName}</div>
        <nav className="nav">
          {NAV.map(({ to, label }) => (
            <NavLink key={to} to={to} className="nav-link">
              {label}
            </NavLink>
          ))}
          <ConfigNav />
        </nav>
        <nav className="nav nav-secondary">
          <a className="nav-link" href={SITE_URL} target="_blank" rel="noreferrer">
            View the site ↗
          </a>
          {/* The content repo this CMS edits, on GitHub. */}
          <a className="nav-link" href={repoUrl} target="_blank" rel="noreferrer">
            View repo on GitHub ↗
          </a>
        </nav>
        <div className="sidebar-footer">
          <img className="avatar" src={session.user.avatarUrl} alt="" />
          <div className="sidebar-user">
            <div>{session.user.name ?? session.user.login}</div>
            <div className="sidebar-user-login">@{session.user.login}</div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={() => setConfirmSignOut(true)}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
      <PushBar />
      {confirmSignOut && (
        <Modal
          title="Sign out?"
          onClose={() => setConfirmSignOut(false)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setConfirmSignOut(false)}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={session.signOut}>
                Sign out
              </button>
            </>
          }
        >
          This forgets your GitHub token in this browser; you'll need to paste it (or a new one) to sign in again.
          {ws.hasChanges && " Your unpushed changes stay saved in this browser."} To stop the token working
          everywhere, delete it in your GitHub settings.
        </Modal>
      )}
    </div>
  );
}

/** The sidebar's "Config" dropdown. Starts open on one of its own pages. */
function ConfigNav() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(() => CONFIG_NAV.some(({ to }) => pathname.startsWith(to)));
  return (
    <>
      <button type="button" className="nav-link nav-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        Config
        <ChevronRight aria-hidden />
      </button>
      {open &&
        CONFIG_NAV.map(({ to, label }) => (
          <NavLink key={to} to={to} className="nav-link nav-sub">
            {label}
          </NavLink>
        ))}
    </>
  );
}
