/**
 * The Cartoons list: every editorial cartoon, newest first.
 */
import { Link } from "react-router";
import { listCartoons } from "../lib/content";
import { useWorkspace } from "../lib/hooks";
import { Preview } from "../components/Image";

export function CartoonsPage() {
  const ws = useWorkspace();
  const cartoons = listCartoons(ws);

  return (
    <div className="page">
      <div className="page-header">
        <h1>
          Cartoons
          <span className="page-header-count">
            {cartoons.length} editorial cartoon{cartoons.length === 1 ? "" : "s"}, newest first
          </span>
        </h1>
        <Link className="btn btn-primary" to="/cartoons/new">
          New cartoon
        </Link>
      </div>
      <div className="list">
        {cartoons.length === 0 && <div className="empty">No cartoons yet.</div>}
        {cartoons.map(({ path, cartoon, image, error, changed }) => (
          <Link className="list-row" to={`/cartoons/${cartoon.slug}`} key={path}>
            <Preview src={image} className="thumb" />
            <div className="list-row-main">
              <div className="list-row-title">{cartoon.title}</div>
              <div className="list-row-sub">
                By {cartoon.author} · {cartoon.date}
              </div>
            </div>
            {changed && <span className="badge badge-changed">Unpushed</span>}
            {error && <span className="badge badge-error" title={error}>Invalid</span>}
            {!image && <span className="badge badge-error">No image</span>}
          </Link>
        ))}
      </div>
    </div>
  );
}
