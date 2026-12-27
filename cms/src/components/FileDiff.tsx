/**
 * A changed file in the push dialog: a row that opens to show what changed,
 * as a diff for text files and before/after pictures for images.
 */
import { ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { splitPath } from "../repo/paths";
import { diffText, type FileDiff } from "../lib/diff";
import { useSession, useWorkspace } from "../lib/hooks";
import { repoImageUrl } from "../lib/repo";
import type { PendingFile } from "../lib/workspace";
import { Preview } from "./Image";

/** Formats a byte count ("1.2 MB"). */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function FileDiffRow({ file }: { file: PendingFile }) {
  const ws = useWorkspace();
  const [open, setOpen] = useState(false);

  const before = ws.baseReader().readText(file.path);
  const after = ws.readText(file.path);
  // Files with no text on either side are images.
  const diff = useMemo(
    () => (before === null && after === null ? null : diffText(before ?? "", after ?? "")),
    [before, after],
  );

  return (
    <div className="file-list-item">
      <button type="button" className="file-list-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight className="file-list-chevron" aria-hidden />
        <span className={`badge badge-${file.status}`}>{file.status}</span>
        <span className="file-list-path">{file.path}</span>
        {diff ? (
          <span className="diff-stat">
            <span className="diff-stat-added">+{diff.added}</span> <span className="diff-stat-deleted">−{diff.deleted}</span>
          </span>
        ) : (
          file.size !== undefined && <span className="muted">{formatBytes(file.size)}</span>
        )}
      </button>
      {open && (diff ? <TextDiff diff={diff} /> : <ImageDiff path={file.path} />)}
    </div>
  );
}

const MARKERS = { context: " ", added: "+", deleted: "-" };

function TextDiff({ diff }: { diff: FileDiff }) {
  return (
    <table className="diff">
      {diff.hunks.map((hunk) => (
        <tbody key={hunk.header}>
          <tr className="diff-hunk">
            <td colSpan={4}>{hunk.header}</td>
          </tr>
          {hunk.lines.map((line, i) => (
            <tr key={i} className={`diff-${line.type}`}>
              <td className="diff-number">{line.before}</td>
              <td className="diff-number">{line.after}</td>
              <td className="diff-marker">{MARKERS[line.type]}</td>
              <td className="diff-text">
                {line.parts.map((part, j) => (part.changed ? <mark key={j}>{part.text}</mark> : part.text))}
              </td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

/** An image as it is on GitHub and as it will be, whichever of them exist. */
function ImageDiff({ path }: { path: string }) {
  const ws = useWorkspace();
  const base = ws.base.assets[path];
  return (
    <div className="diff-images">
      {base && (
        <figure>
          <figcaption className="diff-stat-deleted">Before · {formatBytes(base.size)}</figcaption>
          <BaseImage path={path} sha={base.sha} />
        </figure>
      )}
      {ws.exists(path) && (
        <figure>
          <figcaption className="diff-stat-added">
            {base ? "After" : "Added"} · {formatBytes(ws.source(path)?.size ?? 0)}
          </figcaption>
          <Preview src={path} />
        </figure>
      )}
    </div>
  );
}

/** An image as it is on GitHub, ignoring the drafts (which Preview shows). */
function BaseImage({ path, sha }: { path: string; sha: string }) {
  const { github } = useSession();
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    let cancelled = false;
    repoImageUrl(github, sha, splitPath(path)[1]).then(
      (loaded) => !cancelled && setUrl(loaded),
      () => !cancelled && setUrl(null),
    );
    return () => {
      cancelled = true;
    };
  }, [github, path, sha]);
  if (!url) return <span className="muted">{url === null ? "Couldn't load the image." : "Loading…"}</span>;
  return <img src={url} alt="" />;
}
