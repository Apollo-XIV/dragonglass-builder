/**
 * The form pieces the item form and an item's details share: a card of rows, each a label on
 * the left and its control on the right. Controls inside a card are wells; the card has the edge.
 */

import type { ReactNode } from "react";

/** A labelled card of rows. */
export function Group({ label, children }: { label?: string; children: ReactNode }): ReactNode {
  return (
    <section className="dg-form-group">
      {label ? <h6 className="dg-form-group-label">{label}</h6> : null}
      <div className="dg-form-card">{children}</div>
    </section>
  );
}

/** A number with its unit beside it, right-aligned the way a value reads. */
export function NumberRow({
  label,
  value,
  onChange,
  unit,
  prefix,
  min = 0,
  whole,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  unit?: string;
  prefix?: string;
  min?: number;
  whole?: boolean;
}): ReactNode {
  return (
    <label className="dg-form-row">
      <span className="dg-form-label">{label}</span>
      <span className="dg-form-number">
        {prefix ? <span className="dg-form-unit">{prefix}</span> : null}
        <input
          type="number"
          inputMode={whole ? "numeric" : "decimal"}
          min={min}
          step={whole ? 1 : "any"}
          value={value}
          onChange={(e) => {
            const n = Number(e.currentTarget.value) || 0;
            onChange(whole ? Math.floor(n) : n);
          }}
        />
        {unit ? <span className="dg-form-unit">{unit}</span> : null}
      </span>
    </label>
  );
}

/** Obsidian's own switch, so it looks like every other toggle in the app. */
export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}): ReactNode {
  return (
    <div className="dg-form-row">
      <span className="dg-form-label">
        {label}
        {hint ? <span className="dg-form-hint">{hint}</span> : null}
      </span>
      <div
        className={checked ? "checkbox-container is-enabled" : "checkbox-container"}
        role="switch"
        aria-checked={checked}
        aria-label={label}
        tabIndex={0}
        onClick={() => onChange(!checked)}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            onChange(!checked);
          }
        }}
      >
        <input type="checkbox" checked={checked} readOnly tabIndex={-1} />
      </div>
    </div>
  );
}

/** A whole number with − and + beside it, for a count a thumb changes one at a time. */
export function StepperRow({
  label,
  value,
  onChange,
  min = 0,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
}): ReactNode {
  return (
    <div className="dg-form-row">
      <span className="dg-form-label">{label}</span>
      <span className="dg-form-stepper">
        <button type="button" className="dg-form-step" disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
          −<span className="dg-sr-only"> one</span>
        </button>
        <input
          type="number"
          inputMode="numeric"
          min={min}
          step={1}
          aria-label={label}
          value={value}
          onChange={(e) => {
            const n = Math.floor(Number(e.currentTarget.value));
            if (n >= min) onChange(n);
          }}
        />
        <button type="button" className="dg-form-step" onClick={() => onChange(value + 1)}>
          +<span className="dg-sr-only"> one</span>
        </button>
      </span>
    </div>
  );
}
