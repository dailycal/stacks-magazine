/**
 * The "Rich Text" tab: a rich, multi-line text box for an article body, with
 * a toolbar for formatting and for inserting the magazine's components.
 * Rendered inside the body box's tabs (see ArticleEditor), so it has no frame
 * of its own.
 *
 * Below the toolbar, the document sits in the same markup as an article page
 * on the site (`article.article-full > header.article-header +
 * section.article-body`), inside `.site-preview`, so the site's own styles
 * (pulled in by vite/site-styles.ts) render it as the site will.
 */
import { useState, type ReactNode } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { Link2, List, ListOrdered, Quote, Redo2, Undo2 } from "lucide-react";
import type { PMNode } from "../repo/mdx";
import { Field } from "../components/fields";
import { Modal } from "../components/Modal";
import { extensions } from "./extensions";
import "./editor.css";

interface RichTextEditorProps {
  // The document to start from. Remount (change `key`) to load a different one.
  initialDoc: PMNode;
  onChange: (doc: PMNode) => void;
  // Classes of the <article>, e.g. the site's photo essay layout.
  articleClassName?: string;
  // The article's header (headline, byline, ...), above the body.
  header?: ReactNode;
}

export function RichTextEditor({ initialDoc, onChange, articleClassName = "article-full", header }: RichTextEditorProps) {
  const editor = useEditor({
    extensions,
    content: initialDoc,
    onUpdate: ({ editor }) => onChange(editor.getJSON() as PMNode),
  });

  return (
    <div className="rte">
      {editor && <Toolbar editor={editor} />}
      <div className="site-preview">
        <article className={articleClassName}>
          {header}
          <EditorContent editor={editor} className="rte-content article-body" />
        </article>
      </div>
    </div>
  );
}

// Block types offered in the toolbar's dropdown.
const BLOCK_TYPES = [
  { value: "paragraph", label: "Paragraph" },
  { value: "h2", label: "Heading 2" },
  { value: "h3", label: "Heading 3" },
  { value: "h4", label: "Heading 4" },
];

/** What the link dialog is editing: a text range and its current link. */
interface LinkTarget {
  from: number;
  to: number;
  text: string;
  href: string;
  // False when the range spans paragraphs, where the text can't be replaced.
  textEditable: boolean;
}

