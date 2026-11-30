/**
 * The rest pane: two rows, Short rest and Long rest, each unfolding into what that rest
 * would do before it is taken. It belongs to neither layout. It opens as a sheet, so the
 * desktop draws it in its side panel and a phone as a bottom sheet, with the closing they
 * already have.
 *
 * The rules are `core/state/rest.ts`'s: the pips' selection, the heal roll, and the preview,
 * which is the rest's own event folded onto the current state. So the list under "You will
 * regain" is what Take rest does, never a second guess at it.
 *
 * Everything is read from the store, not from props: the sheet host sits above whatever
 * opened the pane, and a prop would be one update behind.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { HitDicePool } from "../../core/resolver/resolved";
import {
  commitRest,
  countDice,
  describeHealRoll,
  healExpression,
  initialRegain,
  longRestAllowance,
  previewRest,
  rollHeal,
  tapPip,
  tapRegainPip,
  type DiceSelection,
  type HealRoll,
  type RestKind,
  type RestPreview,
} from "../../core/state/rest";
import type { CharacterStore } from "../character-store";
import { SPIN_MS, SPIN_STAGGER_MS, useSpin, wrapper } from "./builder/ability-pool";
import { prefersReducedMotion } from "./builder/glide";
import { Icon } from "./components";
import { useSheet } from "./narrow/sheet";
import { useToast } from "./narrow/toast";
import { Reel } from "./reel";

/** After the last reel stops, the total holds this long before it becomes the field's value. */
const TOTAL_HOLD_MS = 900;
/** The reel's own settling transition, which runs on past the last step. */
const REEL_SETTLE_MS = 240;

const REST_NAMES: Record<RestKind, string> = { short: "Short rest", long: "Long rest" };

/**
 * Opens the rest pane. What happens once a rest is taken — the pane closes and a toast
 * says what came back — is decided here and nowhere else.
 */
export function useRestPane(store: CharacterStore): () => void {
  const sheet = useSheet();
  const toast = useToast();
  return () =>
    sheet.open({
      title: "Rest",
      // A form, named by the panel's trail alone; and a fixed height on a phone, so the
      // sheet stays put while the rows fold.
      tall: true,
      body: () => (
        <RestPane
          store={store}
          onTaken={(rest, preview) => {
            sheet.close();
            toast.show(restToast(rest, preview));
          }}
        />
      ),
    });
}

function restToast(rest: RestKind, preview: RestPreview): Parameters<ReturnType<typeof useToast>["show"]>[0] {
  const changed = preview.lines.filter((line) => !line.muted).map((line) => line.label);
  return {
    label: `${REST_NAMES[rest]} taken`,
    detail: changed.length ? changed.join(", ") : "Nothing to regain",
    total: preview.hp.after !== preview.hp.before ? `${preview.hp.after} HP` : undefined,
  };
}

/** The heal field's value: typed, or rolled with the roll it came from. */
interface Heal {
  amount: number;
  roll?: HealRoll;
}

