/**
 * Quick custom items: a menu of forms for the basic item types, From Existing Item and
 * From Scratch, and the same form to edit one later. Every form is drawn from the
 * definitions in `core/custom-item.ts`, so a new type needs no new UI.
 *
 * A custom item is inline in `inventory.5e`, in the element format source content uses.
 * From Existing it stays an instance of the original (`base`, plus only what changed)
 * unless the player detaches it.
 */

import { useMemo, useState, type ReactNode } from "react";
import {
  appendInventoryEntry,
  blankDraft,
  buildItem,
  CHARGE_RECHARGES,
  customItemId,
  draftFromItem,
  formTypeOf,
  ITEM_FORMS,
  ITEM_FORM_TYPES,
  itemDisplayName,
  overridesOf,
  RARITIES,
  type FormField,
  type ItemDraft,
  type ItemFormType,
} from "../../core/index";
import type { Element, InventoryFile, Modifier } from "../../core/types";
import type { CharacterStore } from "../character-store";
import { Icon, StepHead } from "./components";
import { FacetPicker } from "./builder/facet-picker";
import { GlanceLine } from "./item-glance";
import { characterFilterOf } from "./builder/model";
import { costText, ITEM_FACETS, itemIcon, itemRows, weightText } from "./builder/item-adapter";

type Step =
  | { step: "menu" }
  | { step: "existing" }
  | { step: "form"; draft: ItemDraft; base?: Element; scratch?: boolean; edit?: string };

const emptyFile = (): InventoryFile => ({ kind: "inventory", schemaVersion: 1, items: [] });
const suffix = (): string => Math.random().toString(36).slice(2, 6);

/** The menu, or with `edit` the form for one existing custom entry. */
export function CustomItemFlow({
  store,
  close,
  edit,
  exit,
}: {
  store: CharacterStore;
  close: () => void;
  edit?: string;
  /** Leave the flow for wherever it was opened from; the menu's back link and the form's Cancel. */
  exit?: () => void;
}): ReactNode {
  const [state, setState] = useState<Step>(() => {
    if (!edit) return { step: "menu" };
    const entry = store.data.inventory?.items.find((e) => e.uid === edit);
    const resolved = store.resolved?.inventory.find((i) => i.entry.uid === edit);
    const base = entry?.item?.base ? store.index?.get(entry.item.base) : undefined;
    return resolved
      ? { step: "form", draft: draftFromItem(resolved.element as never), base, edit }
      : { step: "menu" };
  });
  const rows = useMemo(() => (store.index ? itemRows(store.index) : []), [store.index]);

  if (state.step === "existing")
    return (
      <div className="dg-wizard dg-ci-existing">
        <StepHead title="Copy an existing item" back={() => setState({ step: "menu" })} backTo="new item" />
        <FacetPicker
        rows={rows}
        idOf={(r) => r.id}
        nameOf={(r) => r.name}
        searchOf={(r) => r.tags}
        facets={ITEM_FACETS}
        initialFilter={store.index ? characterFilterOf(store.index, store.data.build) : undefined}
        sourceOf={(r) => r.source?.label ?? r.tag}
        iconOf={(r) => itemIcon(r.element)}
        renderMeta={(r) => <GlanceLine element={r.element} extra={[weightText(r.weight), costText(r.value)]} />}
        added={{}}
        single
        onAdd={(r) =>
          setState({
            step: "form",
            draft: draftFromItem(r.element as never, formTypeOf(r.element)),
            base: r.element,
          })
        }
        onStep={() => {}}
        close={() => setState({ step: "menu" })}
        />
      </div>
    );

  if (state.step === "form")
    return (
      <ItemForm
        key={state.edit ?? state.base?.id ?? state.draft.type}
        store={store}
        initial={state.draft}
        base={state.base}
        scratch={state.scratch}
        edit={state.edit}
        close={close}
        back={state.edit ? undefined : () => setState({ step: "menu" })}
        exit={exit}
      />
    );

  return (
    <div className="dg-wizard dg-ci-menu">
      <StepHead title="New item" back={exit} backTo="items" />
      <div className="dg-ci-group" role="list" aria-label="Start from a type">
        {ITEM_FORM_TYPES.map((type) => (
          <MenuRow
            key={type}
            icon={FORM_ICONS[type]}
            label={ITEM_FORMS[type].label}
            hint={ITEM_FORMS[type].hint}
            onClick={() => setState({ step: "form", draft: blankDraft(type) })}
          />
        ))}
      </div>
      <div className="dg-ci-group" role="list" aria-label="Or start from">
        <MenuRow
          icon="copy"
          label="Copy an existing item"
          hint="Start from any item and change it"
          onClick={() => setState({ step: "existing" })}
        />
        <MenuRow
          icon="file-plus"
          label="Blank item"
          hint="Every field, type chosen as you go"
          onClick={() => setState({ step: "form", draft: blankDraft("gear"), scratch: true })}
        />
      </div>
    </div>
  );
}

