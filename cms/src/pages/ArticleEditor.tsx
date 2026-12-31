/**
 * Adding or editing an article.
 *
 * The main column shows the article the way the site renders it, editable in
 * place: section, headline, subheadline, byline, featured image and body (with
 * "Rich Text" and "Code" tabs). The sidebar holds the rest of the frontmatter,
 * matching the fields in the site's README. Saving writes the .mdx (and any
 * uploaded images) as drafts; see saveArticle in lib/content.ts.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { splitArticle } from "../repo/frontmatter";
import { emptyContext, parseMdx, type MdxContext, type PMNode } from "../repo/mdx";
import { articleImageDir, articlePath, dirOf, formatIssueDate, issueOfFolder, slugify, splitArticlePath } from "../repo/paths";
import type { ArticleFrontmatter } from "../repo/types";
import { SITE_URL } from "../lib/config";
import { ValidationError, articleFile, deleteArticle, listIssues, readSections, saveArticle } from "../lib/content";
import { useUnsavedGuard, useWorkspace } from "../lib/hooks";
import type { Workspace } from "../lib/workspace";
import { Field, Spinner, TagInput } from "../components/fields";
import { ImageField } from "../components/Image";
import { Modal } from "../components/Modal";
import { RichTextEditor } from "../editor/RichTextEditor";
import { CodeEditor } from "../editor/CodeEditor";
import { ArticleFigure, EditorServicesContext } from "../editor/views";

/** Sidebar/headline fields. */
interface Meta {
  slug: string;
  issue: string | null;
  frontmatter: ArticleFrontmatter;
}

/** The body, in whichever tab is active. */
interface Body {
  mode: "rich" | "code";
  doc: PMNode;
  context: MdxContext;
  // Full file source shown in the Code tab, and what it was when the tab
  // opened (to tell whether it was edited).
  code: string;
  codeAtOpen: string;
  // Bumped to remount the rich text editor with a new document.
  docKey: number;
}

const EMPTY_DOC: PMNode = { type: "doc", content: [{ type: "paragraph" }] };

// The fixed dek every "From the Stacks" piece shows under its byline
// (src/components/ArticlePage.astro).
const FROM_THE_STACKS_DEK =
  "Metaphorically dig through archived issues of the Daily Cal to get a glimpse of life in Berkeley, from noteworthy " +
  "headlines to everyday reporting that has been otherwise lost in the stacks.";

/** Today's date as YYYY-MM-DD (local time). */
function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** The byline date, as the site formats it ("Dec. 08, 2026", "May 01, 2026"). */
function formatBylineDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  const month = parsed.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const day = parsed.toLocaleString("en-US", { day: "2-digit", timeZone: "UTC" });
  const year = parsed.toLocaleString("en-US", { year: "numeric", timeZone: "UTC" });
  return `${month === "May" ? month : `${month}.`} ${day}, ${year}`;
}

/** Where the article will be saved (for paths written relative to it). */
function pathFor(meta: Meta): string {
  return articlePath(meta.slug || "untitled", meta.issue, meta.frontmatter.publishDate);
}

/** The full .mdx file for the current state. */
function buildFile(meta: Meta, doc: PMNode, context: MdxContext): string {
  const frontmatter = { ...meta.frontmatter, issue: meta.issue ? `issue-${meta.issue}` : undefined };
  return articleFile(pathFor(meta), frontmatter, doc, context);
}

/**
 * Parses an edited .mdx source back into fields and a document.
 * @throws With MDX's message (line:column) if the source doesn't parse.
 */
function parseFile(source: string, previous: Meta): { meta: Meta; doc: PMNode; context: MdxContext } {
  const dir = dirOf(pathFor(previous));
  const { frontmatter, body } = splitArticle(source, dir);
  const { doc, context } = parseMdx(body, dir);
  const issue = frontmatter.issue ? issueOfFolder(frontmatter.issue) : null;
  return { meta: { ...previous, issue, frontmatter }, doc, context };
}

/** Loads the editor state for an article (or a blank one). */
function loadArticle(ws: Workspace, path: string | null): { meta: Meta; body: Body; error: string | null } | null {
  if (!path) {
    const newestIssue = listIssues(ws)[0]?.date ?? null;
    const meta: Meta = {
      slug: "",
      issue: newestIssue,
      frontmatter: { title: "", authors: [], publishDate: today(), section: "" },
    };
    return { meta, body: { mode: "rich", doc: EMPTY_DOC, context: emptyContext(), code: "", codeAtOpen: "", docKey: 0 }, error: null };
  }

  const text = ws.readText(path);
  const parts = splitArticlePath(path);
  if (text === null || !parts) return null;

  try {
    const { frontmatter, body } = splitArticle(text, dirOf(path));
    const meta: Meta = { slug: parts.slug, issue: parts.issue, frontmatter };
    try {
      const { doc, context } = parseMdx(body, dirOf(path));
      return { meta, body: { mode: "rich", doc, context, code: "", codeAtOpen: "", docKey: 0 }, error: null };
    } catch (error) {
      // Unparseable MDX: open the Code tab so it can be fixed.
      return {
        meta,
        body: { mode: "code", doc: EMPTY_DOC, context: emptyContext(), code: text, codeAtOpen: "", docKey: 0 },
        error: `This article's MDX has an error, so it can only be edited as code until it's fixed: ${(error as Error).message}`,
      };
    }
  } catch {
    return null;
  }
}

