/**
 * Each recipe's fields, in the order the spec's recipe table lists them. A form is the recipe's
 * own form value (core/editor/recipes): these only show it and hand back a changed copy, so a
 * field a form doesn't show is never lost.
 */

import type { ReactNode } from "react";
import { DAMAGE_TYPES } from "../../../../core/custom-item";
import type { AnyRecipe, RecipeKey } from "../../../../core/editor/recipes";
import type { CustomForm, CustomModifierForm } from "../../../../core/editor/recipes/advanced";
import type { MovementForm, ResistanceForm } from "../../../../core/editor/recipes/defences";
import type { AdvantageForm, BonusForm } from "../../../../core/editor/recipes/numbers";
import type { ExpertiseForm, LanguageForm, ProficiencyForm } from "../../../../core/editor/recipes/proficiencies";
import type { ChoiceForm, ClassTableForm, GrantForm } from "../../../../core/editor/recipes/structure";
import type { ActionForm, EffectForm, InnateSpellForm, ResourceForm } from "../../../../core/editor/recipes/use";
import { ABILITY_NAMES, capitalise, targetWords } from "../../../../core/editor/recipes/words";
import { ABILITIES, ACTIVATIONS, MODIFIER_OPS, RECHARGE_TRIGGERS, type ActionDef, type Cost, type Expr, type RechargeRule, type ResourceDef, type When } from "../../../../core/types";
import { Icon } from "../../components";
import { Chips, ElementSearch, ExprInput, Field, Segmented, Select, Stepper, TextInput, Toggle, exprFrom, type Option } from "./fields";
import type { MechanicsHost } from "./host";

export interface FieldsProps<F> {
  form: F;
  set(form: F): void;
  host: MechanicsHost;
}

const ABILITY_OPTIONS: Option[] = ABILITIES.map((a) => ({ value: a, label: ABILITY_NAMES[a] }));

// -- the extras every modifier has ------------------------------------------------------------

/** "Only when…" and notes, on a modifier's own fields. */
function ModifierExtras({ rest, set, when = true }: { rest: Record<string, unknown>; set(rest: Record<string, unknown>): void; when?: boolean }): ReactNode {
  const w = rest.when as When | undefined;
  return (
    <>
      {when ? (
        <Field label="Only when…" hint="Leave empty if it always applies">
          <TextInput
            value={w?.text ?? ""}
            placeholder="against poison"
            onChange={(text) => {
              const { when: _old, ...others } = rest; // eslint-disable-line @typescript-eslint/no-unused-vars
              set(text ? { ...others, when: { ...(w ?? {}), text } } : others);
            }}
          />
        </Field>
      ) : null}
      <Field label="Notes">
        <TextInput
          value={typeof rest.notes === "string" ? rest.notes : ""}
          multiline
          onChange={(notes) => {
            const { notes: _old, ...others } = rest; // eslint-disable-line @typescript-eslint/no-unused-vars
            set(notes ? { ...others, notes } : others);
          }}
        />
      </Field>
    </>
  );
}

/** The extras of a form that keeps one rest per value: shown only while it holds one value. */
function PerValueExtras<F extends { values: string[]; restBy: Record<string, Record<string, unknown>> }>({ form, set }: { form: F; set(form: F): void }): ReactNode {
  if (form.values.length !== 1) return null;
  const v = form.values[0]!;
  return <ModifierExtras rest={form.restBy[v] ?? {}} set={(rest) => set({ ...form, restBy: { ...form.restBy, [v]: rest } })} />;
}

// -- structure --------------------------------------------------------------------------------

function GrantFields({ form, set, host }: FieldsProps<GrantForm>): ReactNode {
  const spell = form.id && host.ctx.kindOf(form.id) === "spell";
  return (
    <>
      <Field label="Grants">
        <ElementSearch index={host.index} value={form.id ? [form.id] : []} onChange={(ids) => set({ ...form, id: ids[ids.length - 1] ?? "" })} placeholder="A spell, feat or feature" />
      </Field>
      {spell ? (
        <Field label="The character has it">
          <Segmented
            label="Spell mode"
            value={form.mode ?? "always-prepared"}
            options={[
              { value: "always-prepared", label: "Always prepared" },
              { value: "learned", label: "Learned" },
            ]}
            onChange={(mode) => set({ ...form, ...(mode === "always-prepared" ? { mode: undefined, counts: undefined } : { mode }) })}
          />
          {form.mode === "learned" ? <Toggle label="Counts against the class's limits" checked={form.counts !== false} onChange={(c) => set({ ...form, counts: c ? undefined : false })} /> : null}
        </Field>
      ) : null}
    </>
  );
}

