/**
 * Image previews and the image picker used by every editor.
 */
import { useState } from "react";
import { isExternalUrl, isImagePath } from "../repo/paths";
import { useImageUrl, useWorkspace } from "../lib/hooks";
import { IMAGE_ACCEPT } from "../lib/images";
import { isUploadSrc, uploadImage } from "../lib/uploads";
import { FilePicker, Spinner } from "./fields";
import { Modal } from "./Modal";

export { IMAGE_ACCEPT };

/** An <img> for any image source the CMS deals with (see useImageUrl). */
export function Preview({ src, alt = "", className }: { src: string | null | undefined; alt?: string; className?: string }) {
  const url = useImageUrl(src);
  if (!url) return <div className={className} aria-label={url === null ? "Missing image" : "Loading"} />;
  return <img src={url} alt={alt} className={className} loading="lazy" />;
}

/**
 * Uploads a picked image through the optimization pipeline, tracking state.
 * @returns [upload function, busy flag, error message]
 */
export function useImageUpload(onUploaded: (src: string) => void): [(file: File) => Promise<void>, boolean, string | null] {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      onUploaded((await uploadImage(file)).src);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return [upload, busy, error];
}

interface ImageFieldProps {
  value: string;
  onChange: (src: string) => void;
  // Repo folder whose images can be picked again (e.g. the article's image folder).
  galleryDir?: string;
  // Allow typing an external URL instead of uploading.
  allowUrl?: boolean;
  // Allow removing the image entirely.
  removable?: boolean;
}

/**
 * Picks an image: upload a new one (optimized on upload), pick one already in
 * a folder, or (optionally) enter an external URL.
 */
export function ImageField({ value, onChange, galleryDir, allowUrl, removable = true }: ImageFieldProps) {
  const [upload, busy, error] = useImageUpload(onChange);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [urlOpen, setUrlOpen] = useState(false);

  return (
    <div className="image-picker">
      {value ? (
        <Preview src={value} className="image-picker-preview" />
      ) : (
        <div className="image-picker-empty">
          {busy && <Spinner />}
          <span>{busy ? "Optimizing…" : "No image yet"}</span>
        </div>
      )}
      {value && isExternalUrl(value) && !isUploadSrc(value) && <span className="hint mono">{value}</span>}
      {error && <div className="alert">{error}</div>}
      <div className="image-picker-actions">
        <FilePicker accept={IMAGE_ACCEPT} onFile={upload} disabled={busy}>
          {value ? "Replace…" : "Upload…"}
        </FilePicker>
        {galleryDir && (
          <button type="button" className="btn btn-sm" onClick={() => setGalleryOpen(true)}>
            Choose existing
          </button>
        )}
        {allowUrl && (
          <button type="button" className="btn btn-sm" onClick={() => setUrlOpen(true)}>
            Use a URL
          </button>
        )}
        {value && removable && (
          <button type="button" className="btn btn-sm btn-ghost btn-danger" onClick={() => onChange("")}>
            Remove
          </button>
        )}
      </div>
      {galleryOpen && galleryDir && (
        <GalleryDialog dir={galleryDir} onPick={(src) => (onChange(src), setGalleryOpen(false))} onClose={() => setGalleryOpen(false)} />
      )}
      {urlOpen && <UrlDialog initial={isExternalUrl(value) && !isUploadSrc(value) ? value : ""} onSave={(url) => (onChange(url), setUrlOpen(false))} onClose={() => setUrlOpen(false)} />}
    </div>
  );
}

/** Lists the images in a folder to pick from. */
export function GalleryDialog({ dir, onPick, onClose }: { dir: string; onPick: (src: string) => void; onClose: () => void }) {
  const ws = useWorkspace();
  const images = ws.list(dir).filter(isImagePath);

  return (
    <Modal title="Pick an existing image" onClose={onClose} wide>
      {images.length === 0 ? (
        <div className="empty">No images in this folder yet.</div>
      ) : (
        <div className="gallery">
          {images.map((src) => (
            <button type="button" key={src} title={src.split("/").pop()} onClick={() => onPick(src)}>
              <Preview src={src} />
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

/** Asks for an external image URL. */
function UrlDialog({ initial, onSave, onClose }: { initial: string; onSave: (url: string) => void; onClose: () => void }) {
  const [url, setUrl] = useState(initial);
  const valid = /^https?:\/\/\S+$/.test(url.trim());
  return (
    <Modal
      title="Image URL"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!valid} onClick={() => onSave(url.trim())}>Use URL</button>
        </>
      }
    >
      <input className="input" autoFocus placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
      <p className="hint">External images aren't optimized or stored in the repo. Prefer uploading.</p>
    </Modal>
  );
}
