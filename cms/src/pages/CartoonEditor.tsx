/**
 * Adding or editing an editorial cartoon: title, slug, author, date and
 * image. The JSON file and image are both named after the slug, as the site
 * requires (see stacks-magazine's src/lib/cartoons.ts).
 */
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { slugify } from "../repo/paths";
import type { Cartoon } from "../repo/types";
import { ValidationError, deleteCartoon, listCartoons, saveCartoon } from "../lib/content";
import { useUnsavedGuard, useWorkspace } from "../lib/hooks";
import type { Workspace } from "../lib/workspace";
import { Field, Spinner } from "../components/fields";
import { ImageField } from "../components/Image";
import { Modal } from "../components/Modal";

interface FormState {
  cartoon: Cartoon;
  image: string;
}

/** The form's state for a cartoon (or defaults for a new one). */
function formFor(ws: Workspace, slug: string | null): FormState | null {
  if (!slug) {
    return { cartoon: { slug: "", title: "", author: "", date: new Date().toISOString().slice(0, 10) }, image: "" };
  }
  const entry = listCartoons(ws).find((c) => c.cartoon.slug === slug);
  return entry ? { cartoon: { ...entry.cartoon }, image: entry.image ?? "" } : null;
}

/** Route element: a fresh form per cartoon. */
export function CartoonEditor() {
  const { slug = null } = useParams();
  return <CartoonForm key={slug ?? "new"} originalSlug={slug} />;
}

function CartoonForm({ originalSlug }: { originalSlug: string | null }) {
  const ws = useWorkspace();
  const navigate = useNavigate();
  const [initial, setInitial] = useState(() => formFor(ws, originalSlug));
  const [form, setForm] = useState<FormState>(() => initial ?? formFor(ws, null)!);
  const [slugTouched, setSlugTouched] = useState(Boolean(originalSlug));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  useUnsavedGuard(dirty && !saving);

  if (!initial) {
    return (
      <div className="page">
        <div className="empty">
          This cartoon doesn't exist. <Link to="/cartoons">Back to cartoons</Link>
        </div>
      </div>
    );
  }

  const set = (change: Partial<Cartoon>) => setForm((f) => ({ ...f, cartoon: { ...f.cartoon, ...change } }));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveCartoon(ws, { originalSlug, cartoon: form.cartoon, image: form.image });
      if (form.cartoon.slug !== originalSlug) {
        navigate(`/cartoons/${form.cartoon.slug}`, { replace: true });
      } else {
        const saved = formFor(ws, originalSlug)!;
        setInitial(saved);
        setForm(saved);
      }
    } catch (e) {
      setError(e instanceof ValidationError ? e.message : `Couldn't save: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    if (!dirty || window.confirm("Discard your edits to this cartoon?")) setForm(initial);
  };

  const remove = async () => {
    await deleteCartoon(ws, originalSlug!);
    navigate("/cartoons");
  };

  return (
    <div className="page">
      <Link className="page-header-back" to="/cartoons">
        ← All cartoons
      </Link>
      <div className="page-header">
        <h1>{originalSlug ? initial.cartoon.title : "New cartoon"}</h1>
      </div>
      {error && <div className="alert">{error}</div>}

      <div className="editor-layout">
        <section className="panel">
          <h2 className="section-heading">Details</h2>
          <Field label="Title">
            <input
              className="input"
              value={form.cartoon.title}
              onChange={(e) => set({ title: e.target.value, ...(slugTouched ? {} : { slug: slugify(e.target.value) }) })}
            />
          </Field>
          <Field label="Slug" hint={<span className="mono">/sections/editorial-cartoons/{form.cartoon.slug}</span>}>
            <input
              className="input input-mono"
              value={form.cartoon.slug}
              onChange={(e) => {
                setSlugTouched(true);
                set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") });
              }}
            />
          </Field>
          <div className="row">
            <Field label="Cartoonist">
              <input className="input" value={form.cartoon.author} onChange={(e) => set({ author: e.target.value })} />
            </Field>
            <Field label="Date">
              <input className="input" type="date" value={form.cartoon.date} onChange={(e) => set({ date: e.target.value })} />
            </Field>
          </div>
          <Field label="Image">
            <ImageField value={form.image} onChange={(image) => setForm((f) => ({ ...f, image }))} removable={false} />
          </Field>
        </section>

        <aside className="editor-aside">
          <div className="panel">
            <div className="editor-actions">
              <button className="btn btn-ghost" onClick={discard} disabled={!dirty || saving}>
                Discard
              </button>
              <button className="btn btn-primary" onClick={save} disabled={saving || (!dirty && !!originalSlug)}>
                {saving && <Spinner />} Save
              </button>
            </div>
            <p className="editor-note">Changes are saved locally until pushed.</p>
          </div>
          {originalSlug && (
            <div className="panel">
              <button className="btn btn-ghost btn-danger btn-sm" onClick={() => setConfirmDelete(true)}>
                Delete this cartoon
              </button>
            </div>
          )}
        </aside>
      </div>

      {confirmDelete && (
        <Modal
          title="Delete this cartoon?"
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button className="btn btn-destructive" onClick={remove}>
                Delete
              </button>
            </>
          }
        >
          “{initial.cartoon.title}” and its image will be deleted when you push.
        </Modal>
      )}
    </div>
  );
}