function kindOptions(host: MechanicsHost): Option[] {
  return (host.index?.allKindDefs() ?? []).map((d) => ({ value: d.key, label: d.label })).sort((a, b) => a.label.localeCompare(b.label));
}

function ChoiceFields({ form, set, host }: FieldsProps<ChoiceForm>): ReactNode {
  const byList = form.from.ids !== undefined;
  const kind = typeof form.from.kind === "string" ? form.from.kind : "";
  return (
    <>
      <Field label="Name">
        <TextInput value={typeof form.rest.name === "string" ? form.rest.name : ""} placeholder="Fighting Style" onChange={(name) => set({ ...form, rest: { ...form.rest, name: name || undefined } })} />
      </Field>
      <Field label="How many">
        <Stepper value={form.count} onChange={(count) => set({ ...form, count })} />
      </Field>
      <Field label="From">
        <Segmented
          label="From"
          value={byList ? "list" : "kind"}
          options={[
            { value: "kind", label: "A kind" },
            { value: "list", label: "A list" },
          ]}
          onChange={(v) => set({ ...form, from: v === "list" ? { ids: [] } : { kind: kind || "feat" } })}
        />
      </Field>
      {byList ? (
        <Field label="Elements">
          <ElementSearch index={host.index} value={form.from.ids ?? []} onChange={(ids) => set({ ...form, from: { ...form.from, ids } })} />
        </Field>
      ) : (
        <>
          <Field label="Kind">
            {Array.isArray(form.from.kind) ? (
              <span className="dg-mech-static">{form.from.kind.join(", ")}</span>
            ) : (
              <Select value={kind} options={kindOptions(host)} onChange={(k) => set({ ...form, from: { ...form.from, kind: k } })} />
            )}
          </Field>
          <Field label="With tags" hint="Any one of them; leave empty for the whole kind">
            <Chips options={[]} value={form.from.tags ?? []} custom="Add a tag" onChange={(tags) => set({ ...form, from: { ...form.from, tags: tags.length ? tags : undefined } })} />
          </Field>
        </>
      )}
      <Toggle label="The same option can be picked twice" checked={!!form.repeatable} onChange={(r) => set({ ...form, repeatable: r || undefined })} />
    </>
  );
}

// -- proficiencies ----------------------------------------------------------------------------

function skillOptions(host: MechanicsHost): Option[] {
  return (host.index?.skillKeys() ?? []).map((k) => ({ value: k, label: host.ctx.skillName(k) ?? capitalise(k) }));
}

function idsOfKind(host: MechanicsHost, kind: string): Option[] {
  return (host.index?.byKind(kind) ?? []).map((e) => ({ value: e.id, label: e.name }));
}

const PROFICIENCY_TYPES: Option[] = [
  { value: "skill", label: "Skill" },
  { value: "save", label: "Saving throw" },
  { value: "armor", label: "Armour" },
  { value: "weapon", label: "Weapon" },
  { value: "tool", label: "Tool" },
];

function ProficiencyFields({ form, set, host }: FieldsProps<ProficiencyForm>): ReactNode {
  const values = (): Option[] => {
    switch (form.type) {
      case "skill":
        return skillOptions(host);
      case "save":
        return ABILITY_OPTIONS;
      case "armor":
        return ["light", "medium", "heavy", "shields"].map((v) => ({ value: v, label: capitalise(v) }));
      case "weapon":
        return ["simple", "martial"].map((v) => ({ value: v, label: capitalise(v) }));
      case "tool":
        return idsOfKind(host, "tool");
      default:
        return [];
    }
  };
  const choosing = form.how === "choose";
  return (
    <>
      <Field label="Type">
        <Select value={form.type} options={PROFICIENCY_TYPES} onChange={(type) => set({ ...form, type, values: [], restBy: {}, how: type === "skill" ? form.how : "set" })} />
      </Field>
      {form.type === "skill" ? (
        <Segmented
          label="Who picks"
          value={form.how}
          options={[
            { value: "set", label: "Set skills" },
            { value: "choose", label: "Player chooses" },
          ]}
          onChange={(how) => set({ ...form, how })}
        />
      ) : null}
      {choosing ? (
        <>
          <Field label="How many">
            <Stepper value={form.count} onChange={(count) => set({ ...form, count })} />
          </Field>
          <Field label="From" hint="Leave empty for any skill">
            <Chips options={idsOfKind(host, "skill")} value={form.ids ?? []} onChange={(ids) => set({ ...form, ids: ids.length ? ids : undefined })} />
          </Field>
        </>
      ) : (
        <>
          <Field label={form.type === "skill" ? "Skills" : form.type === "save" ? "Saving throws" : "Which"}>
            <Chips options={values()} value={form.values} custom={form.type === "weapon" || form.type === "armor" ? "Add another" : undefined} onChange={(v) => set({ ...form, values: v })} />
          </Field>
          {form.type === "skill" || form.type === "save" ? (
            <Segmented
              label="Proficiency"
              value={form.level}
              options={[
                { value: "proficient", label: "Full" },
                { value: "half", label: "Half" },
              ]}
              onChange={(level) => set({ ...form, level })}
            />
          ) : null}
          {form.type === "skill" || form.type === "save" ? <PerValueExtras form={form} set={set} /> : <ModifierExtras rest={form.rest} set={(rest) => set({ ...form, rest })} />}
        </>
      )}
    </>
  );
}

