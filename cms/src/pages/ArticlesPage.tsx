/**
 * The Articles list: every article, most recently published first, 50 per
 * page. Can be searched and filtered by issue (both kept in the URL).
 */
import { Link, useNavigate, useSearchParams } from "react-router";
import { formatIssueDate } from "../repo/paths";
import { listArticles, listIssues } from "../lib/content";
import { useWorkspace } from "../lib/hooks";

const PAGE_SIZE = 50;

// Filter value for articles outside any issue.
const NO_ISSUE = "none";

export function ArticlesPage() {
  const ws = useWorkspace();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const issueFilter = params.get("issue") ?? "";

  /** Updates URL params (resetting to page 1 unless the page itself changes). */
  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!("page" in changes)) next.delete("page");
    setParams(next, { replace: true });
  };

  const needle = query.trim().toLowerCase();
  const articles = listArticles(ws).filter((article) => {
    if (issueFilter === NO_ISSUE ? article.issue !== null : issueFilter && article.issue !== issueFilter) return false;
    if (!needle) return true;
    const fm = article.frontmatter;
    return [fm?.title, fm?.subheadline, fm?.section, article.baseName, ...(fm?.authors ?? [])]
      .some((text) => text?.toLowerCase().includes(needle));
  });

  const pageCount = Math.max(1, Math.ceil(articles.length / PAGE_SIZE));
  const page = Math.min(pageCount, Math.max(1, Number(params.get("page")) || 1));
  const visible = articles.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page page-wide">
      <div className="page-header">
        <h1>
          Articles
          <span className="page-header-count">Most recently published first</span>
        </h1>
        <Link className="btn btn-primary" to="/articles/new">
          New article
        </Link>
      </div>

      <div className="toolbar-row">
        <input
          className="input"
          type="search"
          style={{ flex: 1, maxWidth: 360 }}
          placeholder="Search by title, author or section"
          value={query}
          onChange={(e) => update({ q: e.target.value })}
        />
        <select className="select" style={{ width: 200 }} value={issueFilter} onChange={(e) => update({ issue: e.target.value })}>
          <option value="">All issues</option>
          <option value={NO_ISSUE}>No issue</option>
          {listIssues(ws).map((issue) => (
            <option key={issue.date} value={issue.date}>
              {issue.issue} · {formatIssueDate(issue.date)}
            </option>
          ))}
        </select>
      </div>

      <div>
        {visible.length === 0 ? (
          <div className="empty">{needle || issueFilter ? "No matching articles." : "No articles yet."}</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Section</th>
                <th>Issue</th>
                <th>Authors</th>
                <th>Published</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((article) => {
                const fm = article.frontmatter;
                const href = `/articles/edit?path=${encodeURIComponent(article.path)}`;
                return (
                  <tr key={article.path} onClick={() => navigate(href)}>
                    <td className="cell-title">
                      <Link to={href} style={{ textDecoration: "none" }} onClick={(e) => e.stopPropagation()}>
                        {fm?.title || article.baseName}
                      </Link>{" "}
                      {article.changed && <span className="badge badge-changed">Unpushed</span>}
                      {article.error && <span className="badge badge-error" title={article.error}>Invalid</span>}
                    </td>
                    <td className="cell-muted">{fm?.section}</td>
                    <td className="cell-muted">{article.issue ? formatIssueDate(article.issue) : "—"}</td>
                    <td className="cell-muted" style={{ whiteSpace: "normal" }}>
                      {fm?.authors.join(", ")}
                    </td>
                    <td className="cell-muted">{fm?.publishDate}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="pagination">
        <span>
          {articles.length === 0
            ? "0 articles"
            : `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, articles.length)} of ${articles.length} articles`}
        </span>
        <div className="pagination-buttons">
          <button className="btn btn-sm" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
            ← Previous
          </button>
          <button className="btn btn-sm" disabled={page >= pageCount} onClick={() => update({ page: String(page + 1) })}>
            Next →
          </button>
        </div>
      </div>
    </div>
  );
}
