/**
 * Small form building blocks shared by the editors.
 */
import { ArrowDown, ArrowUp } from "lucide-react";
import { useState, type ReactNode } from "react";

/** A labeled form field. */
export function Field({
  label,
  hint,
  optional,
  children,
}: {
  label: string;
  hint?: ReactNode;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span className="label">
        {label}
        {optional && <span className="label-optional">optional</span>}
      </span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

/**
 * A list-of-strings input (authors, keywords): type and press Enter or comma
 * to add; Backspace on an empty input removes the last one.
 */
export function TagInput({
  values,
  onChange,
  placeholder,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState("");

  const commit = () => {
    const value = text.trim();
    if (value && !values.includes(value)) onChange([...values, value]);
    setText("");
  };

  return (
    <div className="tags" onClick={(e) => (e.currentTarget.querySelector("input") as HTMLInputElement)?.focus()}>
      {values.map((value) => (
        <span className="tag" key={value}>
          {value}
          <button type="button" aria-label={`Remove ${value}`} onClick={() => onChange(values.filter((v) => v !== value))}>
            ×
          </button>
        </span>
      ))}
      <input
        value={text}
        placeholder={values.length === 0 ? placeholder : ""}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            commit();
          } else if (e.key === "Backspace" && !text && values.length > 0) {
            onChange(values.slice(0, -1));
          }
        }}
      />
    </div>
  );
}

/** A button-styled file picker. */
export function FilePicker({
  accept,
  onFile,
  children,
  disabled,
  className = "btn btn-sm",
}: {
  accept: string;
  onFile: (file: File) => void;
  children: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <label className={className} aria-disabled={disabled} style={disabled ? { opacity: 0.5, pointerEvents: "none" } : undefined}>
      {children}
      <input
        type="file"
        accept={accept}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
    </label>
  );
}

/** A spinner. */
export function Spinner() {
  return <span className="spinner" aria-label="Loading" />;
}

/** Move up, move down and remove buttons for an item of a list. */
export function ItemButtons<T>({
  items,
  index,
  onChange,
  label,
  keep,
}: {
  items: T[];
  index: number;
  onChange: (items: T[]) => void;
  label: string;
  // Why the item can't be removed, if it can't.
  keep?: string;
}) {
  const move = (to: number) => onChange(items.with(index, items[to]).with(to, items[index]));
  return (
    <>
      <button type="button" className="btn btn-sm btn-icon" aria-label={`Move ${label} up`} title="Move up" disabled={index === 0} onClick={() => move(index - 1)}>
        <ArrowUp />
      </button>
      <button
        type="button"
        className="btn btn-sm btn-icon"
        aria-label={`Move ${label} down`}
        title="Move down"
        disabled={index === items.length - 1}
        onClick={() => move(index + 1)}
      >
        <ArrowDown />
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-danger btn-sm"
        aria-label={`Remove ${label}`}
        title={keep}
        disabled={keep !== undefined}
        onClick={() => onChange(items.toSpliced(index, 1))}
      >
        Remove
      </button>
    </>
  );
}
