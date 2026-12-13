/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * One section of the page (spec §3): kind label, title, lens toggle, body, Mechanics bar. No
 * card, border or divider; the kind label and the gap above it are the only separation.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { validateElement } from "../../../core/content/validate";
import { sameValue } from "../../../core/patch/hash";
import { grantId, levelOf, type DraftSection, type Lens } from "../../../core/editor/draft";
import { ALL_LEVELS, FEATURE_LEVELS } from "../../../core/editor/templates";
import type { Diagnostic, Element } from "../../../core/types";
import { Icon } from "../components";
import { ProseEditor, type ProseEditorRef } from "./ProseEditor";

export interface SectionActions {
  setName(name: string): void;
  setText(text: string): void;
  setLens(lens: Lens): void;
  /** Replaces the element from the JSON lens; returns an error to show instead. */
  replace(element: Element): string | undefined;
  /** Root only. */
  addFeature?(level: number): void;
  /** Children only. */
  setLevel?(level: number): void;
  remove?(): void;
}

export interface SectionProps {
  section: DraftSection;
  /** The root element, for a child's level and for grant names. */
  root: Element;
  isRoot: boolean;
  kindLabel: string;
  /** A grant's name: the page's own children first, then the content. */
  nameOf(id: string): string | undefined;
  sourcePath?: string;
  /** Grants on the root that name nothing; shown as warnings on its Mechanics bar. */
  unresolved?: string[];
  focusTitle?: boolean;
  onTitleFocused?(): void;
  actions: SectionActions;
}

const LENSES: { lens: Lens; icon: string; label: string }[] = [
  { lens: "text", icon: "text-cursor", label: "Text" },
  { lens: "fields", icon: "rectangle-ellipsis", label: "Fields" },
  { lens: "json", icon: "braces", label: "JSON" },
];

