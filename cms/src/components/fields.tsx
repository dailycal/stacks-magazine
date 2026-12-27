/**
 * Small form building blocks shared by the editors.
 */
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