export function RestPane({
  store,
  onTaken,
}: {
  store: CharacterStore;
  onTaken: (rest: RestKind, preview: RestPreview) => void;
}): ReactNode {
  const character = store.resolved;
  const [open, setOpen] = useState<RestKind | null>("short");
  // Each row's state is set afresh when it opens, so a choice never outlives its row being shut.
  const [spend, setSpend] = useState<DiceSelection>({});
  const [heal, setHeal] = useState<Heal | undefined>();
  const [regain, setRegain] = useState<DiceSelection>(() => (character ? initialRegain(character) : {}));

  if (!character) return null;
  const pools = character.hp.hitDice;
  const order = pools.map((p) => p.die);
  // What the pips say is read against the pools as they are now, in case they moved underneath.
  const spendNow = clampTo(spend, pools, (p) => p.remaining);
  const regainNow = clampTo(regain, pools, (p) => p.spent);

  const toggle = (rest: RestKind): void => {
    if (open === rest) return setOpen(null);
    setOpen(rest);
    if (rest === "short") {
      setSpend({});
      setHeal(undefined);
    } else setRegain(initialRegain(character));
  };

  const chooseSpend = (next: DiceSelection): void => {
    setSpend(next);
    // A roll was of the dice that were chosen; a typed number is the player's own and stays.
    if (heal?.roll) setHeal(undefined);
  };

  const preview = (rest: RestKind): RestPreview =>
    previewRest(store.data.state, store.foldRules(), character, {
      rest,
      hitDice: rest === "short" ? spendNow : regainNow,
      heal: rest === "short" ? heal?.amount : undefined,
    });

  const take = (rest: RestKind): void => {
    const plan = preview(rest);
    // The log keeps the roll's breakdown, or says the number was entered by hand.
    const healed =
      rest === "short" && heal && countDice(spendNow) > 0
        ? { amount: heal.amount, ...(heal.roll ? { roll: describeHealRoll(heal.roll) } : {}) }
        : undefined;
    store.rest(commitRest(plan, healed));
    onTaken(rest, plan);
  };

  const allowance = longRestAllowance(character);
  const regained = countDice(regainNow);

  return (
    <div className="dg-rest">
      <HitDiceHeader pools={pools} />

      <RestRow kind="short" icon="dg-rest-short" hint="Spend hit dice" open={open === "short"} onToggle={() => toggle("short")}>
        {pools.length ? (
          <div className="dg-rest-pips">
            {pools.map((pool) => (
              <PipRow
                key={pool.die}
                pool={pool}
                mode="spend"
                selected={spendNow[pool.die] ?? 0}
                onTap={(index) => chooseSpend({ ...spendNow, [pool.die]: tapPip(spendNow[pool.die] ?? 0, index) })}
              />
            ))}
          </div>
        ) : null}
        {pools.length ? (
          <HealField
            selection={spendNow}
            order={order}
            conMod={character.abilities.con.mod}
            value={heal}
            onChange={setHeal}
          />
        ) : null}
        <Diff preview={preview("short")} />
        <TakeRest onTake={() => take("short")} />
      </RestRow>

      <RestRow kind="long" icon="dg-rest-long" hint="Full HP" open={open === "long"} onToggle={() => toggle("long")}>
        {pools.length ? (
          <div className="dg-rest-pips">
            {pools.map((pool) => (
              <PipRow
                key={pool.die}
                pool={pool}
                mode="regain"
                selected={regainNow[pool.die] ?? 0}
                onTap={(index) => setRegain({ ...regainNow, [pool.die]: tapRegainPip(regainNow, pool.die, index, allowance) })}
              />
            ))}
            <p className="dg-rest-caption">
              {pools.some((p) => p.spent > 0)
                ? `Regain up to ${allowance} hit ${allowance === 1 ? "die" : "dice"} · ${regained} chosen`
                : "Every hit die is ready."}
            </p>
          </div>
        ) : null}
        <Diff preview={preview("long")} />
        <TakeRest onTake={() => take("long")} />
      </RestRow>
    </div>
  );
}