function Toolbar({ editor }: { editor: Editor }) {
  const [linkTarget, setLinkTarget] = useState<LinkTarget | null>(null);

  // Re-render only when the formatting at the cursor changes.
  const state = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      underline: editor.isActive("underline"),
      link: editor.isActive("link"),
      bulletList: editor.isActive("bulletList"),
      orderedList: editor.isActive("orderedList"),
      blockquote: editor.isActive("blockquote"),
      block: editor.isActive("heading")
        ? `h${editor.getAttributes("heading").level}`
        : editor.isActive("paragraph")
          ? "paragraph"
          : "",
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo(),
    }),
  });

  const chain = () => editor.chain().focus();

  const setBlock = (value: string) => {
    if (value === "paragraph") chain().setParagraph().run();
    else chain().setHeading({ level: Number(value.slice(1)) as 2 | 3 | 4 }).run();
  };

  /** Opens the link dialog for the link at the cursor, or the selected text. */
  const openLink = () => {
    // Inside an existing link, edit the whole link.
    if (editor.isActive("link")) editor.chain().extendMarkRange("link").run();
    const { from, to, $from, $to } = editor.state.selection;
    setLinkTarget({
      from,
      to,
      text: editor.state.doc.textBetween(from, to, " "),
      href: editor.getAttributes("link").href ?? "",
      textEditable: $from.sameParent($to),
    });
  };

  /**
   * Applies the link dialog: sets/changes the link and its display text, or
   * removes the link if the URL is empty.
   */
  const applyLink = (text: string, href: string) => {
    const target = linkTarget!;
    setLinkTarget(null);
    const range = { from: target.from, to: target.to };
    if (!href) {
      chain().setTextSelection(range).unsetLink().run();
    } else if (!target.textEditable || text === target.text) {
      // Same text: just (re)link it, keeping any bold/italic on it.
      chain().setTextSelection(range).setLink({ href }).run();
    } else {
      chain()
        .insertContentAt(range, { type: "text", text: text || href, marks: [{ type: "link", attrs: { href } }] })
        .run();
    }
  };

  const insert = (node: PMNode) => chain().insertContent(node).run();

  /** A toolbar toggle button; `content` is an icon or a styled letter. */
  const button = (label: string, content: ReactNode, active: boolean, action: () => void, disabled = false) => (
    <button
      type="button"
      className={`rte-button${active ? " is-active" : ""}`}
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={action}
    >
      {content}
    </button>
  );

  return (
    <div className="rte-toolbar">
      <select className="select rte-select" value={state.block} onChange={(e) => setBlock(e.target.value)}>
        {state.block === "" && <option value="">—</option>}
        {state.block === "h1" && <option value="h1">Heading 1</option>}
        {BLOCK_TYPES.map((type) => (
          <option key={type.value} value={type.value}>
            {type.label}
          </option>
        ))}
        {/^h[56]$/.test(state.block) && <option value={state.block}>Heading {state.block[1]}</option>}
      </select>
      <span className="rte-divider" />
      {/* Bold/italic/underline as the letters themselves, like a typewriter's keys. */}
      {button("Bold (⌘B)", <b className="rte-letter">B</b>, state.bold, () => chain().toggleBold().run())}
      {button("Italic (⌘I)", <i className="rte-letter rte-letter-serif">I</i>, state.italic, () => chain().toggleItalic().run())}
      {button("Underline (⌘U)", <u className="rte-letter">U</u>, state.underline, () => chain().toggleUnderline().run())}
      {button("Link", <Link2 />, state.link, openLink)}
      <span className="rte-divider" />
      {button("Bulleted list", <List />, state.bulletList, () => chain().toggleBulletList().run())}
      {button("Numbered list", <ListOrdered />, state.orderedList, () => chain().toggleOrderedList().run())}
      {button("Quote", <Quote />, state.blockquote, () => chain().toggleBlockquote().run())}
      <span className="rte-divider" />
      <span className="rte-insert-label">Insert</span>
      <button
        type="button"
        className="rte-button rte-button-text"
        title="Insert an image or image group (ArticleImage)"
        onClick={() => insert({ type: "articleImage", attrs: { images: [], group: false, columns: null, caption: null, featured: false } })}
      >
        Image
      </button>
      <button
        type="button"
        className="rte-button rte-button-text"
        title="Insert an archive clipping (ArchiveClip)"
        onClick={() => insert({ type: "archiveClip", attrs: { date: "", images: [] }, content: [{ type: "paragraph" }] })}
      >
        Archive clip
      </button>
      <button
        type="button"
        className="rte-button rte-button-text"
        title="Insert a separator line (HorizontalSeparator)"
        onClick={() => insert({ type: "horizontalSeparator" })}
      >
        Separator
      </button>
      <button
        type="button"
        className="rte-button rte-button-text"
        title="Insert raw MDX"
        onClick={() => insert({ type: "rawBlock", attrs: { source: "" } })}
      >
        MDX
      </button>
      <span className="rte-spacer" />
      {button("Undo (⌘Z)", <Undo2 />, false, () => chain().undo().run(), !state.canUndo)}
      {button("Redo (⇧⌘Z)", <Redo2 />, false, () => chain().redo().run(), !state.canRedo)}

      {linkTarget && <LinkDialog target={linkTarget} onApply={applyLink} onClose={() => setLinkTarget(null)} />}
    </div>
  );
}

/** Edits a link's display text and destination. */
function LinkDialog({
  target,
  onApply,
  onClose,
}: {
  target: LinkTarget;
  onApply: (text: string, href: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(target.text);
  const [href, setHref] = useState(target.href);
  const apply = () => href.trim() && onApply(text, href.trim());

  return (
    <Modal
      title={target.href ? "Edit link" : "Add link"}
      onClose={onClose}
      footer={
        <>
          {target.href && (
            <button className="btn btn-ghost btn-danger" onClick={() => onApply(text, "")}>
              Remove link
            </button>
          )}
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!href.trim()} onClick={apply}>
            Apply
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <Field label="Text" hint={target.textEditable ? undefined : "The selection spans paragraphs, so its text can't be changed here."}>
          <input
            className="input"
            value={text}
            placeholder="Text to display"
            disabled={!target.textEditable}
            autoFocus={!target.text}
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
        <Field label="Link to">
          <input className="input" value={href} placeholder="https://…" autoFocus={Boolean(target.text)} onChange={(e) => setHref(e.target.value)} />
        </Field>
        {/* Lets Enter submit the form. */}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
