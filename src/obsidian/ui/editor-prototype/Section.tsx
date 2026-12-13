/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * One section of the page (spec §3): kind label, title, lens toggle, body, Mechanics bar. No
 * card, border or divider; the kind label and the gap above it are the only separation. The
 * levels it offers, the parts it lists first and the fields it shows are the kind's template.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { validateElement } from "../../../core/content/validate";
import { sameValue } from "../../../core/patch/hash";
import { grantId, type DraftSection, type Lens } from "../../../core/editor/draft";
import { ALL_LEVELS } from "../../../core/editor/templates";
import type { FieldSuggestion, IdCollision } from "../../../core/content/kind-template";
import type { ChildSlot, Diagnostic, Element, PartName } from "../../../core/types";
import { Icon } from "../components";
import { ProseEditor, type ProseEditorRef } from "./ProseEditor";

export interface SectionActions {
  setName(name: string): void;
  setText(text: string): void;
  setLens(lens: Lens): void;
  /** Replaces the element from the JSON lens; returns an error to show instead. */
  replace(element: Element): string | undefined;
  /** Asks before a saved element's id changes; resolves whether to change it. */
  confirmIdChange(next: Element): Promise<boolean>;
  /** Whether an id is taken by something else, for an id typed but not yet confirmed. */
  checkId(id: string): IdCollision | undefined;
  /** Root only: a child of the slot's kind at a level. */
  addChild?(kind: string, level: number): void;
  /** Children only. */
  setLevel?(level: number): void;
  remove?(): void;
}