function ExpertiseFields({ form, set, host }: FieldsProps<ExpertiseForm>): ReactNode {
  return (
    <>
      <Segmented
        label="Who picks"
        value={form.how}
        options={[
          { value: "set", label: "Set" },
          { value: "choose", label: "Player chooses" },
        ]}
        onChange={(how) => set({ ...form, how })}
      />
      {form.how === "choose" ? (
        <>
          <Field label="How many">
            <Stepper value={form.count} onChange={(count) => set({ ...form, count })} />
          </Field>
          <Field label="With tags" hint="expertise-skill, expertise-tool; leave empty for any">
            <Chips options={[]} value={form.tags ?? []} custom="Add a tag" onChange={(tags) => set({ ...form, tags: tags.length ? tags : undefined })} />
          </Field>
        </>
      ) : (
        <>
          <Segmented
            label="In"
            value={form.type}
            options={[
              { value: "skill", label: "Skills" },
              { value: "tool", label: "Tools" },
            ]}
            onChange={(type) => set({ ...form, type, values: [], restBy: {} })}
          />
          <Field label={form.type === "skill" ? "Skills" : "Tools"}>
            <Chips options={form.type === "skill" ? skillOptions(host) : idsOfKind(host, "tool")} value={form.values} onChange={(values) => set({ ...form, values })} />
          </Field>
          {form.type === "skill" ? <PerValueExtras form={form} set={set} /> : <ModifierExtras rest={form.rest} set={(rest) => set({ ...form, rest })} />}
        </>
      )}
    </>
  );
}

/** The languages the content names: each language element's own include, else its name. */
function languageNames(host: MechanicsHost): Option[] {
  const out = new Set<string>();
  for (const e of host.index?.byKind("language") ?? []) {
    const own = e.modifiers?.find((m) => m.target === "languages" && m.op === "include");
    for (const v of Array.isArray(own?.value) ? own.value : [e.name]) if (typeof v === "string") out.add(v);
  }
  return [...out].map((v) => ({ value: v, label: v }));
}

function LanguageFields({ form, set, host }: FieldsProps<LanguageForm>): ReactNode {
  return (
    <>
      <Segmented
        label="Who picks"
        value={form.how}
        options={[
          { value: "set", label: "Set languages" },
          { value: "choose", label: "Player chooses" },
        ]}
        onChange={(how) => set({ ...form, how })}
      />
      {form.how === "choose" ? (
        <>
          <Field label="How many">
            <Stepper value={form.count} onChange={(count) => set({ ...form, count })} />
          </Field>
          <Field label="From">
            <Select
              value={form.ids ? "list" : "any"}
              options={[
                { value: "any", label: "Any language" },
                { value: "list", label: "A list of languages" },
              ]}
              onChange={(v) => set({ ...form, ids: v === "list" ? (form.ids ?? []) : undefined })}
            />
          </Field>
          {form.ids ? (
            <Field label="Languages">
              <Chips options={idsOfKind(host, "language")} value={form.ids} onChange={(ids) => set({ ...form, ids })} />
            </Field>
          ) : null}
        </>
      ) : (
        <>
          <Field label="Languages">
            <Chips options={languageNames(host)} value={form.values} custom="Another language" onChange={(values) => set({ ...form, values })} />
          </Field>
          <ModifierExtras rest={form.rest} set={(rest) => set({ ...form, rest })} />
        </>
      )}
    </>
  );
}

