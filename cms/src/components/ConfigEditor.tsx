/**
 * The page around a form that edits one of the site's config files (the
 * masthead, sections, navigation or redirects): title, save and discard, and unsaved-edit warnings.
 */
import { useState, type ReactNode } from "react";
import { ValidationError } from "../lib/content";
import { useUnsavedGuard, useWorkspace } from "../lib/hooks";
import type { Workspace } from "../lib/workspace";
import { Spinner } from "./fields";

interface ConfigEditorProps<T> {
  title: string;
  /** Reads the saved value; may throw if the file is missing or unreadable. */
  read: (ws: Workspace) => T;
  save: (ws: Workspace, value: T) => Promise<void>;
  /** Notes under the save button, a paragraph each. */
  notes?: ReactNode[];
  /** The form. */
  children: (value: T, onChange: (value: T) => void) => ReactNode;
}

export function ConfigEditor<T>({ title, read, save, notes = [], children }: ConfigEditorProps<T>) {
  const ws = useWorkspace();
  // The edited value, or null while it's as saved.
  const [edits, setEdits] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  let saved: T | null = null;
  let loadError = "";
  try {
    saved = read(ws);
  } catch (e) {
    loadError = (e as Error).message;
  }

  const value = edits ?? saved;
  const dirty = edits !== null && JSON.stringify(edits) !== JSON.stringify(saved);
  useUnsavedGuard(dirty && !saving);

  const header = (
    <div className="page-header">
      <h1>{title}</h1>
    </div>
  );

  if (value === null) {
    return (
      <div className="page">
        {header}
        <div className="alert">This can't be edited here: {loadError}</div>
      </div>
    );
  }

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await save(ws, value);
      setEdits(null);
    } catch (e) {
      setError(e instanceof ValidationError ? e.message : `Couldn't save: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    if (!window.confirm(`Discard your edits to the ${title.toLowerCase()}?`)) return;
    setEdits(null);
    setError(null);
  };

  return (
    <div className="page">
      {header}
      <div className="editor-layout">
        <div>{children(value, setEdits)}</div>
        <aside className="editor-aside">
          <div className="panel">
            {error && <div className="alert">{error}</div>}
            <div className="editor-actions">
              <button className="btn btn-ghost" onClick={discard} disabled={!dirty || saving}>
                Discard
              </button>
              <button className="btn btn-primary" onClick={handleSave} disabled={!dirty || saving}>
                {saving && <Spinner />} Save
              </button>
            </div>
            <p className="editor-note">Changes are saved locally until pushed.</p>
            {notes.map((note, i) => (
              <p className="editor-note" key={i}>
                {note}
              </p>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