export interface SectionProps {
  section: DraftSection;
  isRoot: boolean;
  /** A child's level: where the root grants it. */
  level?: number;
  kindLabel: string;
  /** A kind's display label, for the add buttons when a root offers more than one kind. */
  kindLabelOf(kind: string): string;
  /** Root only: the kinds it offers to add, from its kind's template. */
  slots?: readonly ChildSlot[];
  /** The parts to list first, from the kind's template. */
  partOrder?: readonly PartName[];
  /** The fields the kind's template suggests. */
  fields: readonly FieldSuggestion[];
  /** Another element that holds this section's id. */
  collision?: IdCollision;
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

export function Section(props: SectionProps): ReactNode {
  const { section, isRoot, level, kindLabel, nameOf, sourcePath, unresolved, focusTitle, onTitleFocused, actions } = props;
  const { element } = section;
  const prose = useRef<ProseEditorRef>(null);
  const title = useRef<HTMLInputElement>(null);
  const { diagnostics, collision } = useDebouncedDiagnostics(element, props.collision);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!focusTitle || !title.current) return;
    title.current.focus();
    title.current.select();
    onTitleFocused?.();
  }, [focusTitle, onTitleFocused]);

  const warnings = [
    ...diagnostics.filter((d) => d.severity !== "error").map((d) => d.message),
    ...(collision?.severity === "warning" ? [collision.message] : []),
    ...(unresolved ?? []).map((id) => `no element "${id}" for this grant`),
  ];
  const errors = [...diagnostics.filter((d) => d.severity === "error"), ...(collision?.severity === "error" ? [collision] : [])];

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
        {section.lens === "fields" && <FieldsLens element={element} fields={props.fields} nameOf={nameOf} />}
        {section.lens === "json" && <JsonLens section={section} collision={collision} actions={actions} />}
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
          <PartRows element={element} order={props.partOrder} nameOf={nameOf} />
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
                  {"path" in d && d.path ? <code>{d.path}</code> : null} {d.message}
                </li>
              ))}
              {diagnostics
                .filter((d) => d.severity !== "error")
                .map((d, i) => (
                  <li key={`w${i}`} className="is-warning">
                    {d.path ? <code>{d.path}</code> : null} {d.message}
                  </li>
                ))}
              {collision?.severity === "warning" && (
                <li className="is-warning">
                  <code>id</code> {collision.message}
                </li>
              )}
              {(unresolved ?? []).map((id) => (
                <li key={id} className="is-warning">
                  <code>levels</code> no element "{id}" for this grant
                </li>
              ))}
            </ul>
          )}
          {isRoot && actions.addChild && props.slots?.map((slot) => (
            <AddChild key={slot.kind} slot={slot} label={props.slots!.length > 1 ? props.kindLabelOf(slot.kind) : undefined} add={actions.addChild!} />
          ))}
          {!isRoot && actions.remove && (
            <button className="dg-editor-delete mod-warning" onClick={actions.remove}>
              Delete {kindLabel.toLowerCase()}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** One "+ Lv N" per level the slot suggests, and "Other level" for any of 1 to 20. */
function AddChild({ slot, label, add }: { slot: ChildSlot; label?: string; add(kind: string, level: number): void }): ReactNode {
  const suffix = label ? ` ${label}` : "";
  return (
    <div className="dg-editor-add">
      {(slot.suggestedLevels ?? []).map((n) => (
        <button key={n} className="dg-editor-add-button" onClick={() => add(slot.kind, n)}>
          + Lv {n}
          {suffix}
        </button>
      ))}
      <label className="dg-editor-add-button dg-editor-add-other">
        <span>+ Other level{suffix}</span>
        <select
          value=""
          onChange={(e) => {
            if (e.target.value) add(slot.kind, Number(e.target.value));
          }}
          aria-label={`Add at another level${suffix}`}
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

/** Validation and the id's collision after every change, 300 ms after the last. */
function useDebouncedDiagnostics(element: Element, collision: IdCollision | undefined): { diagnostics: Diagnostic[]; collision?: IdCollision } {
  const [state, setState] = useState(() => ({ diagnostics: validateElement(element).diagnostics, collision }));
  useEffect(() => {
    const timer = window.setTimeout(() => setState({ diagnostics: validateElement(element).diagnostics, collision }), 300);
    return () => window.clearTimeout(timer);
  }, [element, collision?.message, collision?.severity]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    diagnostics: [...state.diagnostics].sort((a, b) => Number(b.severity === "error") - Number(a.severity === "error")),
    ...(state.collision ? { collision: state.collision } : {}),
  };
}

// -- lenses ---------------------------------------------------------------------------

/** Element fields that are never a scalar to list: the name and text have their own editors, and parts are mechanics. */
const NOT_FIELDS = new Set(["name", "text", "levels", "grants", "choices", "modifiers", "resources", "actions", "effects", "innateSpells", "equipment", "spellListAdditions"]);

function shown(value: unknown, field: FieldSuggestion | undefined, nameOf: (id: string) => string | undefined): string {
  if (value === undefined) return "—";
  if (Array.isArray(value)) return value.length ? value.map(String).join(", ") : "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (field?.type === "ref" && typeof value === "string") return nameOf(value) ?? value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * Read-only until the field editor comes: the id, kind and source, then the fields the kind's
 * template suggests (empty ones too), then anything else scalar the element carries.
 */
function FieldsLens({ element, fields, nameOf }: { element: Element; fields: readonly FieldSuggestion[]; nameOf(id: string): string | undefined }): ReactNode {
  const suggested = new Map(fields.map((f) => [f.key, f]));
  const rest = Object.keys(element).filter((k) => !["id", "kind", "source"].includes(k) && !suggested.has(k) && !NOT_FIELDS.has(k));
  const rows: { key: string; label: string; field?: FieldSuggestion }[] = [
    { key: "id", label: "Id" },
    { key: "kind", label: "Kind" },
    { key: "source", label: "Source" },
    ...fields.map((f) => ({ key: f.key, label: f.label, field: f })),
    ...rest.map((k) => ({ key: k, label: k })),
  ];
  return (
    <div className="dg-editor-fields">
      <p className="dg-editor-muted">The field editor comes later. These are the fields this kind shows.</p>
      <dl>
        {rows.map(({ key, label, field }) => (
          <div key={key} className="dg-editor-field">
            <dt>{label}</dt>
            <dd>
              {shown(element[key], field, nameOf)}
              {field?.hint && <div className="dg-editor-muted">{field.hint}</div>}
            </dd>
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
 * errors; until then the buffer stays as typed and the element keeps its last good value. A
 * change to a saved element's id is held until the buffer loses focus, and is only taken once
 * it is confirmed.
 */
function JsonLens({ section, collision, actions }: { section: DraftSection; collision?: IdCollision; actions: SectionActions }): ReactNode {
  const { element } = section;
  const [buffer, setBuffer] = useState(() => pretty(element));
  const [error, setError] = useState<string>();
  /** The buffer as parsed, while its id change waits to be confirmed. */
  const [pending, setPending] = useState<Element>();
  const [pendingCollision, setPendingCollision] = useState<IdCollision>();
  const area = useRef<HTMLTextAreaElement>(null);
  const current = useRef(section);
  current.current = section;
  const checkId = useRef(actions.checkId);
  checkId.current = actions.checkId;

  // A change from elsewhere (the title) reaches the buffer, unless the buffer is mid-edit.
  useEffect(() => {
    if (error || pending) return;
    setBuffer((text) => {
      try {
        if (sameValue(JSON.parse(text), element)) return text;
      } catch {
        return text;
      }
      return pretty(element);
    });
  }, [element, error, pending]);

  useEffect(() => {
    const timer = window.setTimeout(() => setPendingCollision(pending ? checkId.current(pending.id) : undefined), 300);
    return () => window.clearTimeout(timer);
  }, [pending?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
    const next = parsed as Element;
    const { baseline, element: now } = current.current;
    // A saved element's id, changing to anything but what it was saved as: held for confirming.
    if (baseline && next.id !== now.id && next.id !== baseline.id) {
      setError(undefined);
      setPending(next);
      return;
    }
    setPending(undefined);
    setError(actions.replace(next));
  };

  const onBlur = async () => {
    const next = pending;
    if (!next) return;
    const change = await actions.confirmIdChange(next);
    const kept = change ? next : { ...next, id: current.current.element.id };
    setPending(undefined);
    if (!change) setBuffer(pretty(kept));
    setError(actions.replace(kept));
  };

  const shownCollision = pending ? pendingCollision : collision;
  return (
    <div className="dg-editor-json">
      <textarea
        ref={area}
        className="dg-editor-json-area"
        spellCheck={false}
        value={buffer}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => void onBlur()}
      />
      {pending && <div className="dg-editor-muted">The id has changed. Click away from the JSON to confirm it.</div>}
      {shownCollision && <div className={shownCollision.severity === "error" ? "dg-editor-json-error" : "dg-editor-json-warning"}>{shownCollision.message}</div>}
      {error && <div className="dg-editor-json-error">{error}</div>}
    </div>
  );
}

// -- the parts ------------------------------------------------------------------------

const PARTS = ["grants", "choices", "modifiers", "resources", "actions", "effects", "innateSpells", "equipment", "levels"] as const;
type Part = (typeof PARTS)[number];

function named(item: unknown): string {
  if (typeof item === "string") return item;
  if (!item || typeof item !== "object") return String(item);
  const o = item as { name?: unknown; id?: unknown; spell?: unknown };
  return String(o.name ?? o.spell ?? o.id ?? "?");
}

/** One line for a part: what a reader needs to recognise it. */
function summary(part: Part, value: unknown, nameOf: (id: string) => string | undefined): string {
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

/** The parts the element carries: the template's first, in its order, then the rest in schema order. */
function PartRows({ element, order, nameOf }: { element: Element; order?: readonly PartName[]; nameOf(id: string): string | undefined }): ReactNode {
  const ordered: Part[] = [...(order ?? []), ...PARTS.filter((p) => !(order as readonly string[] | undefined)?.includes(p))];
  const present = ordered.filter((p) => element[p] !== undefined);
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