// -- defences, movement, senses ---------------------------------------------------------------

function conditionOptions(host: MechanicsHost): Option[] {
  const names = (host.index?.byKind("condition") ?? []).map((e) => e.name.toLowerCase());
  return [...new Set(names.length ? names : ["blinded", "charmed", "deafened", "frightened", "grappled", "paralyzed", "poisoned", "prone", "restrained", "stunned", "disease"])].map((v) => ({ value: v, label: capitalise(v) }));
}

function ResistanceFields({ form, set, host }: FieldsProps<ResistanceForm>): ReactNode {
  return (
    <>
      <Segmented
        label="Defence"
        value={form.what === "condition" ? "immunity" : form.defence}
        options={[
          { value: "resistance", label: "Resistance" },
          { value: "immunity", label: "Immunity" },
          { value: "vulnerability", label: "Vulnerability" },
        ]}
        onChange={(defence) => set({ ...form, defence, what: defence === "immunity" ? form.what : "damage", values: defence === "immunity" || form.what === "damage" ? form.values : [] })}
      />
      {form.defence === "immunity" || form.what === "condition" ? (
        <Segmented
          label="To"
          value={form.what}
          options={[
            { value: "damage", label: "Damage types" },
            { value: "condition", label: "Conditions" },
          ]}
          onChange={(what) => set({ ...form, what, defence: "immunity", values: [] })}
        />
      ) : null}
      <Field label={form.what === "condition" ? "Conditions" : "Damage types"}>
        <Chips options={form.what === "condition" ? conditionOptions(host) : DAMAGE_TYPES.map((d) => ({ value: d, label: capitalise(d) }))} value={form.values} custom="Another" onChange={(values) => set({ ...form, values })} />
      </Field>
      <ModifierExtras rest={form.rest} set={(rest) => set({ ...form, rest })} />
    </>
  );
}

const SPEEDS = ["walk", "fly", "swim", "climb", "burrow"];
const SENSES = ["darkvision", "blindsight", "tremorsense", "truesight"];

function MovementFields({ form, set, names, nameLabel }: FieldsProps<MovementForm> & { names: string[]; nameLabel: string }): ReactNode {
  const ops: Option[] = [
    { value: "base", label: "Becomes" },
    { value: "add", label: "Increases by" },
    ...(form.op !== "base" && form.op !== "add" ? [{ value: form.op, label: form.op }] : []),
  ];
  return (
    <>
      <Field label={nameLabel}>
        <Select value={form.name} options={[...new Set([...names, form.name])].map((n) => ({ value: n, label: capitalise(n) }))} onChange={(name) => set({ ...form, name })} />
      </Field>
      <Segmented label="How" value={form.op} options={ops} onChange={(op) => set({ ...form, op })} />
      <Field label="Feet">
        <ExprInput value={form.value} onChange={(value) => set({ ...form, value })} placeholder="30" />
      </Field>
      <ModifierExtras rest={form.rest} set={(rest) => set({ ...form, rest })} />
    </>
  );
}

// -- numbers ----------------------------------------------------------------------------------

/** The stat paths a bonus or advantage can target, in plain words. */
function targetOptions(host: MechanicsHost, current: string): Option[] {
  const paths = [
    "ac",
    "initiative",
    "hp.max",
    "proficiencyBonus",
    "saves.all",
    ...ABILITIES.map((a) => `saves.${a}`),
    "checks.all",
    ...ABILITIES.map((a) => `checks.${a}`),
    "skills.all",
    ...(host.index?.skillKeys() ?? []).map((k) => `skills.${k}`),
    "abilities.all.score",
    ...ABILITIES.map((a) => `abilities.${a}.score`),
    "attacks.all",
    "attacks.melee",
    "attacks.ranged",
    "attacks.weapon",
    "damage.all",
    "damage.melee",
    "damage.ranged",
    "damage.weapon",
    "spellcasting.all.dc",
    "spellcasting.all.attack",
  ];
  const all = current && !paths.includes(current) ? [current, ...paths] : paths;
  return all.map((p) => ({ value: p, label: capitalise(targetWords(p, host.ctx)) }));
}