/** Each form's picture: the item category icon its items will carry. */
const FORM_ICONS: Record<ItemFormType, string> = {
  weapon: "dg-item-weapon",
  armor: "dg-item-armor",
  shield: "dg-item-shield",
  tool: "dg-item-tool",
  consumable: "dg-item-potion",
  magic: "dg-item-magic",
  gear: "dg-item-gear",
};

/** One row of the menu: a badge, what it makes over what it asks for, and a chevron. */
function MenuRow({ icon, label, hint, onClick }: { icon: string; label: string; hint: string; onClick: () => void }): ReactNode {
  return (
    <button className="dg-ci-row" role="listitem" onClick={onClick}>
      <Icon name={icon} className="dg-ci-badge" />
      <span className="dg-ci-text">
        <span className="dg-ci-label">{label}</span>
        <span className="dg-ci-hint">{hint}</span>
      </span>
      <Icon name="chevron-right" className="dg-ci-chevron" />
    </button>
  );
}

function ItemForm({
  store,
  initial,
  base,
  scratch,
  edit,
  close,
  back,
  exit,
}: {
  store: CharacterStore;
  initial: ItemDraft;
  base?: Element;
  scratch?: boolean;
  edit?: string;
  close: () => void;
  back?: () => void;
  exit?: () => void;
}): ReactNode {
  const [draft, setDraft] = useState<ItemDraft>(initial);
  const [linked, setLinked] = useState(edit ? Boolean(store.data.inventory?.items.find((e) => e.uid === edit)?.item?.base) : true);
  const [quantity, setQuantity] = useState(1);
  const set = <K extends keyof ItemDraft>(key: K, value: ItemDraft[K]): void => setDraft((d) => ({ ...d, [key]: value }));
  const form = ITEM_FORMS[draft.type];
  const paths = store.index?.allStatPaths() ?? [];
  const own = form.fields.filter((f) => f.id !== "bonus");
  const bonus = form.fields.some((f) => f.id === "bonus");
  // Mundane things keep the magic folded away; anything already magic opens on it.
  const [magic, setMagic] = useState(
    () => draft.type === "magic" || !!initial.rarity || initial.attunement || !!initial.bonus || !!initial.charges,
  );

  const save = (): void => {
    const file = store.data.inventory ?? emptyFile();
    if (edit) {
      const at = file.items.findIndex((e) => e.uid === edit);
      const old = file.items[at];
      if (!old?.item) return close();
      const built = buildItem(draft, old.item.id ?? customItemId(draft.name, suffix()));
      const keep = linked && base;
      store.update("inventory", {
        ...file,
        items: file.items.map((e, i) => (i === at ? { ...e, item: keep ? overridesOf(base, built) : built } : e)),
      });
      return close();
    }
    const built = buildItem(draft, customItemId(draft.name, suffix()));
    store.update(
      "inventory",
      appendInventoryEntry(file, {
        item: linked && base ? overridesOf(base, built) : built,
        ...(quantity > 1 ? { quantity } : {}),
      }),
    );
    close();
  };

  return (
    <div className="dg-wizard dg-ci-form">
      {edit ? null : (
        <StepHead
          title={base ? `Copy of ${itemDisplayName(base.name)}` : scratch ? "Blank item" : `New ${form.label.toLowerCase()}`}
          back={back}
          backTo="new item"
        />
      )}
      <input
        className="dg-ci-name"
        type="text"
        placeholder="Item name"
        aria-label="Name"
        value={draft.name}
        onChange={(e) => set("name", e.currentTarget.value)}
      />
      {scratch ? (
        <Group label="Type">
          <ChipRow
            label="Type"
            options={ITEM_FORM_TYPES.map((t) => ({ value: t, label: ITEM_FORMS[t].label }))}
            value={draft.type}
            onChange={(type) =>
              setDraft({ ...blankDraft(type as ItemFormType), name: draft.name, weight: draft.weight, valueGp: draft.valueGp, text: draft.text })
            }
            bare
          />
        </Group>
      ) : null}
      {own.length ? (
        <Group label={form.label}>
          {own.map((field) => (
            <Field key={field.id} field={field} draft={draft} set={set} />
          ))}
        </Group>
      ) : null}
      <Group label="Details">
        <NumberRow label="Weight" unit="lb" value={draft.weight} onChange={(n) => set("weight", n)} />
        <NumberRow label="Value" unit="gp" value={draft.valueGp} onChange={(n) => set("valueGp", n)} />
        {draft.type === "consumable" && !edit ? (
          <NumberRow label="Quantity" value={quantity} min={1} whole onChange={(n) => setQuantity(Math.max(1, n))} />
        ) : null}
        <label className="dg-form-row is-stacked">
          <span className="dg-form-label">{draft.type === "consumable" ? "Effect" : "Description"}</span>
          <textarea
            className="dg-form-textarea"
            rows={3}
            placeholder={draft.type === "consumable" ? "What happens when it is used" : "What it looks like, what it does"}
            value={draft.text}
            onChange={(e) => set("text", e.currentTarget.value)}
          />
        </label>
        {base ? (
          <Toggle
            label={`Keep linked to ${itemDisplayName(base.name)}`}
            hint="Changes to the original still reach this one"
            checked={linked}
            onChange={setLinked}
          />
        ) : null}
      </Group>
      {magic ? (
        <Group label="Magic">
          <ChipRow
            label="Rarity"
            options={[{ value: "", label: "None" }, ...RARITIES.map((r) => ({ value: r, label: pretty(r) }))]}
            value={draft.rarity}
            onChange={(r) => set("rarity", r)}
          />
          {bonus ? <NumberRow label="Magic bonus" prefix="+" value={draft.bonus} whole onChange={(n) => set("bonus", n)} /> : null}
          <Toggle label="Requires attunement" checked={draft.attunement} onChange={(v) => set("attunement", v)} />
          <NumberRow
            label="Charges"
            value={draft.charges?.max ?? 0}
            whole
            onChange={(max) => set("charges", max > 0 ? { max, on: draft.charges?.on ?? "dawn" } : undefined)}
          />
          {draft.charges ? (
            <ChipRow
              label="Recharges"
              options={CHARGE_RECHARGES.map((on) => ({ value: on, label: pretty(on) }))}
              value={draft.charges.on}
              onChange={(on) => set("charges", { max: draft.charges!.max, on: on as never })}
            />
          ) : null}
        </Group>
      ) : (
        <div className="dg-ci-group">
          <button className="dg-ci-row" onClick={() => setMagic(true)}>
            <Icon name="dg-item-magic" className="dg-ci-badge" />
            <span className="dg-ci-text">
              <span className="dg-ci-label">Make it magic</span>
              <span className="dg-ci-hint">Rarity, attunement, charges{bonus ? ", a +N bonus" : ""}</span>
            </span>
            <Icon name="plus" className="dg-ci-chevron" />
          </button>
        </div>
      )}
      <Group label="Effects">
        <Toggle
          label="Only while equipped"
          hint="Its changes apply only while it is equipped"
          checked={draft.requiresEquipped}
          onChange={(v) => set("requiresEquipped", v)}
        />
        <ModifierList paths={paths} modifiers={draft.modifiers} onChange={(m) => set("modifiers", m)} />
      </Group>
      <div className="dg-ci-footer">
        <button className="dg-sheet-button" onClick={exit ?? close}>
          Cancel
        </button>
        <button className="dg-sheet-button is-primary" onClick={save} disabled={!draft.name.trim()}>
          {edit ? "Save" : "Add to inventory"}
        </button>
      </div>
    </div>
  );
}

