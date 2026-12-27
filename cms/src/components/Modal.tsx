/**
 * A modal dialog: backdrop, title, body and footer. Closes on Escape and on
 * a backdrop click (unless `dismissable` is false, e.g. while pushing).
 *
 * Rendered into document.body through a portal, so it works the same when
 * opened from inside the rich text editor's contenteditable area.
 */
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  // Wider than usual; "extra" for diffs.
  wide?: boolean | "extra";
  dismissable?: boolean;
}

// Open modals, innermost last, so Escape only closes the topmost one.
const openModals: symbol[] = [];

export function Modal({ title, onClose, children, footer, wide, dismissable = true }: ModalProps) {
  useEffect(() => {
    const id = Symbol();
    openModals.push(id);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && dismissable && openModals[openModals.length - 1] === id) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      openModals.splice(openModals.indexOf(id), 1);
      window.removeEventListener("keydown", onKey);
    };
  }, [dismissable, onClose]);

  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => dismissable && e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? " modal-wide" : ""}${wide === "extra" ? " modal-extra-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-header">
          <h2>{title}</h2>
          {dismissable && (
            <button className="modal-close" onClick={onClose} aria-label="Close">
              ×
            </button>
          )}
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