function BonusFields({ form, set, host }: FieldsProps<BonusForm>): ReactNode {
  return (
    <>
      <Field label="To">
        <Select value={form.target} options={targetOptions(host, form.target)} onChange={(target) => set({ ...form, target })} />
      </Field>
      <Field label="Bonus" hint="A number, an expression (@abilities.cha.mod) or dice on damage (1d6)">
        <ExprInput value={form.value} onChange={(value) => set({ ...form, value: value ?? 0 })} placeholder="1" />
      </Field>
      <Field label="Doesn't stack with" hint="Bonuses sharing this key don't add up; the largest applies">
        <TextInput value={form.stackKey ?? ""} onChange={(stackKey) => set({ ...form, stackKey: stackKey || undefined })} />
      </Field>
      <ModifierExtras rest={form.rest} set={(rest) => set({ ...form, rest })} />
    </>
  );
}

function AdvantageFields({ form, set, host }: FieldsProps<AdvantageForm>): ReactNode {
  return (
    <>
      <Segmented
        label="Which"
        value={form.which}
        options={[
          { value: "advantage", label: "Advantage" },
          { value: "disadvantage", label: "Disadvantage" },
        ]}
        onChange={(which) => set({ ...form, which })}
      />
      <Field label="On">
        <Select value={form.target} options={targetOptions(host, form.target)} onChange={(target) => set({ ...form, target })} />
      </Field>
      <ModifierExtras rest={form.rest} set={(rest) => set({ ...form, rest })} />
    </>
  );
}

// -- things you use ---------------------------------------------------------------------------

function RechargeList({ rules, set }: { rules: readonly RechargeRule[]; set(rules: RechargeRule[]): void }): ReactNode {
  return (
    <div className="dg-mech-list">
      {rules.map((rule, i) => (
        <div key={i} className="dg-mech-list-row">
          <Select value={rule.on} options={RECHARGE_TRIGGERS.map((t) => ({ value: t, label: capitalise(t.replace(/-/g, " ")) }))} onChange={(on) => set(rules.map((r, j) => (j === i ? { ...r, on } : r)))} />
          <ExprInput value={rule.amount === "all" ? undefined : rule.amount} placeholder="all" onChange={(amount) => set(rules.map((r, j) => (j === i ? { ...r, amount: amount ?? "all" } : r)))} />
          <button type="button" className="dg-mech-icon-button" onClick={() => set(rules.filter((_, j) => j !== i))}>
            <Icon name="x" />
            <span className="dg-sr-only">Remove</span>
          </button>
        </div>
      ))}
      <button type="button" className="dg-mech-link-button" onClick={() => set([...rules, { on: "long-rest", amount: "all" }])}>
        <Icon name="plus" /> Add a recharge
      </button>
    </div>
  );
}

/** A resource's own fields: the Resource form, and a folded resource inside its action's. */
export function ResourceBody({ resource, set }: { resource: ResourceDef; set(r: ResourceDef): void }): ReactNode {
  return (
    <>
      <Field label="Name">
        <TextInput value={resource.name} placeholder="Channel Divinity" onChange={(name) => set({ ...resource, name })} />
      </Field>
      <Field label="Uses" hint="A number, or an expression: @classes.paladin.level">
        <ExprInput value={resource.max} onChange={(max) => set({ ...resource, max: max ?? 1 })} placeholder="1" />
      </Field>
      <Field label="Regains">
        <RechargeList rules={resource.recharge ?? []} set={(recharge) => set({ ...resource, recharge })} />
      </Field>
      <Field label="Counted in" hint="Leave empty for uses; hit points for Lay on Hands">
        <TextInput value={resource.unit ?? ""} onChange={(unit) => set({ ...resource, unit: unit || undefined })} />
      </Field>
      <Field label="Die">
        <TextInput value={resource.die ?? ""} placeholder="d6" onChange={(die) => set({ ...resource, die: die || undefined })} />
      </Field>
    </>
  );
}

function ResourceFields({ form, set }: FieldsProps<ResourceForm>): ReactNode {
  return <ResourceBody resource={form.resource} set={(resource) => set({ resource })} />;
}

/** Every resource an action could spend: this element's, the page's, and namespaced ones in the content. */
function costOptions(host: MechanicsHost): Option[] {
  const out = new Map<string, string>();
  const scan = (owner: { resources?: ResourceDef[]; levels?: Record<string, { resources?: ResourceDef[] }> } | undefined) => {
    for (const r of owner?.resources ?? []) out.set(r.id, r.name);
    for (const entry of Object.values(owner?.levels ?? {})) for (const r of entry?.resources ?? []) out.set(r.id, r.name);
  };
  scan(host.ctx.element);
  for (const e of host.index?.all() ?? []) for (const r of e.resources ?? []) if (r.id.includes(":") && !out.has(r.id)) out.set(r.id, r.name);
  return [...out].map(([value, label]) => ({ value, label: `${label} (${value})` }));
}

