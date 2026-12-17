/**
 * Add mechanic's picker and a recipe's form, opened through `useSheet` (docs/specs/
 * mechanics-foldout-spec.md, "Editing"): a dock layer beside the page on a desktop, a bottom sheet
 * on a phone. Picking a recipe opens its form on top of the picker, so the form's back is the
 * picker; Add or Save closes both. Nothing changes the draft until Add or Save, which is one change.
 */

import { useState, type ReactNode } from "react";
import { validateElement } from "../../../../core/content/validate";
import { MODIFIER_RECIPES, PICKABLE, RECIPE_GROUPS, recipe as recipeFor, type AnyRecipe, type PartRef, type PartWrite } from "../../../../core/editor/recipes";
import type { Row } from "../../../../core/editor/recipes/compact";
import { commitForm, type UpgradeEntry } from "../../../../core/editor/recipes/edit";
import type { ResourceForm } from "../../../../core/editor/recipes/use";
import { ALL_LEVELS } from "../../../../core/editor/templates";
import type { Element, EffectDef, Expr } from "../../../../core/types";
import { Icon } from "../../components";
import { useInDock, useSheet } from "../../narrow/sheet";
import { ExprInput, Field, Select, TextInput } from "./fields";
import { Store, useStore, type MechanicsHost } from "./host";
import { ResourceBody, RecipeFields } from "./recipe-fields";

type SheetController = ReturnType<typeof useSheet>;

/** What a form is opened for. */
export interface FormTarget {
  recipe: AnyRecipe;
  /** The row being edited; absent for Add. */
  row?: Row;
  /** Where the When field starts: the row's level, or Always. */
  level?: number;
  /** For an effect's own modifier: its effect's index; the When field is then fixed. */
  effect?: number;
  /**
   * Instead of committing, hand the writes back: an effect form adding a modifier to the effect it
   * is editing, which is only saved with the effect.
   */
  collect?(writes: PartWrite[]): void;
}

interface FormState {
  form: unknown;
  /** The When field: undefined for Always. */
  level?: number;
  upgrades: UpgradeEntry[];
  /** A resource folded into the action being edited. */
  folded?: ResourceForm;
  /** Feature only. */
  kind?: string;
}

// -- the picker -------------------------------------------------------------------------------

function matches(r: AnyRecipe, q: string): boolean {
  return !q || r.label.toLowerCase().includes(q) || r.description.toLowerCase().includes(q);
}

/**
 * The recipes a section offers: Feature only where features can be added, Class table only on a
 * class's or subclass's root, and only modifier recipes inside an effect.
 */
function offered(host: MechanicsHost, modifiersOnly: boolean): AnyRecipe[] {
  return PICKABLE.filter((r) => {
    if (modifiersOnly) return MODIFIER_RECIPES.includes(r.key);
    if (r.key === "feature") return !!host.edit?.addFeature;
    if (r.key === "classTable") return !!host.edit?.addTableColumn;
    return true;
  });
}