/** "very-rare" as "Very rare", "short-rest" as "Short rest". */
const pretty = (value: string): string => {
  const words = value.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A labelled card of rows. */
function Group({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <section className="dg-form-group">
      <h6 className="dg-form-group-label">{label}</h6>
      <div className="dg-form-card">{children}</div>
    </section>
  );
}

/** A number with its unit beside it, right-aligned the way a value reads. */
function NumberRow({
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
function Toggle({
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

/** A few options as chips; `bare` leaves out the label when the group already says it. */
function ChipRow({
  label,
  options,
  value,
  onChange,
  bare,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  bare?: boolean;
}): ReactNode {
  return (
    <div className="dg-form-row is-stacked" role="group" aria-label={label}>
      {bare ? null : <span className="dg-form-label">{label}</span>}
      <span className="dg-segmented">
        {options.map((o) => (
          <button
            key={o.value}
            className={value === o.value ? "dg-n-chip is-active" : "dg-n-chip"}
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </span>
    </div>
  );
}

/** Up to this many options read as chips; more go in a menu. */
const CHIP_LIMIT = 6;

function Field({
  field,
  draft,
  set,
}: {
  field: FormField;
  draft: ItemDraft;
  set: <K extends keyof ItemDraft>(key: K, value: ItemDraft[K]) => void;
}): ReactNode {
  const value = draft[field.id];
  if (field.kind === "bool")
    return <Toggle label={field.label} checked={value === true} onChange={(v) => set(field.id, v as never)} />;
  if (field.kind === "select") {
    const options = field.options ?? [];
    if (options.length <= CHIP_LIMIT)
      return (
        <ChipRow
          label={field.label}
          options={options.map((o) => ({ value: o, label: pretty(o) }))}
          value={String(value ?? "")}
          onChange={(v) => set(field.id, v as never)}
        />
      );
    return (
      <label className="dg-form-row">
        <span className="dg-form-label">{field.label}</span>
        <select className="dropdown dg-form-select" value={String(value ?? "")} onChange={(e) => set(field.id, e.currentTarget.value as never)}>
          <option value="">None</option>
          {options.map((o) => (
            <option key={o} value={o}>
              {pretty(o)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (field.kind === "dex")
    return (
      <>
        <ChipRow
          label={field.label}
          options={[
            { value: "full", label: "All of it" },
            { value: "cap", label: "Up to a cap" },
            { value: "none", label: "None" },
          ]}
          value={draft.dexMax === undefined ? "full" : draft.dexMax === null ? "none" : "cap"}
          onChange={(v) => set("dexMax", v === "full" ? undefined : v === "none" ? null : 2)}
        />
        {typeof draft.dexMax === "number" ? (
          <NumberRow label="Dex cap" prefix="+" value={draft.dexMax} whole onChange={(n) => set("dexMax", n)} />
        ) : null}
      </>
    );
  if (field.kind === "number")
    return <NumberRow label={field.label} value={Number(value ?? 0)} whole onChange={(n) => set(field.id, n as never)} />;
  return (
    <label className="dg-form-row">
      <span className="dg-form-label">{field.label}</span>
      <input
        className="dg-form-text"
        type="text"
        placeholder={FIELD_HINTS[field.id] ?? ""}
        value={String(value ?? "")}
        onChange={(e) => set(field.id, e.currentTarget.value as never)}
      />
    </label>
  );
}

/** What a text field takes, shown while it is empty. */
const FIELD_HINTS: Partial<Record<keyof ItemDraft, string>> = {
  damage: "1d8",
  properties: "finesse, light",
  range: "80/320",
};

/** Hand-written modifiers, for items that fit no form: a stat picked by its readable name. */
function ModifierList({
  paths,
  modifiers,
  onChange,
}: {
  paths: { key: string; label?: string }[];
  modifiers: Modifier[];
  onChange: (next: Modifier[]) => void;
}): ReactNode {
  const patch = (i: number, change: Partial<Modifier>): void =>
    onChange(modifiers.map((m, j) => (j === i ? { ...m, ...change } : m)));
  return (
    <div className="dg-form-row is-stacked dg-ci-mods">
      <span className="dg-form-label">
        Changes
        <span className="dg-form-hint">Stats it changes that the form above doesn't cover</span>
      </span>
      {modifiers.map((m, i) => (
        <div key={i} className="dg-ci-mod">
          <select className="dropdown dg-ci-mod-target" value={m.target} onChange={(e) => patch(i, { target: e.currentTarget.value })}>
            {!paths.some((p) => p.key.replace("*", "walk") === m.target) ? <option value={m.target}>{m.target}</option> : null}
            {paths.map((p) => (
              <option key={p.key} value={p.key.replace("*", "walk")}>
                {p.label ?? p.key}
              </option>
            ))}
          </select>
          <select className="dropdown dg-ci-mod-op" value={m.op} onChange={(e) => patch(i, { op: e.currentTarget.value as Modifier["op"] })}>
            <option value="add">Add</option>
            <option value="base">Base (highest wins)</option>
            <option value="min">At least</option>
          </select>
          <input
            className="dg-ci-mod-value"
            type="text"
            value={String(m.value ?? "")}
            onChange={(e) =>
              patch(i, {
                value:
                  e.currentTarget.value.trim() === "" || Number.isNaN(Number(e.currentTarget.value))
                    ? e.currentTarget.value
                    : Number(e.currentTarget.value),
              })
            }
            placeholder="1"
            aria-label="Value"
          />
          <button className="dg-ci-mod-remove" onClick={() => onChange(modifiers.filter((_, j) => j !== i))}>
            <Icon name="x" />
            <span className="dg-sr-only"> Remove this change</span>
          </button>
        </div>
      ))}
      <button className="dg-text-button" onClick={() => onChange([...modifiers, { target: "ac", op: "add", value: 1 }])}>
        <Icon name="plus" />
        Add a change
      </button>
    </div>
  );
}