function setOptional<T extends object, K extends keyof T>(obj: T, key: K, value: T[K] | undefined | ""): T {
  const next = { ...obj };
  if (value === undefined || value === "") delete next[key];
  else next[key] = value as T[K];
  return next;
}

function ActionFields({ form, set, host }: FieldsProps<ActionForm>): ReactNode {
  const a = form.action;
  const up = (next: ActionDef) => set({ action: next });
  const costKey = Object.keys(a.cost ?? {})[0] ?? "";
  const costAmount = costKey ? a.cost![costKey] : undefined;
  const effects = (host.ctx.element.effects ?? []).map((e) => ({ value: e.id, label: e.name }));
  const tiers = Object.entries(a.scaling?.level ?? {}).sort((x, y) => Number(x[0]) - Number(y[0]));
  const setTiers = (list: [string, { damage?: string; heal?: string }][]) => {
    const level = Object.fromEntries(list);
    const scaling = { ...(a.scaling ?? {}) };
    if (list.length) scaling.level = level;
    else delete scaling.level;
    up(setOptional(a, "scaling", Object.keys(scaling).length ? scaling : undefined));
  };
  return (
    <>
      <Field label="Name">
        <TextInput value={a.name ?? ""} placeholder="Turn the Unholy" onChange={(name) => up(setOptional(a, "name", name))} />
      </Field>
      <Field label="Takes">
        <Select value={a.activation} options={ACTIVATIONS.map((x) => ({ value: x, label: capitalise(x.replace(/-/g, " ")) }))} onChange={(activation) => up({ ...a, activation })} />
      </Field>
      <Field label="Costs">
        <div className="dg-mech-list-row">
          <Select value={costKey} placeholder="Nothing" options={costOptions(host)} onChange={(key) => up(setOptional(a, "cost", key ? ({ [key]: typeof costAmount === "number" ? costAmount : 1 } as Cost) : undefined))} />
          {costKey && typeof costAmount === "number" ? <ExprInput value={costAmount} onChange={(n) => up({ ...a, cost: { ...a.cost, [costKey]: typeof n === "number" ? n : 1 } })} /> : null}
        </div>
      </Field>
      <Field label="Range">
        <TextInput value={a.range ?? ""} placeholder="30 feet" onChange={(range) => up(setOptional(a, "range", range))} />
      </Field>
      <Field label="Target">
        <TextInput value={a.target ?? ""} placeholder="One creature you can see" onChange={(target) => up(setOptional(a, "target", target))} />
      </Field>
      <Field label="Damage">
        <div className="dg-mech-list-row">
          <TextInput value={a.damage ?? ""} placeholder="2d8" onChange={(damage) => up(setOptional(a, "damage", damage))} />
          <Select value={a.damageType ?? ""} placeholder="Type" options={DAMAGE_TYPES.map((d) => ({ value: d, label: capitalise(d) }))} onChange={(t) => up(setOptional(a, "damageType", t))} />
        </div>
      </Field>
      <Field label="Heals">
        <TextInput value={a.heal ?? ""} placeholder="1d8 + @abilities.wis.mod" onChange={(heal) => up(setOptional(a, "heal", heal))} />
      </Field>
      <Field label="Saving throw">
        <div className="dg-mech-list-row">
          <Select value={a.save?.ability ?? ""} placeholder="None" options={ABILITY_OPTIONS} onChange={(ability) => up(setOptional(a, "save", ability ? { ...(a.save ?? {}), ability: ability as never } : undefined))} />
          {a.save ? <ExprInput value={a.save.dc} placeholder="DC: the class's" onChange={(dc) => up({ ...a, save: setOptional(a.save!, "dc", dc as Expr | undefined) })} /> : null}
        </div>
      </Field>
      <Field label="Turns on">
        <Select value={a.applies ?? ""} placeholder="No effect" options={effects} onChange={(applies) => up(setOptional(a, "applies", applies))} />
      </Field>
      <Field label="Duration">
        <TextInput value={a.duration ?? ""} placeholder="1 minute" onChange={(duration) => up(setOptional(a, "duration", duration))} />
      </Field>
      <Field label="Text">
        <TextInput value={a.text ?? ""} multiline onChange={(text) => up(setOptional(a, "text", text))} />
      </Field>
      <Field label="At higher levels" hint="Damage or healing that grows with character level">
        <div className="dg-mech-list">
          {tiers.map(([level, fields], i) => (
            <div key={i} className="dg-mech-list-row">
              <span className="dg-mech-static">Level</span>
              <ExprInput value={Number(level)} onChange={(n) => setTiers(tiers.map((t, j) => (j === i ? [String(typeof n === "number" ? n : level), t[1]] : t)))} />
              <TextInput value={fields.damage ?? fields.heal ?? ""} placeholder="3d8" onChange={(v) => setTiers(tiers.map((t, j) => (j === i ? [t[0], a.heal && !a.damage ? { heal: v } : { damage: v }] : t)))} />
              <button type="button" className="dg-mech-icon-button" onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>
                <Icon name="x" />
                <span className="dg-sr-only">Remove</span>
              </button>
            </div>
          ))}
          <button type="button" className="dg-mech-link-button" onClick={() => setTiers([...tiers, [String(tiers.length ? Number(tiers[tiers.length - 1]![0]) + 6 : 5), {}]])}>
            <Icon name="plus" /> Add a tier
          </button>
        </div>
      </Field>
    </>
  );
}