function PickerBody({ host, modifiersOnly, onPick, onClose }: { host: MechanicsHost; modifiersOnly: boolean; onPick(r: AnyRecipe): void; onClose(): void }): ReactNode {
  const docked = useInDock();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const recipes = offered(host, modifiersOnly).filter((r) => matches(r, q));
  const custom = recipes.find((r) => r.key === "customModifier");
  return (
    <div className="dg-mech-picker">
      {docked ? null : (
        <header className="dg-mech-sheet-head">
          <span className="dg-mech-sheet-title">Add mechanic</span>
          <button type="button" className="dg-mech-icon-button" onClick={onClose}>
            <Icon name="x" />
            <span className="dg-sr-only">Close</span>
          </button>
        </header>
      )}
      <label className="dg-mech-input dg-mech-search-box">
        <Icon name="search" />
        <input value={query} placeholder="Search recipes" aria-label="Search recipes" autoFocus={docked} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {docked ? (
        RECIPE_GROUPS.map((group) => {
          const list = recipes.filter((r) => r.group === group);
          if (!list.length) return null;
          return (
            <section key={group} className="dg-mech-picker-group">
              <h6 className="dg-mech-group-head">{group}</h6>
              {list.map((r) => (
                <button key={r.key} type="button" className="dg-mech-recipe" onClick={() => onPick(r)}>
                  <span className="dg-mech-recipe-icon">
                    <Icon name={r.icon} />
                  </span>
                  <span className="dg-mech-recipe-text">
                    {r.label}
                    <small>{r.description}</small>
                  </span>
                </button>
              ))}
            </section>
          );
        })
      ) : (
        <>
          <div className="dg-mech-tiles">
            {recipes
              .filter((r) => r !== custom)
              .map((r) => (
                <button key={r.key} type="button" className="dg-mech-tile" onClick={() => onPick(r)}>
                  <Icon name={r.icon} />
                  <span>{r.key === "resistance" ? "Resist / immune" : r.label}</span>
                </button>
              ))}
          </div>
          {custom ? (
            <button type="button" className="dg-mech-recipe" onClick={() => onPick(custom)}>
              <span className="dg-mech-recipe-icon">
                <Icon name={custom.icon} />
              </span>
              <span className="dg-mech-recipe-text">
                {custom.label}
                <small>{custom.description}</small>
              </span>
            </button>
          ) : null}
        </>
      )}
      {!recipes.length ? <p className="dg-editor-muted">No recipe matches "{query}".</p> : null}
    </div>
  );
}

/** The picker's body, which opens each form on top of itself. */
function Picker({ host, done, modifiersOnly, level, effect, collect }: { host: MechanicsHost; done(): void; modifiersOnly: boolean } & Pick<FormTarget, "level" | "effect" | "collect">): ReactNode {
  const sheet = useSheet();
  return (
    <PickerBody
      host={host}
      modifiersOnly={modifiersOnly}
      onClose={done}
      onPick={(r) =>
        openForm(sheet, host, { recipe: r, ...(level !== undefined ? { level } : {}), ...(effect !== undefined ? { effect } : {}), ...(collect ? { collect } : {}) }, { done, back: () => sheet.close() })
      }
    />
  );
}

/** Add mechanic: the picker, titled for its trail "<section> › Add mechanic". */
export function openPicker(sheet: SheetController, host: MechanicsHost, opts: { modifiersOnly?: boolean } & Pick<FormTarget, "level" | "effect" | "collect"> = {}): void {
  const done = () => sheet.close();
  sheet.open({
    title: `${host.sectionName || "Untitled"} › Add mechanic`,
    tall: true,
    headless: true,
    body: () => <Picker host={host} done={done} modifiersOnly={!!opts.modifiersOnly} level={opts.level} effect={opts.effect} collect={opts.collect} />,
  });
}

// -- the form ---------------------------------------------------------------------------------

/** Every part a row stands for: what Save replaces. */
export function rowParts(row: Row | undefined): PartRef[] {
  if (!row) return [];
  return [...row.refs, ...(row.folded ? [row.folded.ref] : []), ...row.upgrades.map((u) => u.ref)];
}

function initialState(host: MechanicsHost, target: FormTarget): FormState {
  const { recipe, row } = target;
  const form = row ? structuredClone(row.form) : recipe.blank(host.ctx);
  const level = target.level ?? (recipe.key === "feature" ? (host.edit?.slots?.[0]?.suggestedLevels?.[0] ?? 1) : undefined);
  return {
    form,
    ...(level !== undefined ? { level } : {}),
    upgrades: (row?.upgrades ?? []).map((u) => ({ level: u.level, value: u.to })),
    ...(row?.folded ? { folded: structuredClone(row.folded.form) as ResourceForm } : {}),
    ...(recipe.key === "feature" ? { kind: host.edit?.slots?.[0]?.kind ?? "" } : {}),
  };
}

