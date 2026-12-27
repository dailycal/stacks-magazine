/**
 * React views for the editor's component nodes, plus Edit/Remove controls.
 *
 * Each renders the same markup and class names as the site's component of the
 * same name (src/components/ArticleImage.astro, ArchiveClip.astro,
 * HorizontalSeparator.astro), so the site's own CSS, which the CMS build pulls
 * in (see vite/site-styles.ts), styles them exactly as on the site. Keep the
 * markup in step with those components.
 */
import { createContext, useContext, useState, type CSSProperties } from "react";
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import type { ImageRef } from "../repo/mdx";
import { useImageUrl } from "../lib/hooks";
import { Field, FilePicker, Spinner } from "../components/fields";
import { GalleryDialog, IMAGE_ACCEPT, Preview, useImageUpload } from "../components/Image";
import { Modal } from "../components/Modal";

/** Context the node views need from the article editor. */
export interface EditorServices {
  // Repo folder of the article's existing images (null for new articles).
  imageDir: string | null;
}

export const EditorServicesContext = createContext<EditorServices>({ imageDir: null });

/** Edit/Delete buttons shown on a component when hovered or selected. */
function Controls({ onEdit, onDelete, label }: { onEdit?: () => void; onDelete: () => void; label: string }) {
  return (
    <div className="c-controls" contentEditable={false}>
      <span className="c-label">{label}</span>
      {onEdit && (
        <button type="button" className="btn btn-sm" onClick={onEdit}>
          Edit
        </button>
      )}
      <button type="button" className="btn btn-sm btn-ghost btn-danger" onClick={onDelete}>
        Remove
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Site markup
// ---------------------------------------------------------------------------

/** An image's pixel size, once loaded. */
type ImageSize = { width: number; height: number };

/**
 * The site's SmartImage: a plain <img>. Reports its pixel size once loaded,
 * which the site knows at build time and uses to size figures.
 */
function SiteImage({ src, alt, onSize }: { src: string; alt: string; onSize?: (size: ImageSize) => void }) {
  const url = useImageUrl(src);
  if (url === undefined) return <span className="c-img-pending">Loading…</span>;
  if (url === null) return <span className="c-img-pending c-img-missing">Missing image: {src}</span>;
  return (
    <img
      src={url}
      alt={alt}
      onLoad={(e) => onSize?.({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
    />
  );
}

/** The CSS variables the site sets from an image's size. */
function sizeStyle(size: ImageSize | undefined): CSSProperties | undefined {
  if (!size) return undefined;
  return { "--image-width": size.width, "--image-aspect": size.width / size.height } as CSSProperties;
}

/** True for images the site knows the size of (bundled ones, not URL strings). */
function isBundled(src: string): boolean {
  return src.startsWith("src/") || src.startsWith("upload:");
}

/**
 * The site's <ArticleImage> markup: a single image (sized to fit, never
 * upscaled), or a grid of images sharing a caption.
 */
export function ArticleFigure({
  images,
  group,
  columns,
  caption,
  featured,
}: {
  images: ImageRef[];
  group: boolean;
  columns: number | null;
  caption: string | null | undefined;
  featured: boolean;
}) {
  const [size, setSize] = useState<ImageSize>();
  const single = !group && images.length === 1;
  const sized = single && size !== undefined && isBundled(images[0].src);
  const className = ["article-image", featured && "article-image--featured", sized && "article-image--sized"].filter(Boolean).join(" ");

  return (
    <figure className={className} style={sized ? sizeStyle(size) : undefined}>
      {single ? (
        <SiteImage src={images[0].src} alt={images[0].alt} onSize={setSize} />
      ) : (
        <div className="article-image-grid" style={{ "--columns": columns ?? 1 } as CSSProperties}>
          {images.map((image, i) => (
            <SiteImage key={i} src={image.src} alt={image.alt} />
          ))}
        </div>
      )}
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

/** One clipping of the site's <ArchiveClip>, sized like its trigger button. */
function ArchiveClipFigure({ image }: { image: ImageRef }) {
  const [size, setSize] = useState<ImageSize>();
  return (
    <span className="archive-clip-figure">
      <span className="archive-clip-trigger" style={isBundled(image.src) ? sizeStyle(size) : undefined}>
        <SiteImage src={image.src} alt={image.alt} onSize={setSize} />
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// ArticleImage
// ---------------------------------------------------------------------------

export function ArticleImageView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const { images, group, columns, caption, featured } = node.attrs as {
    images: ImageRef[];
    group: boolean;
    columns: number | null;
    caption: string | null;
    featured: boolean;
  };
  // A freshly inserted (empty) image opens its editor right away.
  const [editing, setEditing] = useState(images.length === 0);

  return (
    <NodeViewWrapper className={`c-block${selected ? " is-selected" : ""}`} data-drag-handle>
      <Controls label={group ? "Image group" : "Image"} onEdit={() => setEditing(true)} onDelete={deleteNode} />
      {images.length === 0 ? (
        <div className="c-empty">No image chosen</div>
      ) : (
        <ArticleFigure images={images} group={group} columns={columns} caption={caption} featured={featured} />
      )}
      {editing && (
        <ArticleImageDialog
          attrs={{ images, group, columns, caption, featured }}
          onSave={(attrs) => {
            updateAttributes(attrs);
            setEditing(false);
          }}
          onClose={() => {
            setEditing(false);
            // Inserted but never given an image: remove it again.
            if (images.length === 0) deleteNode();
          }}
        />
      )}
    </NodeViewWrapper>
  );
}

interface ArticleImageAttrs {
  images: ImageRef[];
  group: boolean;
  columns: number | null;
  caption: string | null;
  featured: boolean;
}

function ArticleImageDialog({
  attrs,
  onSave,
  onClose,
}: {
  attrs: ArticleImageAttrs;
  onSave: (attrs: ArticleImageAttrs) => void;
  onClose: () => void;
}) {
  const [images, setImages] = useState(attrs.images);
  const [columns, setColumns] = useState(attrs.columns ?? (attrs.images.length > 1 ? attrs.images.length : 1));
  const [caption, setCaption] = useState(attrs.caption ?? "");
  const [featured, setFeatured] = useState(attrs.featured);
  const isGroup = images.length > 1;

  const save = () =>
    onSave({
      images,
      // Keep a single-image group as a group if it was written that way.
      group: isGroup || (attrs.group && images.length === 1),
      columns: isGroup ? columns : attrs.group ? attrs.columns : null,
      caption: caption.trim() || null,
      featured,
    });

  return (
    <Modal
      title={isGroup ? "Image group" : "Image"}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={images.length === 0} onClick={save}>Apply</button>
        </>
      }
    >
      <ImageListEditor images={images} onChange={setImages} />
      {isGroup && (
        <Field label="Columns" hint="How many images sit side by side (1 stacks them).">
          <input
            className="input"
            type="number"
            min={1}
            max={6}
            value={columns}
            onChange={(e) => setColumns(Math.max(1, Math.min(6, Number(e.target.value) || 1)))}
          />
        </Field>
      )}
      <Field label="Caption" optional hint='Usually a credit, e.g. "Photo by Jane Doe".'>
        <input className="input" value={caption} onChange={(e) => setCaption(e.target.value)} />
      </Field>
      <label className="checkbox">
        <input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} />
        Featured (wider, full-bleed layout)
      </label>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Image list editing (shared by ArticleImage and ArchiveClip)
// ---------------------------------------------------------------------------

/**
 * Edits an ordered list of images: add (upload or existing), replace,
 * reorder, remove, and set each one's alt text.
 */
function ImageListEditor({ images, onChange }: { images: ImageRef[]; onChange: (images: ImageRef[]) => void }) {
  const { imageDir } = useContext(EditorServicesContext);
  const [upload, busy, error] = useImageUpload((src) => onChange([...images, { src, alt: "" }]));
  const [gallery, setGallery] = useState<number | "add" | null>(null);

  const update = (index: number, change: Partial<ImageRef>) =>
    onChange(images.map((image, i) => (i === index ? { ...image, ...change } : image)));
  const move = (index: number, delta: number) => {
    const next = [...images];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  };

  return (
    <div className="field">
      <span className="label">Images</span>
      <div className="stack">
        {images.map((image, index) => (
          <div className="c-image-row" key={index}>
            <Preview src={image.src} className="thumb" />
            <div className="stack" style={{ flex: 1, gap: 6 }}>
              <input
                className="input"
                placeholder="Alt text (describe the image)"
                value={image.alt}
                onChange={(e) => update(index, { alt: e.target.value })}
              />
              <div className="image-picker-actions">
                <ReplaceButton onReplaced={(src) => update(index, { src })} />
                {imageDir && (
                  <button type="button" className="btn btn-sm" onClick={() => setGallery(index)}>
                    Choose existing
                  </button>
                )}
                <button type="button" className="btn btn-sm btn-icon" title="Move up" disabled={index === 0} onClick={() => move(index, -1)}>
                  ↑
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  title="Move down"
                  disabled={index === images.length - 1}
                  onClick={() => move(index, 1)}
                >
                  ↓
                </button>
                <button type="button" className="btn btn-sm btn-ghost btn-danger" onClick={() => onChange(images.filter((_, i) => i !== index))}>
                  Remove
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
      {error && <div className="alert">{error}</div>}
      <div className="image-picker-actions">
        <FilePicker accept={IMAGE_ACCEPT} onFile={upload} disabled={busy}>
          {busy && <Spinner />} {busy ? "Optimizing…" : "Upload an image…"}
        </FilePicker>
        {imageDir && (
          <button type="button" className="btn btn-sm" onClick={() => setGallery("add")}>
            Add an existing image
          </button>
        )}
      </div>
      {gallery !== null && imageDir && (
        <GalleryDialog
          dir={imageDir}
          onClose={() => setGallery(null)}
          onPick={(src) => {
            if (gallery === "add") onChange([...images, { src, alt: "" }]);
            else update(gallery, { src });
            setGallery(null);
          }}
        />
      )}
    </div>
  );
}

function ReplaceButton({ onReplaced }: { onReplaced: (src: string) => void }) {
  const [upload, busy] = useImageUpload(onReplaced);
  return (
    <FilePicker accept={IMAGE_ACCEPT} onFile={upload} disabled={busy}>
      {busy && <Spinner />} Replace…
    </FilePicker>
  );
}

// ---------------------------------------------------------------------------
// ArchiveClip
// ---------------------------------------------------------------------------

export function ArchiveClipView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const { date, images } = node.attrs as { date: string; images: ImageRef[] };
  const [editing, setEditing] = useState(!date && images.length === 0);

  return (
    <NodeViewWrapper className={`c-block${selected ? " is-selected" : ""}`}>
      <Controls label="Archive clip" onEdit={() => setEditing(true)} onDelete={deleteNode} />
      <div className="archive-clip">
        <div className="archive-clip-date" contentEditable={false}>
          {date || <span className="c-placeholder">No date</span>}
        </div>
        <div className="archive-clip-images" contentEditable={false}>
          {images.map((image, i) => (
            <ArchiveClipFigure key={i} image={image} />
          ))}
          {images.length === 0 && <div className="c-empty">No clippings</div>}
        </div>
        {/* The caption is edited in place, as rich text. */}
        <NodeViewContent className="archive-clip-caption" />
      </div>
      {editing && (
        <ArchiveClipDialog
          date={date}
          images={images}
          onSave={(attrs) => {
            updateAttributes(attrs);
            setEditing(false);
          }}
          onClose={() => setEditing(false)}
        />
      )}
    </NodeViewWrapper>
  );
}

function ArchiveClipDialog({
  date: initialDate,
  images: initialImages,
  onSave,
  onClose,
}: {
  date: string;
  images: ImageRef[];
  onSave: (attrs: { date: string; images: ImageRef[] }) => void;
  onClose: () => void;
}) {
  const [date, setDate] = useState(initialDate);
  const [images, setImages] = useState(initialImages);
  return (
    <Modal
      title="Archive clip"
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!date.trim() || images.length === 0} onClick={() => onSave({ date: date.trim(), images })}>
            Apply
          </button>
        </>
      }
    >
      <Field label="Date / title" hint='Shown above the clipping, e.g. "Feb. 1, 1924: The Wheeler crush".'>
        <input className="input" value={date} autoFocus onChange={(e) => setDate(e.target.value)} />
      </Field>
      <ImageListEditor images={images} onChange={setImages} />
      <p className="hint">Write the caption directly below the clipping in the editor.</p>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// HorizontalSeparator
// ---------------------------------------------------------------------------

export function HorizontalSeparatorView({ deleteNode, selected }: NodeViewProps) {
  return (
    <NodeViewWrapper className={`c-block c-separator${selected ? " is-selected" : ""}`} data-drag-handle>
      <Controls label="Separator" onDelete={deleteNode} />
      <hr className="horizontal-separator" />
    </NodeViewWrapper>
  );
}

// ---------------------------------------------------------------------------
// Raw MDX
// ---------------------------------------------------------------------------

export function RawBlockView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const [editing, setEditing] = useState(!node.attrs.source);
  return (
    <NodeViewWrapper className={`c-block c-raw${selected ? " is-selected" : ""}`} data-drag-handle>
      <Controls label="MDX" onEdit={() => setEditing(true)} onDelete={deleteNode} />
      <pre contentEditable={false}>{node.attrs.source || " "}</pre>
      {editing && (
        <RawDialog
          source={node.attrs.source}
          onSave={(source) => {
            updateAttributes({ source });
            setEditing(false);
          }}
          onClose={() => {
            setEditing(false);
            if (!node.attrs.source) deleteNode();
          }}
        />
      )}
    </NodeViewWrapper>
  );
}

export function RawInlineView({ node, updateAttributes, selected }: NodeViewProps) {
  const [editing, setEditing] = useState(false);
  return (
    <NodeViewWrapper as="span" className={`c-raw-inline${selected ? " is-selected" : ""}`}>
      <span contentEditable={false} title="Inline MDX (double-click to edit)" onDoubleClick={() => setEditing(true)}>
        {node.attrs.source}
      </span>
      {editing && (
        <RawDialog
          source={node.attrs.source}
          onSave={(source) => {
            updateAttributes({ source });
            setEditing(false);
          }}
          onClose={() => setEditing(false)}
        />
      )}
    </NodeViewWrapper>
  );
}

function RawDialog({ source: initial, onSave, onClose }: { source: string; onSave: (source: string) => void; onClose: () => void }) {
  const [source, setSource] = useState(initial);
  return (
    <Modal
      title="Edit MDX"
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!source.trim()} onClick={() => onSave(source)}>Apply</button>
        </>
      }
    >
      <p className="hint" style={{ marginTop: 0 }}>
        This content has no visual editor, so it's edited as MDX source. It's written to the file exactly as entered.
      </p>
      <textarea className="textarea input-mono" rows={10} autoFocus value={source} onChange={(e) => setSource(e.target.value)} />
    </Modal>
  );
}