function EffectFields({ form, set }: FieldsProps<EffectForm>): ReactNode {
  const e = form.effect;
  return (
    <>
      <Field label="Name">
        <TextInput value={e.name} placeholder="Sacred Weapon" onChange={(name) => set({ effect: { ...e, name } })} />
      </Field>
      <Field label="Duration">
        <TextInput value={e.duration ?? ""} placeholder="1 minute" onChange={(duration) => set({ effect: setOptional(e, "duration", duration) })} />
      </Field>
      <Toggle label="Concentration" checked={!!e.concentration} onChange={(c) => set({ effect: setOptional(e, "concentration", c || undefined) })} />
    </>
  );
}

function InnateSpellFields({ form, set, host }: FieldsProps<InnateSpellForm>): ReactNode {
  const i = form.innate;
  const up = (innate: typeof i) => set({ innate });
  const how = i.cost ? "cost" : i.uses !== undefined ? "uses" : "will";
  const costKey = Object.keys(i.cost ?? {})[0] ?? "";
  return (
    <>
      <Field label="Spell">
        {typeof i.spell === "string" ? (
          <ElementSearch index={host.index} kinds={["spell"]} value={i.spell ? [i.spell] : []} onChange={(ids) => up({ ...i, spell: ids[ids.length - 1] ?? "" })} />
        ) : (
          <span className="dg-mech-static">The answer to {i.spell.choice}</span>
        )}
      </Field>
      <Field label="Casting ability" hint="Leave empty for the class's">
        {typeof i.ability === "object" ? (
          <span className="dg-mech-static">The answer to {i.ability.choice}</span>
        ) : (
          <Select value={i.ability ?? ""} placeholder="The class's" options={ABILITY_OPTIONS} onChange={(ability) => up(setOptional(i, "ability", ability as never))} />
        )}
      </Field>
      <Segmented
        label="Cast"
        value={how}
        options={[
          { value: "will", label: "At will" },
          { value: "uses", label: "With uses" },
          { value: "cost", label: "For a cost" },
        ]}
        onChange={(v) => {
          const { uses: _u, recharge: _r, cost: _c, ...base } = i; // eslint-disable-line @typescript-eslint/no-unused-vars
          up(v === "uses" ? { ...base, uses: 1, recharge: [{ on: "long-rest", amount: "all" }] } : v === "cost" ? { ...base, cost: {} } : base);
        }}
      />
      {how === "uses" ? (
        <>
          <Field label="Uses">
            <ExprInput value={i.uses} onChange={(uses) => up({ ...i, uses: uses ?? 1 })} />
          </Field>
          <Field label="Regains">
            <RechargeList rules={i.recharge ?? []} set={(recharge) => up({ ...i, recharge })} />
          </Field>
        </>
      ) : null}
      {how === "cost" ? (
        <Field label="Costs">
          <div className="dg-mech-list-row">
            <Select value={costKey} placeholder="A resource" options={costOptions(host)} onChange={(key) => up({ ...i, cost: { [key]: 1 } })} />
            {costKey ? <ExprInput value={i.cost![costKey] as number} onChange={(n) => up({ ...i, cost: { [costKey]: typeof n === "number" ? n : 1 } })} /> : null}
          </div>
        </Field>
      ) : null}
      <Field label="Cast at level" hint="Leave empty for the spell's own">
        <ExprInput value={i.castAt} onChange={(n) => up(setOptional(i, "castAt", typeof n === "number" ? n : undefined))} />
      </Field>
    </>
  );
}