export function Section({ section, root, isRoot, kindLabel, nameOf, sourcePath, unresolved, focusTitle, onTitleFocused, actions }: SectionProps): ReactNode {
  const { element } = section;
  const prose = useRef<ProseEditorRef>(null);
  const title = useRef<HTMLInputElement>(null);
  const diagnostics = useDebouncedDiagnostics(element);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!focusTitle || !title.current) return;
    title.current.focus();
    title.current.select();
    onTitleFocused?.();
  }, [focusTitle, onTitleFocused]);

  const level = isRoot ? undefined : levelOf(root, element.id);
  const warnings = [...diagnostics.filter((d) => d.severity !== "error").map((d) => d.message), ...(unresolved ?? []).map((id) => `no element "${id}" for this grant`)];
  const errors = diagnostics.filter((d) => d.severity === "error");

  return (
    <section className="dg-editor-section">
      <div className="dg-editor-kind">
        {!isRoot && (
          <label className="dg-editor-level-chip">
            <span>Lv {level ?? "?"}</span>
            <select value={level ?? ""} onChange={(e) => actions.setLevel?.(Number(e.target.value))} aria-label="Level">
              {level === undefined && <option value="">?</option>}
              {ALL_LEVELS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
        {!isRoot && <span className="dg-editor-kind-sep">·</span>}
        <span>{kindLabel}</span>
      </div>

      <div className="dg-editor-header">
        <input
          ref={title}
          className="dg-editor-title"
          value={element.name}
          placeholder="Name"
          onChange={(e) => actions.setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (section.lens !== "text") actions.setLens("text");
            window.setTimeout(() => prose.current?.focus(), 0);
          }}
        />
        <div className="dg-editor-lenses" role="radiogroup" aria-label="Lens">
          {LENSES.map((l) => (
            <button
              key={l.lens}
              className={`dg-editor-lens${section.lens === l.lens ? " is-active" : ""}`}
              role="radio"
              aria-checked={section.lens === l.lens}
              onClick={() => actions.setLens(l.lens)}
            >
              <Icon name={l.icon} />
              <span className="dg-sr-only">{l.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="dg-editor-body">
        {section.lens === "text" && (
          <ProseEditor ref={prose} value={element.text ?? ""} placeholder="Write the description…" sourcePath={sourcePath} onChange={actions.setText} />
        )}
        {section.lens === "fields" && <FieldsLens element={element} />}
        {section.lens === "json" && <JsonLens element={element} replace={actions.replace} />}
      </div>

      <button className="dg-editor-mechanics-bar" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="wrench" />
        <span className="dg-editor-mechanics-label">Mechanics</span>
        {errors.length > 0 && <span className="dg-editor-count is-error">{errors.length}</span>}
        {warnings.length > 0 && <span className="dg-editor-count is-warning">{warnings.length}</span>}
        <Icon name={open ? "chevron-up" : "chevron-down"} />
      </button>
      {open && (
        <div className="dg-editor-mechanics">
          <PartRows element={element} nameOf={nameOf} />
          <a
            className="dg-editor-json-link"
            href="#"
            onClick={(e) => {
              e.preventDefault();
              actions.setLens("json");
            }}
          >
            Edit in JSON
          </a>
          {(errors.length > 0 || warnings.length > 0) && (
            <ul className="dg-editor-diagnostics">
              {errors.map((d, i) => (
                <li key={`e${i}`} className="is-error">
                  {d.path ? <code>{d.path}</code> : null} {d.message}
                </li>
              ))}
              {diagnostics
                .filter((d) => d.severity !== "error")
                .map((d, i) => (
                  <li key={`w${i}`} className="is-warning">
                    {d.path ? <code>{d.path}</code> : null} {d.message}
                  </li>
                ))}
              {(unresolved ?? []).map((id) => (
                <li key={id} className="is-warning">
                  <code>levels</code> no element "{id}" for this grant
                </li>
              ))}
            </ul>
          )}
          {isRoot && actions.addFeature && <AddFeature add={actions.addFeature} />}
          {!isRoot && actions.remove && (
            <button className="dg-editor-delete mod-warning" onClick={actions.remove}>
              Delete feature
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function AddFeature({ add }: { add(level: number): void }): ReactNode {
  return (
    <div className="dg-editor-add">
      {FEATURE_LEVELS.map((n) => (
        <button key={n} className="dg-editor-add-button" onClick={() => add(n)}>
          + Lv {n}
        </button>
      ))}
      <label className="dg-editor-add-button dg-editor-add-other">
        <span>+ Other level</span>
        <select
          value=""
          onChange={(e) => {
            if (e.target.value) add(Number(e.target.value));
          }}
          aria-label="Add a feature at another level"
        >
          <option value="">Level…</option>
          {ALL_LEVELS.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** Validation after every change, 300 ms after the last. */
function useDebouncedDiagnostics(element: Element): Diagnostic[] {
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>(() => validateElement(element).diagnostics);
  useEffect(() => {
    const timer = window.setTimeout(() => setDiagnostics(validateElement(element).diagnostics), 300);
    return () => window.clearTimeout(timer);
  }, [element]);
  return [...diagnostics].sort((a, b) => Number(b.severity === "error") - Number(a.severity === "error"));
}

// -- lenses ---------------------------------------------------------------------------

const FIELD_NAMES = ["id", "kind", "source", "page", "class", "tags"] as const;

function FieldsLens({ element }: { element: Element }): ReactNode {
  return (
    <div className="dg-editor-fields">
      <p className="dg-editor-muted">The field editor comes later. These are the fields this kind will show.</p>
      <dl>
        {FIELD_NAMES.filter((f) => element[f] !== undefined).map((f) => (
          <div key={f} className="dg-editor-field">
            <dt>{f}</dt>
            <dd>{Array.isArray(element[f]) ? (element[f] as unknown[]).join(", ") : String(element[f])}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function pretty(element: Element): string {
  return JSON.stringify(element, null, 2);
}

/**
 * The whole element as JSON. A change applies once the buffer parses and validates without
 * errors; until then the buffer stays as typed and the element keeps its last good value.
 */
function JsonLens({ element, replace }: { element: Element; replace(element: Element): string | undefined }): ReactNode {
  const [buffer, setBuffer] = useState(() => pretty(element));
  const [error, setError] = useState<string>();
  const area = useRef<HTMLTextAreaElement>(null);

  // A change from elsewhere (the title) reaches the buffer, unless the buffer is mid-edit.
  useEffect(() => {
    if (error) return;
    setBuffer((current) => {
      try {
        if (sameValue(JSON.parse(current), element)) return current;
      } catch {
        return current;
      }
      return pretty(element);
    });
  }, [element, error]);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [buffer]);

  const onChange = (text: string) => {
    setBuffer(text);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    const first = validateElement(parsed).diagnostics.find((d) => d.severity === "error");
    if (first) {
      setError(`${first.path ? `${first.path}: ` : ""}${first.message}`);
      return;
    }
    setError(replace(parsed as Element));
  };

  return (
    <div className="dg-editor-json">
      <textarea ref={area} className="dg-editor-json-area" spellCheck={false} value={buffer} onChange={(e) => onChange(e.target.value)} />
      {error && <div className="dg-editor-json-error">{error}</div>}
    </div>
  );
}

// -- the parts ------------------------------------------------------------------------

const PARTS = ["grants", "choices", "modifiers", "resources", "actions", "effects", "innateSpells", "equipment", "levels"] as const;

function named(item: unknown): string {
  if (typeof item === "string") return item;
  if (!item || typeof item !== "object") return String(item);
  const o = item as { name?: unknown; id?: unknown; spell?: unknown };
  return String(o.name ?? o.spell ?? o.id ?? "?");
}

/** One line for a part: what a reader needs to recognise it. */
function summary(part: (typeof PARTS)[number], value: unknown, nameOf: (id: string) => string | undefined): string {
  if (part === "levels") {
    const levels = Object.entries((value ?? {}) as Record<string, { grants?: unknown[] }>);
    return levels
      .map(([n, entry]) => `${n}: ${(entry.grants ?? []).map((g) => nameOf(grantId(g as string)) ?? grantId(g as string)).join(", ") || "…"}`)
      .join("; ");
  }
  const items = Array.isArray(value) ? value : [];
  if (part === "modifiers")
    return items
      .map((m) => {
        const { target, op, value: v } = m as { target?: string; op?: string; value?: unknown };
        return [target, op, v === undefined ? undefined : typeof v === "object" ? JSON.stringify(v) : String(v)].filter(Boolean).join(" ");
      })
      .join("; ");
  if (part === "grants") return items.map((g) => nameOf(grantId(g as string)) ?? grantId(g as string)).join(", ");
  return items.map(named).join(", ");
}

function PartRows({ element, nameOf }: { element: Element; nameOf(id: string): string | undefined }): ReactNode {
  const present = PARTS.filter((p) => element[p] !== undefined);
  if (!present.length) return <p className="dg-editor-muted">No mechanics yet.</p>;
  return (
    <ul className="dg-editor-parts">
      {present.map((p) => {
        const value = element[p];
        const count = Array.isArray(value) ? value.length : Object.keys((value ?? {}) as object).length;
        return (
          <li key={p} className="dg-editor-part">
            <span className="dg-editor-part-name">{p}</span>
            <span className="dg-editor-part-count">{count}</span>
            <span className="dg-editor-part-summary">{summary(p, value, nameOf)}</span>
          </li>
        );
      })}
    </ul>
  );
}
