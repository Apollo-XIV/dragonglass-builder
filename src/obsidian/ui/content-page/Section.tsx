/**
 * One section of a content page: kind label, title, body, Mechanics foldout. No
 * card, border or divider; the kind label and the gap above it are the only separation. The
 * fields it shows are the kind's template; its mechanics are the foldout's
 * (docs/specs/mechanics-foldout-spec.md).
 *
 * Read and edit are the same section: without `edit` every editor is inert, and the lens only
 * switches how it is read. The lens is the page's, so every section shows the same one.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { validateElement } from "../../../core/content/validate";
import { sameValue } from "../../../core/patch/hash";
import type { DraftSection } from "../../../core/editor/draft";
import { ALL_LEVELS } from "../../../core/editor/templates";
import type { FieldSuggestion, IdCollision } from "../../../core/content/kind-template";
import type { Diagnostic, Element, LevelBasis } from "../../../core/types";
import { Icon, Markdown } from "../components";
import { Foldout } from "./mechanics/Foldout";
import type { MechanicsHost } from "./mechanics/host";
import { ProseEditor, type ProseEditorRef } from "./ProseEditor";

export interface SectionActions {
  setName(name: string): void;
  setText(text: string): void;
  /** Replaces the element from the JSON lens; returns an error to show instead. */
  replace(element: Element): string | undefined;
  /** Asks before a saved element's id changes; resolves whether to change it. */
  confirmIdChange(next: Element): Promise<boolean>;
  /** Whether an id is taken by something else, for an id typed but not yet confirmed. */
  checkId(id: string): IdCollision | undefined;
  /** The Fields lens's "Levels count": stores `levelsBy`. */
  setLevelsBy(basis: LevelBasis): void;
  /** Children only. */
  setLevel?(level: number): void;
  /** Children only; absent where features can't be deleted. */
  remove?(): void;
}

/** What only an editable section has. */
export interface SectionEdit {
  actions: SectionActions;
  /** Another element that holds this section's id. */
  collision?: IdCollision;
  /** Grants on the root that name nothing; shown as warnings on its Mechanics bar. */
  unresolved?: string[];
  focusTitle?: boolean;
  onTitleFocused?(): void;
}

export interface SectionProps {
  section: DraftSection;
  isRoot: boolean;
  /** A child's level: where the root grants it. */
  level?: number;
  kindLabel: string;
  /** "New in patch" or "New", beside the kind label. */
  badge?: string;
  /** What the Mechanics foldout reads, and in edit mode changes. */
  mechanics: MechanicsHost;
  /** The fields the kind's template suggests. */
  fields: readonly FieldSuggestion[];
  /** A grant's name: the page's own children first, then the content. */
  nameOf(id: string): string | undefined;
  sourcePath?: string;
  /** The page's lens: one for every section, switched from the page's top-right corner. */
  lens: Lens;
  setLens(lens: Lens): void;
  /** Root only: the page's lens toggle, at the end of the kind label's row, overhanging it so it takes no line of its own. */
  corner?: ReactNode;
  /** Absent in read mode. */
  edit?: SectionEdit;
  /** Read mode, root only: the line under the title, with the supplying source and the Patched badge. */
  meta?: { sourceName?: string; patched: boolean };
  /** Root only: the class table, after the body and before the Mechanics foldout. */
  table?: ReactNode;
}

export type Lens = "text" | "fields" | "json";

const LENSES: { lens: Lens; icon: string; label: string }[] = [
  { lens: "text", icon: "text-cursor", label: "Text" },
  { lens: "fields", icon: "rectangle-ellipsis", label: "Fields" },
  { lens: "json", icon: "braces", label: "JSON" },
];