// -- advanced ---------------------------------------------------------------------------------

function CustomModifierFields({ form, set, host }: FieldsProps<CustomModifierForm>): ReactNode {
  const paths = (host.index?.allStatPaths() ?? []).map((p) => (p as { key?: string }).key).filter((k): k is string => !!k);
  const text = form.value === undefined ? "" : typeof form.value === "object" ? JSON.stringify(form.value) : String(form.value);
  return (
    <>
      <Field label="Target" hint="A stat path, such as abilities.con.score">
        <TextInput value={form.target} list="dg-mech-stat-paths" onChange={(target) => set({ ...form, target })} />
        <datalist id="dg-mech-stat-paths">
          {paths.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </Field>
      <Field label="Operation">
        <Select value={form.op} options={MODIFIER_OPS.map((o) => ({ value: o, label: o }))} onChange={(op) => set({ ...form, op })} />
      </Field>
      <Field label="Value" hint="A number, an expression, or JSON for a list">
        <TextInput
          value={text}
          onChange={(t) => {
            let value: CustomModifierForm["value"] = exprFrom(t);
            if (t.trim().startsWith("[")) {
              try {
                value = JSON.parse(t) as string[];
              } catch {
                value = t;
              }
            }
            set({ ...form, ...(value === undefined ? { value: undefined } : { value }) });
          }}
        />
      </Field>
      <Field label="Doesn't stack with">
        <TextInput value={typeof form.rest.stackKey === "string" ? form.rest.stackKey : ""} onChange={(k) => set({ ...form, rest: setOptional(form.rest, "stackKey", k) })} />
      </Field>
      <ModifierExtras rest={form.rest} set={(rest) => set({ ...form, rest })} />
    </>
  );
}

/** View JSON: the one part, as JSON; it applies once it parses. */
function CustomFields({ form, set }: FieldsProps<CustomForm & { text?: string; error?: string }>): ReactNode {
  const text = form.text ?? JSON.stringify(form.part, null, 2);
  return (
    <Field label={`In ${form.array}`} {...(form.error ? { error: form.error } : {})}>
      <textarea
        className="dg-mech-input dg-mech-json"
        spellCheck={false}
        value={text}
        onChange={(e) => {
          try {
            set({ array: form.array, part: JSON.parse(e.target.value), text: e.target.value });
          } catch (err) {
            set({ ...form, text: e.target.value, error: err instanceof Error ? err.message : String(err) });
          }
        }}
      />
    </Field>
  );
}

// -- class table ------------------------------------------------------------------------------

function ClassTableFields({ form, set }: FieldsProps<ClassTableForm>): ReactNode {
  return (
    <Field label="Column" hint="More columns, and the values, are typed into the table under the title">
      <TextInput value={form.name} placeholder="Rages" onChange={(name) => set({ ...form, name })} />
    </Field>
  );
}

// -- the registry -----------------------------------------------------------------------------

type Fields = (props: FieldsProps<any>) => ReactNode; // eslint-disable-line @typescript-eslint/no-explicit-any

const FIELDS: Partial<Record<RecipeKey, Fields>> = {
  grant: GrantFields,
  choice: ChoiceFields,
  classTable: ClassTableFields,
  proficiency: ProficiencyFields,
  language: LanguageFields,
  expertise: ExpertiseFields,
  resistance: ResistanceFields,
  speed: (p) => <MovementFields {...p} names={SPEEDS} nameLabel="Mode" />,
  sense: (p) => <MovementFields {...p} names={SENSES} nameLabel="Sense" />,
  bonus: BonusFields,
  advantage: AdvantageFields,
  resource: ResourceFields,
  action: ActionFields,
  effect: EffectFields,
  innateSpell: InnateSpellFields,
  customModifier: CustomModifierFields,
  custom: CustomFields,
};

export function RecipeFields({ recipe, ...props }: FieldsProps<unknown> & { recipe: AnyRecipe }): ReactNode {
  const F = FIELDS[recipe.key];
  return F ? <F {...props} /> : null;
}