/** The element as Add or Save would leave it, or an error that stops it. */
function preview(host: MechanicsHost, target: FormTarget, state: FormState): { element?: Element; errors: string[]; warnings: string[] } {
  const edit = host.edit;
  if (!edit) return { errors: [], warnings: [] };
  if (target.recipe.key === "feature") return { errors: (state.form as { name?: string }).name ? [] : ["Give the feature a name"], warnings: [] };
  if (target.recipe.key === "classTable") return { errors: (state.form as { name: string }).name.trim() ? [] : ["Name the column"], warnings: [] };
  const custom = state.form as { error?: string };
  if (target.recipe.key === "custom" && custom.error) return { errors: [custom.error], warnings: [] };
  if (target.collect) return { errors: [], warnings: [] };
  const extra = state.folded ? recipeFor("resource").write(state.folded, host.ctx) : [];
  const element = commitForm({
    element: edit.element,
    ...(edit.baseline ? { baseline: edit.baseline } : {}),
    recipe: target.recipe,
    form: state.form,
    ctx: host.ctx,
    ...(state.level !== undefined ? { level: state.level } : {}),
    ...(target.effect !== undefined ? { effect: target.effect } : {}),
    upgrades: state.upgrades,
    extra,
    old: rowParts(target.row),
    basis: edit.basis,
  });
  const before = new Set(validateElement(edit.element).diagnostics.map((d) => `${d.path}\u0000${d.message}`));
  const fresh = validateElement(element).diagnostics.filter((d) => !before.has(`${d.path}\u0000${d.message}`));
  const say = (d: (typeof fresh)[number]) => `${d.path ? `${d.path}: ` : ""}${d.message}`;
  return { element, errors: fresh.filter((d) => d.severity === "error").map(say), warnings: fresh.filter((d) => d.severity !== "error").map(say) };
}

function WhenField({ state, set, featureOnly }: { state: FormState; set(s: FormState): void; featureOnly: boolean }): ReactNode {
  const at = state.level !== undefined;
  return (
    <Field label="When">
      <div className="dg-mech-list-row">
        {featureOnly ? null : (
          <div className="dg-mech-seg" role="radiogroup" aria-label="When">
            <button type="button" role="radio" aria-checked={!at} className={`dg-mech-seg-option${!at ? " is-active" : ""}`} onClick={() => set({ ...state, level: undefined })}>
              Always
            </button>
            <button type="button" role="radio" aria-checked={at} className={`dg-mech-seg-option${at ? " is-active" : ""}`} onClick={() => set({ ...state, level: state.level ?? 1 })}>
              At level
            </button>
          </div>
        )}
        {at ? (
          <Select
            value={String(state.level)}
            options={ALL_LEVELS.map((n) => ({ value: String(n), label: `Level ${n}` }))}
            onChange={(v) => set({ ...state, level: Number(v), upgrades: state.upgrades.filter((u) => u.level > Number(v)) })}
          />
        ) : null}
      </div>
    </Field>
  );
}