/** The Text / Fields / JSON pill: one per page, in its top-right corner, switching every section at once. */
export function LensToggle({ lens, setLens }: { lens: Lens; setLens(lens: Lens): void }): ReactNode {
  return (
    <div className="dg-editor-lenses" role="radiogroup" aria-label="Lens">
      {LENSES.map((l) => (
        <button
          key={l.lens}
          className={`dg-editor-lens${lens === l.lens ? " is-active" : ""}`}
          role="radio"
          aria-checked={lens === l.lens}
          onClick={() => setLens(l.lens)}
        >
          <Icon name={l.icon} />
          <span className="dg-sr-only">{l.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Section(props: SectionProps): ReactNode {
  const { section, isRoot, level, kindLabel, nameOf, sourcePath, edit, lens, setLens } = props;
  const actions = edit?.actions;
  const { element } = section;
  const prose = useRef<ProseEditorRef>(null);
  const title = useRef<HTMLInputElement>(null);
  const { diagnostics, collision } = useDebouncedDiagnostics(element, edit?.collision, !!edit);

  const focusTitle = edit?.focusTitle;
  const onTitleFocused = edit?.onTitleFocused;
  useEffect(() => {
    if (!focusTitle || !title.current) return;
    title.current.scrollIntoView({ behavior: "smooth", block: "center" });
    title.current.focus();
    title.current.select();
    onTitleFocused?.();
  }, [focusTitle, onTitleFocused]);

  const unresolved = edit?.unresolved ?? [];
  const warnings = [
    ...diagnostics.filter((d) => d.severity !== "error").map((d) => d.message),
    ...(collision?.severity === "warning" ? [collision.message] : []),
    ...unresolved.map((id) => `no element "${id}" for this grant`),
  ];
  const errors = [...diagnostics.filter((d) => d.severity === "error"), ...(collision?.severity === "error" ? [collision] : [])];

  return (
    <section className="dg-editor-section" data-element-id={element.id || undefined}>
      <div className="dg-editor-kind">
        {!isRoot && actions ? (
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
        ) : null}
        {!isRoot && !actions && level !== undefined ? <span className="dg-editor-level-chip is-static">Lv {level}</span> : null}
        {!isRoot && (actions || level !== undefined) ? <span className="dg-editor-kind-sep">·</span> : null}
        <span>{kindLabel}</span>
        {props.badge ? <span className="dg-mech-tag">{props.badge}</span> : null}
        {props.corner}
      </div>

      <div className="dg-editor-header">
        {actions ? (
          <input
            ref={title}
            className="dg-editor-title"
            value={element.name}
            placeholder="Name"
            onChange={(e) => actions.setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (lens !== "text") setLens("text");
              window.setTimeout(() => prose.current?.focus(), 0);
            }}
          />
        ) : (
          <h2 className="dg-editor-title">{element.name}</h2>
        )}
      </div>
      {props.meta && (props.meta.sourceName || props.meta.patched) ? (
        <div className="dg-editor-meta">
          {props.meta.sourceName ? <span>{props.meta.sourceName}</span> : null}
          {props.meta.patched ? <span className="dg-browser-badge">Patched</span> : null}
        </div>
      ) : null}

      <div className="dg-editor-body">
        {lens === "text" &&
          (actions ? (
            <ProseEditor ref={prose} value={element.text ?? ""} placeholder="Write the description…" sourcePath={sourcePath} onChange={actions.setText} />
          ) : (
            <ReadText element={element} sourcePath={sourcePath} />
          ))}
        {lens === "fields" && <FieldsLens element={element} fields={props.fields} nameOf={nameOf} editing={!!actions} basis={props.mechanics.basis} setLevelsBy={actions?.setLevelsBy} />}
        {lens === "json" && (actions ? <JsonLens section={section} collision={collision} actions={actions} /> : <pre className="dg-editor-json-read">{pretty(element)}</pre>)}
      </div>
      {props.table}

      <Foldout
        host={props.mechanics}
        errors={errors.length}
        warnings={warnings.length}
        diagnostics={
          errors.length > 0 || warnings.length > 0 ? (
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
              {unresolved.map((id) => (
                <li key={id} className="is-warning">
                  <code>levels</code> no element "{id}" for this grant
                </li>
              ))}
            </ul>
          ) : null
        }
        footer={
          !isRoot && actions?.remove ? (
            <button className="dg-editor-delete mod-warning" onClick={actions.remove}>
              Delete {kindLabel.toLowerCase()}
            </button>
          ) : null
        }
      />
    </section>
  );
}

/** Read mode's Text lens: the text, then the fluff, as a reading orders them. */
function ReadText({ element, sourcePath }: { element: Element; sourcePath?: string }): ReactNode {
  if (!element.text && !element.fluff) return <p className="dg-editor-muted">No text.</p>;
  return (
    <>
      {element.text ? <Markdown source={element.text} sourcePath={sourcePath} /> : null}
      {element.fluff ? <Markdown source={element.fluff} sourcePath={sourcePath} className="dg-fluff" /> : null}
    </>
  );
}

/** Validation and the id's collision after every change, 300 ms after the last; nothing in read mode. */
function useDebouncedDiagnostics(element: Element, collision: IdCollision | undefined, enabled: boolean): { diagnostics: Diagnostic[]; collision?: IdCollision } {
  const check = () => (enabled ? { diagnostics: validateElement(element).diagnostics, collision } : { diagnostics: [], collision: undefined });
  const [state, setState] = useState(check);
  useEffect(() => {
    const timer = window.setTimeout(() => setState(check()), 300);
    return () => window.clearTimeout(timer);
  }, [element, enabled, collision?.message, collision?.severity]); // eslint-disable-line react-hooks/exhaustive-deps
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
 * template suggests (empty ones too), then anything else scalar the element carries. Any element
 * with `levels` also shows "Levels count", which edit mode writes as `levelsBy`.
 */
function FieldsLens({
  element,
  fields,
  nameOf,
  editing,
  basis,
  setLevelsBy,
}: {
  element: Element;
  fields: readonly FieldSuggestion[];
  nameOf(id: string): string | undefined;
  editing: boolean;
  basis: LevelBasis;
  setLevelsBy?(basis: LevelBasis): void;
}): ReactNode {
  const suggested = new Map(fields.map((f) => [f.key, f]));
  const rest = Object.keys(element).filter((k) => !["id", "kind", "source", "levelsBy"].includes(k) && !suggested.has(k) && !NOT_FIELDS.has(k));
  const rows: { key: string; label: string; field?: FieldSuggestion }[] = [
    { key: "id", label: "Id" },
    { key: "kind", label: "Kind" },
    { key: "source", label: "Source" },
    ...fields.map((f) => ({ key: f.key, label: f.label, field: f })),
    ...rest.map((k) => ({ key: k, label: k })),
  ];
  const basisLabel = (b: LevelBasis) => (b === "class" ? "Class level" : "Character level");
  return (
    <div className="dg-editor-fields">
      {editing ? <p className="dg-editor-muted">The field editor comes later. These are the fields this kind shows.</p> : null}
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
        {element.levels ? (
          <div className="dg-editor-field">
            <dt>Levels count</dt>
            <dd>
              {setLevelsBy && element.kind !== "class" ? (
                <select className="dropdown" value={basis} onChange={(e) => setLevelsBy(e.target.value as LevelBasis)}>
                  <option value="class">{basisLabel("class")}</option>
                  <option value="character">{basisLabel("character")}</option>
                </select>
              ) : (
                basisLabel(basis)
              )}
            </dd>
          </div>
        ) : null}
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
