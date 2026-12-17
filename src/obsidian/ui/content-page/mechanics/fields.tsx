/**
 * The controls a recipe form is made of: a labelled field, text and number inputs, a select, a
 * segmented choice, a stepper, chips to pick several from, and an element search. Each is
 * controlled and holds nothing of its own but what it is typing.
 */

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import type { ContentIndex } from "../../../../core/content";
import type { Element, Expr } from "../../../../core/types";
import { Icon } from "../../components";

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }): ReactNode {
  return (
    <div className="dg-mech-field">
      <span className="dg-mech-field-label">{label}</span>
      {children}
      {hint ? <span className="dg-mech-field-hint">{hint}</span> : null}
      {error ? <span className="dg-mech-field-error">{error}</span> : null}
    </div>
  );
}

export function TextInput({ value, onChange, placeholder, list, multiline }: { value: string; onChange(v: string): void; placeholder?: string; list?: string; multiline?: boolean }): ReactNode {
  if (multiline) return <textarea className="dg-mech-input dg-mech-textarea" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
  return <input className="dg-mech-input" type="text" value={value} placeholder={placeholder} list={list} onChange={(e) => onChange(e.target.value)} />;
}

/** A number, or an expression where the text isn't one: "1", "@abilities.cha.mod". */
export function exprFrom(text: string): Expr | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) && /^-?\d+(\.\d+)?$/.test(t) ? n : t;
}

export function ExprInput({ value, onChange, placeholder }: { value: Expr | undefined; onChange(v: Expr | undefined): void; placeholder?: string }): ReactNode {
  // The text as typed, so "1." or "@abil" survive a render; a value changed elsewhere replaces it.
  const [text, setText] = useState(() => (value === undefined ? "" : String(value)));
  useEffect(() => {
    if (exprFrom(text) !== value) setText(value === undefined ? "" : String(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      className="dg-mech-input"
      type="text"
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        onChange(exprFrom(e.target.value));
      }}
    />
  );
}

export interface Option<T extends string = string> {
  value: T;
  label: string;
}

export function Select<T extends string>({ value, options, onChange, placeholder }: { value: T | ""; options: readonly Option<T>[]; onChange(v: T): void; placeholder?: string }): ReactNode {
  const known = options.some((o) => o.value === value);
  return (
    <select className="dropdown dg-mech-select" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {placeholder !== undefined || !known ? <option value={known ? "" : value}>{known ? placeholder : value || placeholder || "—"}</option> : null}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: readonly Option<T>[]; onChange(v: T): void; label: string }): ReactNode {
  return (
    <div className="dg-mech-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className={`dg-mech-seg-option${o.value === value ? " is-active" : ""}`} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({ value, onChange, min = 1 }: { value: number; onChange(v: number): void; min?: number }): ReactNode {
  return (
    <div className="dg-mech-stepper">
      <button type="button" className="dg-mech-step" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min}>
        <Icon name="minus" />
        <span className="dg-sr-only">One fewer</span>
      </button>
      <span className="dg-mech-step-value">{value}</span>
      <button type="button" className="dg-mech-step" onClick={() => onChange(value + 1)}>
        <Icon name="plus" />
        <span className="dg-sr-only">One more</span>
      </button>
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange(v: boolean): void; label: string }): ReactNode {
  return (
    <label className="dg-mech-toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

/**
 * Pick several from a set: each option a chip that toggles. With `custom`, a value not in the
 * options can be typed and added; values already chosen that aren't options show too.
 */
export function Chips({ options, value, onChange, custom }: { options: readonly Option[]; value: readonly string[]; onChange(v: string[]): void; custom?: string }): ReactNode {
  const [typed, setTyped] = useState("");
  const extra = value.filter((v) => !options.some((o) => o.value === v)).map((v) => ({ value: v, label: v }));
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  const add = () => {
    const v = typed.trim();
    if (v && !value.includes(v)) onChange([...value, v]);
    setTyped("");
  };
  return (
    <div className="dg-mech-chips">
      {[...options, ...extra].map((o) => (
        <button key={o.value} type="button" className={`dg-mech-chip${value.includes(o.value) ? " is-on" : ""}`} aria-pressed={value.includes(o.value)} onClick={() => toggle(o.value)}>
          {o.label}
        </button>
      ))}
      {custom ? (
        <input
          className="dg-mech-input dg-mech-chip-input"
          value={typed}
          placeholder={custom}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          onBlur={add}
        />
      ) : null}
    </div>
  );
}

/** Searches the content by name: one element, or several with `multiple`. `kinds` narrows it. */
export function ElementSearch({
  index,
  kinds,
  value,
  onChange,
  placeholder = "Search by name",
}: {
  index?: ContentIndex;
  kinds?: readonly string[];
  value: readonly string[];
  onChange(ids: string[]): void;
  placeholder?: string;
}): ReactNode {
  const [query, setQuery] = useState("");
  const listId = useId();
  const pool = useMemo(() => (index ? (kinds?.length ? kinds.flatMap((k) => index.byKind(k)) : index.all()) : []), [index, kinds]);
  const q = query.trim().toLowerCase();
  const results: Element[] = q ? pool.filter((e) => e.name.toLowerCase().includes(q) && !value.includes(e.id)).slice(0, 30) : [];
  const nameOf = (id: string) => index?.get(id)?.name ?? id;
  return (
    <div className="dg-mech-search">
      {value.length ? (
        <div className="dg-mech-chips">
          {value.map((id) => (
            <button key={id} type="button" className="dg-mech-chip is-on" onClick={() => onChange(value.filter((x) => x !== id))}>
              {nameOf(id)}
              <Icon name="x" />
            </button>
          ))}
        </div>
      ) : null}
      <label className="dg-mech-input dg-mech-search-box">
        <Icon name="search" />
        <input value={query} placeholder={placeholder} aria-controls={listId} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {results.length ? (
        <ul className="dg-mech-results" id={listId}>
          {results.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                className="dg-mech-result"
                onClick={() => {
                  onChange([...value, e.id]);
                  setQuery("");
                }}
              >
                <span>{e.name}</span>
                <span className="dg-mech-result-kind">{index?.kindLabel(e.kind) ?? e.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