function Upgrades({ target, state, set }: { target: FormTarget; state: FormState; set(s: FormState): void }): ReactNode {
  const rule = target.recipe.upgrade;
  if (!rule || !rule.identity(state.form) || target.effect !== undefined || target.collect) return null;
  const from = state.level ?? 0;
  const levels = ALL_LEVELS.filter((n) => n > from);
  const base = rule.value(state.form);
  const setAt = (i: number, entry: UpgradeEntry) => set({ ...state, upgrades: state.upgrades.map((u, j) => (j === i ? entry : u)) });
  return (
    <Field label="Improves at higher levels">
      <div className="dg-mech-list">
        {state.upgrades.map((u, i) => {
          const prev = i === 0 ? base : state.upgrades[i - 1]!.value;
          const small = typeof prev === "number" && typeof u.value === "number" && u.value <= prev;
          return (
            <div key={i} className="dg-mech-list-row">
              <Select value={String(u.level)} options={levels.map((n) => ({ value: String(n), label: `Level ${n}` }))} onChange={(v) => setAt(i, { ...u, level: Number(v) })} />
              <ExprInput value={u.value} onChange={(v: Expr | undefined) => setAt(i, { ...u, value: v ?? 0 })} />
              <button type="button" className="dg-mech-icon-button" onClick={() => set({ ...state, upgrades: state.upgrades.filter((_, j) => j !== i) })}>
                <Icon name="x" />
                <span className="dg-sr-only">Remove</span>
              </button>
              {small ? <span className="dg-mech-field-error">Won't apply: the larger value already wins.</span> : null}
            </div>
          );
        })}
        <button
          type="button"
          className="dg-mech-link-button"
          onClick={() => {
            const last = state.upgrades[state.upgrades.length - 1];
            const level = Math.min(20, Math.max(from + 1, (last?.level ?? from) + 1));
            const value = typeof (last?.value ?? base) === "number" ? ((last?.value ?? base) as number) + 1 : (last?.value ?? base ?? 1);
            set({ ...state, upgrades: [...state.upgrades, { level, value }].sort((a, b) => a.level - b.level) });
          }}
        >
          <Icon name="plus" /> Add level
        </button>
      </div>
    </Field>
  );
}

/** An effect's own mechanics, inside its form: listed, removable, and added to through the picker. */
function EffectMechanics({ store, host }: { store: Store<FormState>; host: MechanicsHost }): ReactNode {
  const sheet = useSheet();
  const state = useStore(store);
  const effect = (state.form as { effect: EffectDef }).effect;
  const modifiers = effect.modifiers ?? [];
  /** The effect as the form holds it now, with its modifiers changed. */
  const withModifiers = (change: (list: NonNullable<EffectDef["modifiers"]>) => NonNullable<EffectDef["modifiers"]>) => {
    const now = store.get();
    const e = (now.form as { effect: EffectDef }).effect;
    store.set({ ...now, form: { effect: { ...e, modifiers: change(e.modifiers ?? []) } } });
  };
  return (
    <Field label="Turns on">
      <div className="dg-mech-list">
        {modifiers.map((m, i) => {
          const ref = { array: "modifiers" as const, index: i, part: m };
          const r = PICKABLE.find((x) => MODIFIER_RECIPES.includes(x.key) && x.match(ref, host.ctx) !== undefined) ?? recipeFor("customModifier");
          return (
            <div key={i} className="dg-mech-list-row">
              <Icon name={r.icon} />
              <span className="dg-mech-grow">{r.summary(r.match(ref, host.ctx), host.ctx).short}</span>
              <button type="button" className="dg-mech-icon-button" onClick={() => withModifiers((list) => list.filter((_, j) => j !== i))}>
                <Icon name="x" />
                <span className="dg-sr-only">Remove</span>
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="dg-mech-link-button"
          onClick={() =>
            openPicker(sheet, host, {
              modifiersOnly: true,
              collect: (writes) => withModifiers((list) => [...list, ...writes.filter((w) => w.array === "modifiers").map((w) => w.part as (typeof list)[number])]),
            })
          }
        >
          <Icon name="plus" /> Add a modifier
        </button>
      </div>
    </Field>
  );
}

interface FormControls {
  /** Closes the form and anything it was opened from: the picker too. */
  done(): void;
  /** Back to the picker; absent when the form was opened from a row. */
  back?(): void;
  /** Delete, for an existing row. */
  remove?(): void;
}

function FormBody({ host, target, store, controls }: { host: MechanicsHost; target: FormTarget; store: Store<FormState>; controls: FormControls }): ReactNode {
  const docked = useInDock();
  const state = useStore(store);
  const { recipe } = target;
  const set = (form: unknown) => store.set({ ...store.get(), form });
  const { errors, warnings } = preview(host, target, state);
  const summary = recipe.key === "feature" ? undefined : recipe.summary(state.form, host.ctx);
  const isFeature = recipe.key === "feature";
  const featureForm = state.form as { name?: string };
  const slots = host.edit?.slots ?? [];
  return (
    <div className="dg-mech-form">
      {docked ? null : (
        <header className="dg-mech-sheet-head">
          {controls.back ? (
            <button type="button" className="dg-mech-icon-button" onClick={controls.back}>
              <Icon name="chevron-left" />
              <span className="dg-sr-only">Back to recipes</span>
            </button>
          ) : null}
          <Icon name={recipe.icon} />
          <span className="dg-mech-sheet-title">{recipe.label}</span>
          <button type="button" className="dg-mech-icon-button" onClick={controls.done}>
            <Icon name="x" />
            <span className="dg-sr-only">Close</span>
          </button>
        </header>
      )}
      {target.effect === undefined && !target.collect && recipe.key !== "classTable" ? <WhenField state={state} set={(s) => store.set(s)} featureOnly={isFeature} /> : null}
      {isFeature ? (
        <>
          <Field label="Name">
            <TextInput value={featureForm.name ?? ""} placeholder="Radiant Vow" onChange={(name) => set({ ...featureForm, name })} />
          </Field>
          {slots.length > 1 ? (
            <Field label="Kind">
              <Select value={state.kind ?? ""} options={slots.map((s) => ({ value: s.kind, label: host.index?.kindLabel(s.kind) ?? s.kind }))} onChange={(kind) => store.set({ ...store.get(), kind })} />
            </Field>
          ) : null}
        </>
      ) : (
        <RecipeFields recipe={recipe} form={state.form} set={set} host={host} />
      )}
      {recipe.key === "effect" ? <EffectMechanics store={store} host={host} /> : null}
      {state.folded ? (
        <section className="dg-mech-subform">
          <h6 className="dg-mech-group-head">Uses</h6>
          <ResourceBody resource={state.folded.resource} set={(resource) => store.set({ ...store.get(), folded: { resource } })} />
        </section>
      ) : null}
      <Upgrades target={target} state={state} set={(s) => store.set(s)} />
      {summary ? (
        <div className="dg-mech-reads">
          <span className="dg-mech-reads-head">Reads as</span>
          <div className="dg-mech-reads-row">
            <Icon name={recipe.icon} />
            <span>
              <Sentence text={summary.sentence} />
              {summary.meta ? <span className="dg-mech-meta"> · {summary.meta}</span> : null}
            </span>
          </div>
          {recipe.saves ? <span className="dg-mech-reads-saves">{recipe.saves(state.form, host.ctx)}</span> : null}
        </div>
      ) : null}
      {errors.length || warnings.length ? (
        <ul className="dg-editor-diagnostics">
          {errors.map((e, i) => (
            <li key={`e${i}`} className="is-error">
              {e}
            </li>
          ))}
          {warnings.map((w, i) => (
            <li key={`w${i}`} className="is-warning">
              {w}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function FormActions({ host, target, store, controls }: { host: MechanicsHost; target: FormTarget; store: Store<FormState>; controls: FormControls }): ReactNode {
  const state = useStore(store);
  const { errors, element } = preview(host, target, state);
  const editing = !!target.row;
  const submit = () => {
    const edit = host.edit;
    if (!edit) return;
    if (target.recipe.key === "feature") {
      edit.addFeature?.(state.kind ?? "", (state.form as { name?: string }).name ?? "", state.level ?? 1);
      controls.done();
      return;
    }
    if (target.recipe.key === "classTable") {
      edit.addTableColumn?.((state.form as { name: string }).name.trim());
      controls.done();
      return;
    }
    if (target.collect) {
      target.collect(target.recipe.write(state.form, host.ctx));
      controls.done();
      return;
    }
    if (!element) return;
    edit.commit(element);
    controls.done();
  };
  return (
    <div className="dg-mech-actions">
      {editing && controls.remove ? (
        <button type="button" className="dg-mech-button mod-warning" onClick={controls.remove}>
          Delete
        </button>
      ) : null}
      <span className="dg-mech-grow" />
      <button type="button" className="dg-mech-button" onClick={controls.done}>
        Cancel
      </button>
      <button type="button" className="dg-mech-button mod-cta" disabled={errors.length > 0} onClick={submit}>
        {editing ? "Save" : target.recipe.key === "classTable" ? "Add column" : target.collect || target.recipe.key.startsWith("custom") ? "Add" : `Add ${target.recipe.label.toLowerCase()}`}
      </button>
    </div>
  );
}

/** A recipe's form, for Add (no row) or Save (a row). */
export function openForm(sheet: SheetController, host: MechanicsHost, target: FormTarget, controls: FormControls): void {
  const store = new Store<FormState>(initialState(host, target));
  sheet.open({
    title: target.row ? target.row.summary.short || target.recipe.label : target.recipe.label,
    tall: true,
    headless: true,
    body: () => <FormBody host={host} target={target} store={store} controls={controls} />,
    actions: () => <FormActions host={host} target={target} store={store} controls={controls} />,
  });
}

/** A sentence whose `**names**` are bold. */
export function Sentence({ text }: { text: string }): ReactNode {
  const parts = text.split("**");
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <b key={i}>{p}</b> : p))}
    </>
  );
}
