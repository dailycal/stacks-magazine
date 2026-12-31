/**
 * Adding or editing an issue: name, month/year, cover image (and its artist),
 * the print PDF's URL, and an optional print sale.
 */
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { MONTHS, formatIssueDate, issueDate, parseIssueDate, type Month } from "../repo/paths";
import type { PrintSale } from "../repo/types";
import { ValidationError, articlesInIssue, customPlacementArticles, deleteIssue, issueCoverPath, readIssues, saveIssue } from "../lib/content";
import type { Workspace } from "../lib/workspace";
import { useUnsavedGuard, useWorkspace } from "../lib/hooks";
import { isoToPacificInput, pacificInputToIso } from "../lib/time";
import { Field, Spinner } from "../components/fields";
import { ImageField } from "../components/Image";
import { Modal } from "../components/Modal";

/** The print sale form; `price` is the input's text. */
interface SaleForm {
  paymentLink: string;
  price: string;
  color: string;
  expires: string;
}

interface FormState {
  name: string;
  month: Month;
  year: string;
  cover: string;
  coverAuthor: string;
  pdf: string;
  sale: SaleForm | null;
}

// A new sale's defaults: the site's pink, ending in about a month.
function newSale(): SaleForm {
  const end = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const date = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, "0")}-${String(end.getDate()).padStart(2, "0")}`;
  return { paymentLink: "", price: "5", color: "#fe3778", expires: pacificInputToIso(`${date}T23:59:59`) };
}

/** The form's state for an issue (or defaults for a new one). */
function formFor(ws: Workspace, date: string | null): FormState | null {
  if (!date) {
    const now = new Date();
    return { name: "", month: MONTHS[now.getMonth()], year: String(now.getFullYear()), cover: "", coverAuthor: "", pdf: "", sale: null };
  }
  const issue = readIssues(ws).find((i) => i.date === date);
  const parsed = issue && parseIssueDate(issue.date);
  if (!issue || !parsed) return null;
  const sale = issue.printSale;
  return {
    name: issue.issue,
    month: parsed.month,
    year: String(parsed.year),
    cover: issueCoverPath(issue),
    coverAuthor: issue.coverAuthor,
    pdf: issue.pdf,
    sale: sale ? { paymentLink: sale.paymentLink, price: String(sale.price), color: sale.color, expires: sale.expires } : null,
  };
}

/** The print sale as saved. */
function toPrintSale(sale: SaleForm | null): PrintSale | null {
  if (!sale) return null;
  return { paymentLink: sale.paymentLink.trim(), price: Number(sale.price), color: sale.color.trim(), expires: sale.expires };
}

/** Route element: a fresh form per issue. */
export function IssueEditor() {
  const { date = null } = useParams();
  return <IssueForm key={date ?? "new"} originalDate={date} />;
}

function IssueForm({ originalDate }: { originalDate: string | null }) {
  const ws = useWorkspace();
  const navigate = useNavigate();
  const existing = originalDate ? readIssues(ws).find((issue) => issue.date === originalDate) : null;

  const [initial, setInitial] = useState(() => formFor(ws, originalDate));
  const [form, setForm] = useState<FormState>(() => initial ?? formFor(ws, null)!);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  useUnsavedGuard(dirty && !saving);

  if (!initial) {
    return (
      <div className="page">
        <div className="empty">
          This issue doesn't exist. <Link to="/issues">Back to issues</Link>
        </div>
      </div>
    );
  }

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const setSale = (change: Partial<SaleForm>) => setForm((f) => ({ ...f, sale: f.sale && { ...f.sale, ...change } }));
  const date = issueDate(form.month, form.year);
  const customArticles = originalDate ? customPlacementArticles(ws, originalDate) : [];
  const dateLocked = customArticles.length > 0;
  const articleCount = originalDate ? articlesInIssue(ws, originalDate).length : 0;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveIssue(ws, {
        originalDate,
        name: form.name,
        date,
        coverAuthor: form.coverAuthor,
        cover: form.cover,
        pdf: form.pdf,
        printSale: toPrintSale(form.sale),
      });
      if (date !== originalDate) {
        navigate(`/issues/${date}`, { replace: true });
      } else {
        const saved = formFor(ws, date)!;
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
    if (!dirty || window.confirm("Discard your edits to this issue?")) setForm(initial!);
  };

  const remove = async () => {
    try {
      await deleteIssue(ws, originalDate!);
      navigate("/issues");
    } catch (e) {
      setConfirmDelete(false);
      setError((e as Error).message);
    }
  };

  return (
    <div className="page">
      <Link className="page-header-back" to="/issues">
        ← All issues
      </Link>
      <div className="page-header">
        <h1>
          {existing ? existing.issue : "New issue"}
          {existing && <span className="page-header-count">{formatIssueDate(existing.date)}</span>}
        </h1>
      </div>
      {error && <div className="alert">{error}</div>}
      {dateLocked && (
        <div className="alert alert-warning">
          This issue's date can't be changed, because it has {customArticles.length === 1 ? "an article" : "articles"}{" "}
          rendered outside of the default templates (custom placement):
          <ul className="alert-list">
            {customArticles.map(({ path, slug, title }) => (
              <li key={path}>
                <span className="mono">{slug}</span> – <Link to={`/articles/edit?path=${encodeURIComponent(path)}`}>{title}</Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="editor-layout">
        <div>
          <section className="panel">
            <h2 className="section-heading">Details</h2>
            <Field label="Issue name" hint='The display label, e.g. "Issue III".'>
              <input className="input" value={form.name} placeholder="Issue III" onChange={(e) => set("name", e.target.value)} />
            </Field>
            <Field label="Issue date">
              <div className="row">
                <select className="select" value={form.month} disabled={dateLocked} onChange={(e) => set("month", e.target.value as Month)}>
                  {MONTHS.map((month) => (
                    <option key={month} value={month}>
                      {month[0].toUpperCase() + month.slice(1)}
                    </option>
                  ))}
                </select>
                <input
                  className="input"
                  type="number"
                  min={2000}
                  max={2100}
                  value={form.year}
                  disabled={dateLocked}
                  onChange={(e) => set("year", e.target.value)}
                />
              </div>
            </Field>
            {originalDate && date !== originalDate && articleCount > 0 && (
              <div className="alert alert-warning">
                Changing the date moves this issue's {articleCount} article{articleCount === 1 ? "" : "s"} and their
                images from <span className="mono">issue-{originalDate}</span> to <span className="mono">issue-{date}</span>,
                which changes their URLs.
              </div>
            )}
          </section>

          <section className="panel">
            <h2 className="section-heading">Cover</h2>
            <Field label="Cover image">
              <ImageField value={form.cover} onChange={(src) => set("cover", src)} removable={false} />
            </Field>
            <Field label="Cover artist" optional>
              <input className="input" value={form.coverAuthor} placeholder="Name" onChange={(e) => set("coverAuthor", e.target.value)} />
            </Field>
          </section>

          <section className="panel">
            <h2 className="section-heading">Print PDF</h2>
            <Field
              label="PDF URL"
              optional
              hint={
                <>
                  Leave empty for a digital-only issue. Shrink the printer's PDF with{" "}
                  <span className="mono">npm run optimize-pdf</span>, upload it to the media.dailycal.org R2 bucket in the
                  Cloudflare dashboard, then paste its URL here (see the site's README).
                </>
              }
            >
              <input
                className="input input-mono"
                value={form.pdf}
                placeholder="https://media.dailycal.org/stacks-magazine/issues/…"
                onChange={(e) => set("pdf", e.target.value)}
              />
            </Field>
          </section>

          <section className="panel">
            <h2 className="section-heading">Print sale</h2>
            {form.sale === null ? (
              <div className="stack">
                <p className="muted" style={{ margin: 0 }}>
                  Selling printed copies adds a bar to every page and an order box to the issue's pages until the sale ends.
                </p>
                <div>
                  <button className="btn btn-sm" onClick={() => set("sale", newSale())}>
                    Add a print sale
                  </button>
                </div>
              </div>
            ) : (
              <>
                <Field label="Stripe payment link">
                  <input
                    className="input input-mono"
                    value={form.sale.paymentLink}
                    placeholder="https://buy.stripe.com/…"
                    onChange={(e) => setSale({ paymentLink: e.target.value })}
                  />
                </Field>
                <div className="row">
                  <Field label="Price (US dollars)">
                    <input
                      className="input"
                      type="number"
                      min={0.01}
                      step={0.01}
                      value={form.sale.price}
                      onChange={(e) => setSale({ price: e.target.value })}
                    />
                  </Field>
                  <Field label="Highlight color">
                    <div className="row" style={{ alignItems: "center" }}>
                      <input
                        className="color-input"
                        type="color"
                        value={/^#[0-9a-fA-F]{6}$/.test(form.sale.color) ? form.sale.color : "#000000"}
                        onChange={(e) => setSale({ color: e.target.value })}
                        aria-label="Pick a color"
                      />
                      <input className="input input-mono" value={form.sale.color} onChange={(e) => setSale({ color: e.target.value })} />
                    </div>
                  </Field>
                </div>
                <Field
                  label="Sale ends (Pacific time)"
                  hint={
                    <>
                      Saved as <span className="mono">{form.sale.expires || "—"}</span>. The sale will be removed from the
                      site once this timestamp passes.
                    </>
                  }
                >
                  <input
                    className="input"
                    type="datetime-local"
                    step={1}
                    value={isoToPacificInput(form.sale.expires)}
                    onChange={(e) => setSale({ expires: pacificInputToIso(e.target.value) })}
                  />
                </Field>
                <div>
                  <button className="btn btn-sm btn-ghost btn-danger" onClick={() => set("sale", null)}>
                    Remove the print sale
                  </button>
                </div>
              </>
            )}
          </section>
        </div>

        <aside className="editor-aside">
          <div className="panel">
            <div className="editor-actions">
              <button className="btn btn-ghost" onClick={discard} disabled={!dirty || saving}>
                Discard
              </button>
              <button className="btn btn-primary" onClick={save} disabled={saving || (!dirty && !!existing)}>
                {saving && <Spinner />} Save
              </button>
            </div>
            <p className="editor-note">Changes are saved locally until pushed.</p>
          </div>
          {existing && (
            <div className="panel stack">
              <span className="muted">
                {articleCount} article{articleCount === 1 ? "" : "s"} in this issue.{" "}
                <Link to={`/articles?issue=${originalDate}`}>View them</Link>
              </span>
              <div>
                <button className="btn btn-ghost btn-danger btn-sm" onClick={() => setConfirmDelete(true)}>
                  Delete this issue
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>

      {confirmDelete && (
        <Modal
          title="Delete this issue?"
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
          This removes {existing?.issue} from issues.json and deletes its cover image when you push. Its PDF (if any) stays on R2.
        </Modal>
      )}
    </div>
  );
}
