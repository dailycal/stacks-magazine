/**
 * The bottom "Unpushed changes" bar, and its Push and Discard dialogs.
 *
 * Push lists every file that will be added, modified or deleted, suggests a
 * commit message from the change log, and commits everything as the signed-in
 * editor. It first runs the site build's content checks (repo/validate.ts),
 * and won't push changes that would break the build.
 */
import { useEffect, useMemo, useState } from "react";
import { COMMIT_PREFIX, defaultCommitMessage } from "../repo/changes";
import { newProblems } from "../repo/validate";
import { explainWriteError } from "../lib/auth";
import { repoFullName } from "../lib/config";
import { useWorkspace } from "../lib/hooks";
import { ConflictError } from "../lib/push";
import { Spinner } from "./fields";
import { Modal } from "./Modal";

/** Formats a byte count ("1.2 MB"). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function PushBar() {
  const ws = useWorkspace();
  const [dialog, setDialog] = useState<"push" | "discard" | null>(null);
  const [pushedUrl, setPushedUrl] = useState<string | null>(null);

  // Warn before closing the tab with unpushed changes.
  useEffect(() => {
    if (!ws.hasChanges) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [ws.hasChanges]);

  const count = ws.pendingFiles().length;

  return (
    <>
      {ws.hasChanges && (
        <div className="pushbar">
          <div className="pushbar-label">
            Unpushed changes
            <span className="pushbar-count">
              {count} file{count === 1 ? "" : "s"}, saved in this browser
            </span>
          </div>
          <button className="btn btn-ghost" onClick={() => setDialog("discard")}>
            Discard
          </button>
          <button className="btn btn-primary" onClick={() => setDialog("push")}>
            Push…
          </button>
        </div>
      )}
      {dialog === "push" && (
        <PushDialog
          onClose={() => setDialog(null)}
          onPushed={(url) => {
            setDialog(null);
            setPushedUrl(url);
          }}
        />
      )}
      {dialog === "discard" && <DiscardDialog onClose={() => setDialog(null)} />}
      {pushedUrl && <PushedDialog url={pushedUrl} onClose={() => setPushedUrl(null)} />}
    </>
  );
}

function PushDialog({ onClose, onPushed }: { onClose: () => void; onPushed: (url: string) => void }) {
  const ws = useWorkspace();
  const files = ws.pendingFiles();
  const [message, setMessage] = useState(() => defaultCommitMessage(ws.drafts.changes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What would fail the site's build with these changes (and doesn't already).
  const problems = useMemo(() => newProblems(ws.baseReader(), ws), [ws, ws.version]);

  const push = async () => {
    setBusy(true);
    setError(null);
    try {
      onPushed(await ws.push(message.trim()));
    } catch (e) {
      setError(e instanceof ConflictError ? e.message : explainWriteError(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Push changes"
      onClose={onClose}
      dismissable={!busy}
      wide
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={push} disabled={busy || !message.trim() || problems.length > 0}>
            {busy && <Spinner />} {busy ? "Pushing…" : "Push to GitHub"}
          </button>
        </>
      }
    >
      {error && <div className="alert">{error}</div>}
      {problems.length > 0 && (
        <div className="alert">
          These changes would make the site's build fail, so they can't be pushed yet:
          <ul className="problem-list">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="muted" style={{ marginTop: 0 }}>
        These files will be committed to {repoFullName} as you. The site rebuilds automatically a few minutes later.
      </p>
      <div className="file-list">
        {files.map((file) => (
          <div className="file-list-row" key={file.path}>
            <span className={`badge badge-${file.status}`}>{file.status}</span>
            <span>{file.path}</span>
            {file.size !== undefined && <span className="muted">{formatBytes(file.size)}</span>}
          </div>
        ))}
      </div>
      <label className="field">
        <span className="label">Commit message</span>
        <div className="input-prefix">
          <span>{COMMIT_PREFIX}</span>
          <input className="input" value={message} onChange={(e) => setMessage(e.target.value)} disabled={busy} />
        </div>
      </label>
    </Modal>
  );
}

function DiscardDialog({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const count = ws.pendingFiles().length;
  return (
    <Modal
      title="Discard all changes?"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-destructive"
            onClick={async () => {
              await ws.discardAll();
              onClose();
            }}
          >
            Discard changes
          </button>
        </>
      }
    >
      This permanently throws away every saved but unpushed change ({count} file{count === 1 ? "" : "s"}), including
      uploaded images. This can't be undone.
    </Modal>
  );
}

function PushedDialog({ url, onClose }: { url: string; onClose: () => void }) {
  return (
    <Modal title="Pushed" onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>Done</button>}>
      <div className="alert alert-success">Your changes were committed to {repoFullName}.</div>
      <p className="muted">
        The site is now rebuilding; changes usually appear within a few minutes. The commit's page on GitHub shows the
        build's progress (its checks).
      </p>
      <div className="row" style={{ flex: "none" }}>
        <a className="btn" href={url} target="_blank" rel="noreferrer">
          View commit ↗
        </a>
      </div>
    </Modal>
  );
}
