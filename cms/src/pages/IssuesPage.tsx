/**
 * The Issues list: every issue with its cover, name and date, newest first.
 */
import { Link } from "react-router";
import { formatIssueDate, ISSUES_JSON } from "../repo/paths";
import { articlesInIssue, issueCoverPath, listIssues } from "../lib/content";
import { useWorkspace } from "../lib/hooks";
import { Preview } from "../components/Image";

export function IssuesPage() {
  const ws = useWorkspace();
  const issues = listIssues(ws);
  const changed = ws.isChanged(ISSUES_JSON);

  return (
    <div className="page">
      <div className="page-header">
        <h1>
          Issues
          <span className="page-header-count">
            {issues.length} issue{issues.length === 1 ? "" : "s"}, newest first
          </span>
        </h1>
        <Link className="btn btn-primary" to="/issues/new">
          New issue
        </Link>
      </div>
      <div className="list">
        {issues.length === 0 && <div className="empty">No issues yet.</div>}
        {issues.map((issue) => {
          const count = articlesInIssue(ws, issue.date).length;
          return (
            <Link className="list-row" to={`/issues/${issue.date}`} key={issue.date}>
              <Preview src={issueCoverPath(issue)} className="thumb thumb-cover" />
              <div className="list-row-main">
                <div className="list-row-title">{issue.issue}</div>
                <div className="list-row-sub">{formatIssueDate(issue.date)}</div>
              </div>
              {changed && ws.drafts.changes.some((c) => c.kind === "issue" && c.path === issue.date) && (
                <span className="badge badge-changed">Unpushed</span>
              )}
              {issue.printSale && Date.parse(issue.printSale.expires) > Date.now() && (
                <span className="badge" title={`Print sale until ${issue.printSale.expires}`}>
                  On sale
                </span>
              )}
              {issue.pdf && (
                <span className="badge" title="Has a print PDF">
                  Print PDF
                </span>
              )}
              <span className="list-row-meta">
                {count} article{count === 1 ? "" : "s"}
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