/** A borderless text box that grows with its text (for the headline and dek). */
function GrowingTextarea({ className, value, placeholder, onChange }: {
  className: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      className={`${className} preview-input`}
      value={value}
      placeholder={placeholder}
      // A headline is one line of text: Enter doesn't add a line break.
      onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
      onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, " "))}
    />
  );
}

/** Route element: a fresh form per article. */
export function ArticleEditor() {
  const [params] = useSearchParams();
  const path = params.get("path");
  return <ArticleForm key={path ?? "new"} path={path} />;
}

function ArticleForm({ path }: { path: string | null }) {
  const ws = useWorkspace();
  const navigate = useNavigate();
  const [loaded] = useState(() => loadArticle(ws, path));
  const [meta, setMeta] = useState<Meta>(() => loaded?.meta ?? loadArticle(ws, null)!.meta);
  const [body, setBody] = useState<Body>(() => loaded?.body ?? loadArticle(ws, null)!.body);
  const [slugTouched, setSlugTouched] = useState(Boolean(path));
  const [error, setError] = useState<string | null>(loaded?.error ?? null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useUnsavedGuard(dirty && !saving);

  if (!loaded) {
    return (
      <div className="page">
        <div className="empty">
          This article doesn't exist (or couldn't be read). <Link to="/articles">Back to articles</Link>
        </div>
      </div>
    );
  }

  const issues = listIssues(ws);
  const sections = readSections(ws).filter((section) => !section.customPage);
  const fm = meta.frontmatter;
  // Its own page loads it by path, so whatever the path is made of is locked.
  const locked = Boolean(loaded.meta.frontmatter.customPlacement);

  const setFm = <K extends keyof ArticleFrontmatter>(key: K, value: ArticleFrontmatter[K]) => {
    setMeta((m) => ({ ...m, frontmatter: { ...m.frontmatter, [key]: value } }));
    setDirty(true);
  };
  const setTitle = (title: string) => {
    setMeta((m) => ({ ...m, slug: slugTouched ? m.slug : slugify(title), frontmatter: { ...m.frontmatter, title } }));
    setDirty(true);
  };
  const setMetaField = (change: Partial<Meta>) => {
    setMeta((m) => ({ ...m, ...change }));
    setDirty(true);
  };

  /** Switches between the Rich Text and Code tabs, converting the body. */
  const switchMode = (mode: Body["mode"]) => {
    if (mode === body.mode) return;
    if (mode === "code") {
      const code = buildFile(meta, body.doc, body.context);
      setBody({ ...body, mode, code, codeAtOpen: code });
      return;
    }
    if (body.code === body.codeAtOpen) {
      setBody({ ...body, mode });
      return;
    }
    try {
      const parsed = parseFile(body.code, meta);
      setMeta(parsed.meta);
      setBody({ ...body, mode, doc: parsed.doc, context: parsed.context, docKey: body.docKey + 1 });
      setError(null);
    } catch (e) {
      setError(`Fix this before switching back to Rich Text: ${(e as Error).message}`);
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      // In the Code tab, the source is the truth.
      let current = { meta, doc: body.doc, context: body.context };
      if (body.mode === "code") current = parseFile(body.code, meta);

      const savedPath = await saveArticle(
        ws,
        { originalPath: path, slug: current.meta.slug, issue: current.meta.issue, frontmatter: current.meta.frontmatter, doc: current.doc, context: current.context },
        sections.map((s) => s.name),
      );
      setDirty(false);
      // A new or moved article: reopen it at its new path.
      if (savedPath !== path) {
        navigate(`/articles/edit?path=${encodeURIComponent(savedPath)}`, { replace: true });
        return;
      }
      // Reload from what was saved (uploaded images now have their final paths).
      const reloaded = loadArticle(ws, savedPath)!;
      const code = body.mode === "code" ? buildFile(reloaded.meta, reloaded.body.doc, reloaded.body.context) : "";
      setMeta(reloaded.meta);
      setBody({ ...reloaded.body, mode: body.mode, code, codeAtOpen: code, docKey: body.docKey + 1 });
    } catch (e) {
      setError(e instanceof ValidationError ? e.message : `Couldn't save: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    if (dirty && !window.confirm("Discard your edits to this article?")) return;
    const reloaded = loadArticle(ws, path)!;
    setMeta(reloaded.meta);
    setBody({ ...reloaded.body, docKey: body.docKey + 1 });
    setSlugTouched(Boolean(path));
    setError(reloaded.error);
    setDirty(false);
  };

  const remove = async () => {
    await deleteArticle(ws, path!);
    navigate("/articles");
  };

  const baseName = meta.issue ? meta.slug : `${fm.publishDate}-${meta.slug}`;
  const sitePath = meta.issue ? `/issues/${meta.issue}/${meta.slug}` : `/articles/${baseName}`;
  const authorsText = fm.authors.length > 0 ? fm.authors.join(" & ") : null;

  // The article page's header, as src/components/ArticlePage.astro renders it.
  const header = (
    <header className="article-header">
      <div className="article-kicker">{fm.section || <span className="c-placeholder">Section</span>}</div>
      {/* Text boxes styled as the site's h1.article-headline and p.article-sub-headline. */}
      <GrowingTextarea className="article-headline" value={fm.title} placeholder="Headline" onChange={setTitle} />
      <GrowingTextarea
        className="article-sub-headline"
        value={fm.subheadline ?? ""}
        placeholder="Subheadline"
        onChange={(value) => setFm("subheadline", value || undefined)}
      />
      <p className="article-byline">
        {authorsText && (
          <>
            By <strong>{authorsText}</strong>
            {fm.staffAttribution && " | Staff"} &middot;{" "}
          </>
        )}
        <time dateTime={fm.publishDate}>{formatBylineDate(fm.publishDate)}</time>
      </p>
      {fm.section === "From the Stacks" && <p className="article-byline">{FROM_THE_STACKS_DEK}</p>}
      {fm.featuredImage && !fm.skipFeaturedImage && (
        <ArticleFigure
          images={[{ src: fm.featuredImage, alt: fm.featuredImageAlt ?? "" }]}
          group={false}
          columns={null}
          caption={fm.featuredImageCaption}
          featured
        />
      )}
    </header>
  );

  return (
    <div className="page page-wide">
      <div className="row" style={{ alignItems: "baseline" }}>
        <Link className="page-header-back" to="/articles">
          ← All articles
        </Link>
        {path && (
          <a className="page-header-back" style={{ marginLeft: "auto" }} href={`${SITE_URL}${sitePath}`} target="_blank" rel="noreferrer">
            View on the site ↗
          </a>
        )}
      </div>
      {error && <div className="alert">{error}</div>}
      {locked && (
        <div className="alert alert-warning">
          This article is rendered outside of the default templates, so it looks different on the site than it does here.
          Its slug, issue and publish date can't be changed, and it can't be deleted.
        </div>
      )}

      <div className="editor-layout">
        <div>
          {/* The article, in two views. */}
          <div className="body-box">
            <div className="body-box-tabs" role="tablist">
              <button role="tab" aria-selected={body.mode === "rich"} className={`body-tab${body.mode === "rich" ? " active" : ""}`} onClick={() => switchMode("rich")}>
                Rich Text Editor
              </button>
              <button role="tab" aria-selected={body.mode === "code"} className={`body-tab${body.mode === "code" ? " active" : ""}`} onClick={() => switchMode("code")}>
                Code Editor
              </button>
            </div>
            <EditorServicesContext.Provider value={{ imageDir: path ? articleImageDir(path) : null }}>
              {body.mode === "rich" ? (
                <RichTextEditor
                  key={body.docKey}
                  initialDoc={body.doc}
                  articleClassName={`article-full${fm.section === "Photo Essays" ? " article-full--photo-essay" : ""}`}
                  header={header}
                  onChange={(doc) => {
                    setBody((b) => ({ ...b, doc }));
                    setDirty(true);
                  }}
                />
              ) : (
                <CodeEditor
                  value={body.code}
                  onChange={(code) => {
                    setBody((b) => ({ ...b, code }));
                    setDirty(true);
                  }}
                />
              )}
            </EditorServicesContext.Provider>
          </div>
        </div>

        <aside className="editor-aside">
          <div className="panel">
            <div className="editor-actions">
              <button className="btn btn-ghost" onClick={discard} disabled={!dirty || saving}>
                Discard
              </button>
              <button className="btn btn-primary" onClick={save} disabled={saving || !dirty}>
                {saving && <Spinner />} Save
              </button>
            </div>
            <p className="editor-note">Changes are saved locally until pushed.</p>
          </div>

          {/* In the Code tab, the frontmatter is edited as source instead. */}
          {body.mode === "code" ? (
            <div className="panel">
              <p className="muted" style={{ margin: 0 }}>
                The Code tab shows the whole file, frontmatter included. Switch back to Rich Text to edit these fields in
                the sidebar.
              </p>
            </div>
          ) : (
            <>
              <div className="panel">
                <h2 className="section-heading">Details</h2>
                <Field label="Slug" hint={<span className="mono">{sitePath}</span>}>
                  <div className="input-prefix">
                    {!meta.issue && <span>{fm.publishDate}-</span>}
                    <input
                      className="input input-mono"
                      value={meta.slug}
                      placeholder="my-article"
                      disabled={locked}
                      onChange={(e) => {
                        setSlugTouched(true);
                        setMetaField({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") });
                      }}
                    />
                  </div>
                </Field>
                <Field label="Issue">
                  <select
                    className="select"
                    value={meta.issue ?? ""}
                    disabled={locked || meta.issue === null}
                    onChange={(e) => setMetaField({ issue: e.target.value })}
                  >
                    {meta.issue === null && <option value="">—</option>}
                    {issues.map((issue) => (
                      <option key={issue.date} value={issue.date}>
                        {issue.issue} · {formatIssueDate(issue.date)}
                      </option>
                    ))}
                  </select>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={meta.issue === null}
                      disabled={locked}
                      onChange={(e) => setMetaField({ issue: e.target.checked ? null : (issues[0]?.date ?? null) })}
                    />
                    No issue
                  </label>
                </Field>
                <Field label="Section">
                  <select className="select" value={fm.section} onChange={(e) => setFm("section", e.target.value)}>
                    {!sections.some((s) => s.name === fm.section) && <option value={fm.section}>{fm.section || "Choose a section…"}</option>}
                    {sections.map((section) => (
                      <option key={section.slug} value={section.name}>
                        {section.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Publish date">
                  <input className="input" type="date" value={fm.publishDate} disabled={locked} onChange={(e) => setFm("publishDate", e.target.value)} />
                </Field>
                <Field label="Authors" hint="Press enter after each name">
                  <TagInput values={fm.authors} onChange={(authors) => setFm("authors", authors)} placeholder="Jane Doe" />
                </Field>
                <label className="checkbox">
                  <input type="checkbox" checked={Boolean(fm.staffAttribution)} onChange={(e) => setFm("staffAttribution", e.target.checked || undefined)} />
                  Staff attribution (adds “| Staff” to the byline)
                </label>
                {/* Only shows the setting. saveArticle() refuses to change it. */}
                <label
                  className="checkbox"
                  title={
                    locked
                      ? "This article has its own page in the site's code, so this can only be turned off there."
                      : "This can only be turned on in the site's code, because the article also needs its own page there. Without one, the site's build fails."
                  }
                >
                  <input type="checkbox" checked={locked} disabled readOnly />
                  Custom placement (has its own page in the site's code)
                </label>
              </div>

              <div className="panel">
                <h2 className="section-heading">Featured image</h2>
                <Field label="Image" optional>
                  <ImageField
                    value={fm.featuredImage ?? ""}
                    onChange={(src) => setFm("featuredImage", src || undefined)}
                    galleryDir={path ? articleImageDir(path) : undefined}
                    allowUrl
                  />
                </Field>
                {fm.featuredImage && (
                  <>
                    <Field label="Alt text" optional>
                      <input className="input" value={fm.featuredImageAlt ?? ""} onChange={(e) => setFm("featuredImageAlt", e.target.value)} />
                    </Field>
                    <Field label="Caption" optional hint='Shown under the image, e.g. "Photo by Jane Doe".'>
                      <input className="input" value={fm.featuredImageCaption ?? ""} onChange={(e) => setFm("featuredImageCaption", e.target.value)} />
                    </Field>
                    <label className="checkbox">
                      <input type="checkbox" checked={Boolean(fm.skipFeaturedImage)} onChange={(e) => setFm("skipFeaturedImage", e.target.checked || undefined)} />
                      Hide on the article page (body already opens with it)
                    </label>
                  </>
                )}
              </div>

              <div className="panel">
                <h2 className="section-heading">Listing & SEO</h2>
                <Field label="Excerpt" optional hint="Short description for cards and search results.">
                  <textarea className="textarea" rows={3} value={fm.excerpt ?? ""} onChange={(e) => setFm("excerpt", e.target.value || undefined)} />
                </Field>
                <Field label="Keywords" optional>
                  <TagInput values={fm.keywords ?? []} onChange={(keywords) => setFm("keywords", keywords)} placeholder="keyword" />
                </Field>
              </div>
            </>
          )}

          {path && !locked && (
            <div className="panel">
              <button className="btn btn-ghost btn-danger btn-sm" onClick={() => setConfirmDelete(true)}>
                Delete this article
              </button>
            </div>
          )}
        </aside>
      </div>

      {confirmDelete && (
        <Modal
          title="Delete this article?"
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
          “{fm.title}” and its image folder will be deleted when you push.
        </Modal>
      )}
    </div>
  );
}