function clampTo(selection: DiceSelection, pools: HitDicePool[], cap: (pool: HitDicePool) => number): DiceSelection {
  const out: DiceSelection = {};
  for (const pool of pools) {
    const n = Math.min(selection[pool.die] ?? 0, cap(pool));
    if (n > 0) out[pool.die] = n;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

/** Every die size the character has, remaining over max, with the classes it comes from. */
function HitDiceHeader({ pools }: { pools: HitDicePool[] }): ReactNode {
  if (!pools.length) return <p className="dg-rest-caption">No hit dice until a class is taken.</p>;
  return (
    <div className="dg-rest-dice">
      {pools.map((pool) => (
        <div key={pool.die} className="dg-rest-die">
          <span className="dg-rest-die-count">
            <strong>{pool.remaining}</strong>
            <span className="dg-rest-die-max">/{pool.max}</span>
            <span className="dg-rest-die-size">{pool.die}</span>
          </span>
          <span className="dg-rest-die-classes">{pool.classes.join(" · ")}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

function RestRow({
  kind,
  icon,
  hint,
  open,
  onToggle,
  children,
}: {
  kind: RestKind;
  icon: string;
  hint: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}): ReactNode {
  return (
    <section className={open ? "dg-rest-row is-open" : "dg-rest-row"}>
      <button type="button" className="dg-rest-row-head" aria-expanded={open} onClick={onToggle}>
        <Icon name={icon} className="dg-rest-row-icon" />
        <span className="dg-rest-row-name">{REST_NAMES[kind]}</span>
        <span className="dg-rest-row-hint">{hint}</span>
        <Icon name="chevron-right" className="dg-rest-row-chevron" />
      </button>
      {/* Both bodies stay mounted so a row folds shut rather than vanishing. */}
      <div className="dg-rest-row-body" inert={!open}>
        <div className="dg-rest-row-inner">{children}</div>
      </div>
    </section>
  );
}

function TakeRest({ onTake }: { onTake: () => void }): ReactNode {
  return (
    <button type="button" className="dg-rest-take" onClick={onTake}>
      Take rest
    </button>
  );
}

// ---------------------------------------------------------------------------
// Pips
// ---------------------------------------------------------------------------

/**
 * One die size: the available pips, a divider, the spent ones. A short rest selects among
 * the available pips and a long rest among the spent ones, in both from the divider's side
 * of their run — tapping one takes it and those before it, tapping a taken one lets it and
 * those after it go.
 */
function PipRow({
  pool,
  mode,
  selected,
  onTap,
}: {
  pool: HitDicePool;
  mode: "spend" | "regain";
  selected: number;
  onTap: (index: number) => void;
}): ReactNode {
  const pips: ReactNode[] = [];
  for (let i = 0; i < pool.max; i++) {
    const available = i < pool.remaining;
    const selectable = mode === "spend" ? available : !available;
    const index = mode === "spend" ? i : i - pool.remaining;
    const isSelected = selectable && index < selected;
    const state = isSelected ? "is-selected" : available ? "is-available" : "is-spent";
    if (i === pool.remaining) pips.push(<span key="divider" className="dg-rest-divider" aria-hidden="true" />);
    pips.push(
      <button
        key={i}
        type="button"
        className={`dg-rest-pip ${state}`}
        disabled={!selectable}
        aria-pressed={selectable ? isSelected : undefined}
        onClick={() => onTap(index)}
      >
        <span className="dg-sr-only">
          {pool.die} {i + 1} of {pool.max}, {available ? "available" : "spent"}
        </span>
      </button>,
    );
  }
  if (pool.remaining >= pool.max) pips.push(<span key="divider" className="dg-rest-divider" aria-hidden="true" />);

  return (
    <div className="dg-rest-pip-row">
      <span className="dg-rest-pip-die">{pool.die}</span>
      <span className="dg-rest-pip-track">{pips}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Heal field
// ---------------------------------------------------------------------------

interface Rolling {
  /** New for every roll, so the reels know to spin again. */
  count: number;
  roll: HealRoll;
  /** Every reel has stopped and the total shows. */
  landed: boolean;
}

/**
 * What the chosen dice heal: typed, or rolled in the field. A roll spins one reel per die
 * size — the ability pools' reels — then shows the CON bonus and the total, and settles into
 * the field as an ordinary number that can be typed over.
 */
function HealField({
  selection,
  order,
  conMod,
  value,
  onChange,
}: {
  selection: DiceSelection;
  order: string[];
  conMod: number;
  value: Heal | undefined;
  onChange: (value: Heal | undefined) => void;
}): ReactNode {
  const dice = countDice(selection);
  const disabled = dice === 0;
  const [rolling, setRolling] = useState<Rolling | undefined>();
  const rolls = useRef(0);

  // The spin's length is the slowest reel's: each runs a stagger longer than the one before.
  useEffect(() => {
    if (!rolling || rolling.landed) return;
    const still = prefersReducedMotion();
    const spin = still ? 0 : SPIN_MS + SPIN_STAGGER_MS * (rolling.roll.parts.length - 1) + REEL_SETTLE_MS;
    const timer = window.setTimeout(() => setRolling((r) => (r?.count === rolling.count ? { ...r, landed: true } : r)), spin);
    return () => window.clearTimeout(timer);
  }, [rolling?.count, rolling?.landed]);
  useEffect(() => {
    if (!rolling?.landed) return;
    const timer = window.setTimeout(() => setRolling((r) => (r?.count === rolling.count ? undefined : r)), TOTAL_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [rolling?.count, rolling?.landed]);

  // Choosing other dice puts a roll away with the value it made.
  useEffect(() => {
    if (!value?.roll) setRolling(undefined);
  }, [value?.roll]);

  const roll = (): void => {
    const next = rollHeal(selection, order, conMod);
    rolls.current += 1;
    setRolling({ count: rolls.current, roll: next, landed: false });
    onChange({ amount: next.total, roll: next });
  };

  const showing = rolling && value?.roll === rolling.roll ? rolling : undefined;
  const placeholder = disabled ? "Choose dice to spend" : healExpression(selection, order, conMod);

  return (
    <div className={disabled ? "dg-rest-heal is-disabled" : "dg-rest-heal"}>
      <span className="dg-rest-heal-label">Heal</span>
      <span className="dg-rest-heal-pill">
        <span className={showing ? "dg-rest-heal-well is-rolling" : "dg-rest-heal-well"}>
          <input
            className="dg-rest-heal-input"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            disabled={disabled}
            aria-label={`HP healed: ${placeholder}`}
            placeholder={placeholder}
            value={value === undefined ? "" : String(value.amount)}
            onFocus={() => setRolling(undefined)}
            onChange={(e) => {
              const text = e.currentTarget.value.trim();
              // Only a whole number is a heal: anything else is refused and the old value kept.
              if (!/^\d*$/.test(text)) return;
              onChange(text === "" ? undefined : { amount: Number(text) });
            }}
          />
          {showing ? <RollStrip rolling={showing} /> : null}
        </span>
        <button type="button" className="dg-rest-heal-roll" disabled={disabled} onClick={roll}>
          <Icon name="dices" />
          <span className="dg-sr-only">Roll {placeholder}</span>
        </button>
      </span>
      {value?.roll && !showing ? <span className="dg-rest-heal-rolled">Rolled {describeHealRoll(value.roll)}</span> : null}
    </div>
  );
}

/** `{d8} + {2d6} + 3 = 23`, the reels spinning in the field until the total lands. */
function RollStrip({ rolling }: { rolling: Rolling }): ReactNode {
  const { roll } = rolling;
  return (
    <span className="dg-rest-strip" aria-hidden="true">
      {roll.parts.map((part, rank) => (
        <span key={part.die} className="dg-rest-strip-term">
          {rank > 0 ? <span className="dg-rest-strip-op">+</span> : null}
          <PartReel count={part.count} sides={part.sides} total={part.total ?? 0} spin={rolling.count} rank={rank} />
        </span>
      ))}
      {roll.bonus ? (
        <span className="dg-rest-strip-term">
          <span className="dg-rest-strip-op">{roll.bonus > 0 ? "+" : "−"}</span>
          <span className="dg-rest-strip-bonus">
            {Math.abs(roll.bonus)}
            <small>CON</small>
          </span>
        </span>
      ) : null}
      <span className="dg-rest-strip-op">=</span>
      <strong className={rolling.landed ? "dg-rest-strip-total is-landed" : "dg-rest-strip-total"}>
        {rolling.landed ? roll.total : "…"}
      </strong>
    </span>
  );
}

/** One die size's subtotal, on a reel printed with that size's range. */
function PartReel({
  count,
  sides,
  total,
  spin,
  rank,
}: {
  count: number;
  sides: number;
  total: number;
  spin: number;
  rank: number;
}): ReactNode {
  const range = { min: count, max: count * sides };
  // The strip mounts with the roll, and a reel only spins for a roll that arrives after it
  // has mounted: so it mounts at the foot of its range, and the roll arrives a frame later.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setArmed(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const position = useSpin(armed ? total : range.min, armed ? { count: spin, rank } : undefined, range);
  return (
    <span className="dg-rest-strip-reel">
      <Reel value={position ?? total} label={wrapper(range)} />
      <small>
        {count}d{sides}
      </small>
    </span>
  );
}

// ---------------------------------------------------------------------------
// The diff
// ---------------------------------------------------------------------------

function Diff({ preview }: { preview: RestPreview }): ReactNode {
  return (
    <div className="dg-rest-diff">
      <h4 className="dg-rest-diff-title">You will regain</h4>
      {preview.lines.length ? <RestLines lines={preview.lines} /> : <p className="dg-rest-diff-empty">Nothing to regain.</p>}
    </div>
  );
}

/** A rest's changes, each as before → after: the pane's preview and the log's record alike. */
export function RestLines({
  lines,
}: {
  lines: readonly { label: string; before?: number; after?: number; note?: string; muted?: boolean }[];
}): ReactNode {
  return (
    <ul className="dg-rest-diff-list">
      {lines.map((line) => (
        <li key={line.label} className={line.muted ? "dg-rest-diff-line is-muted" : "dg-rest-diff-line"}>
          <span className="dg-rest-diff-label">{line.label}</span>
          {line.note ? (
            <span className="dg-rest-diff-note">{line.note}</span>
          ) : (
            <span className="dg-rest-diff-change">
              <span className="dg-rest-diff-before">{line.before}</span>
              <Icon name="arrow-right" className="dg-rest-diff-arrow" />
              <strong className="dg-rest-diff-after">{line.after}</strong>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
