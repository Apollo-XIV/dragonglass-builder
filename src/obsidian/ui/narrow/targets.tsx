/**
 * The tap targets of the narrow layout (spec 3.1) and the sheet bodies they open
 * (spec 3.3).
 *
 * The visual language is fixed: a d20 roll is an outlined box, other dice are a
 * filled box, a resource is a bordered pill of pips. The target is the number
 * itself — never the whole row — so that a row can carry its own hold without
 * swallowing the taps inside it.
 */

import { Fragment, useRef, type ReactNode } from "react";
import { describeRoll, rollNotation, type RollOptions } from "../../../core/dice";
import type { Explanation, ExplainRow } from "../../../core/resolver/explain";
import { describeUses } from "../../../core/state/recharge";
import { event } from "../../../core/state/fold";
import type { CharacterStore } from "../../character-store";
import type { Fact } from "../../../core/content/facts";
import { Facts, Icon, Markdown } from "../components";
import { iconHint, type Lead } from "../range-lead";
import { ProvenanceMark, UnverifiedNote } from "../provenance";
import { DetailBody, type ReadableProps } from "../builder/detail";
import { UI } from "./constants";
import { useNarrowSettings } from "./context";
import { useHold } from "./hold";
import { useHaptics } from "./platform";
import { useSheet } from "./sheet";
import { useToast, type ToastSpec } from "./toast";

// ---------------------------------------------------------------------------
// Sheet bodies
// ---------------------------------------------------------------------------

function BreakdownBody({ explanation }: { explanation: Explanation }): ReactNode {
  return (
    <>
      <p className="dg-sheet-total">{explanation.total >= 0 && explanation.kind === "d20" ? `+${explanation.total}` : explanation.total}</p>
      <ul className="dg-explain">
        {explanation.rows.map((row, i) => (
          <ExplainLine key={`${row.label}-${i}`} row={row} />
        ))}
      </ul>
      {explanation.notes.length > 0 ? (
        <ul className="dg-explain-notes">
          {explanation.notes.map((note, i) => (
            <li key={i} className={`is-${note.kind}`}>
              {note.text}
              <span className="dg-explain-source">{note.source}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function ExplainLine({ row }: { row: ExplainRow }): ReactNode {
  return (
    <li className={row.applied ? undefined : "is-suppressed"}>
      <span className="dg-explain-label">{row.label}</span>
      <span className="dg-explain-value">{row.value}</span>
      <span className="dg-explain-source">
        {row.source ?? ""}
        {row.fromEffect ? " (active effect)" : ""}
        {!row.applied && row.suppressedBy ? `superseded by ${row.suppressedBy}` : ""}
      </span>
    </li>
  );
}

/** Rules text, with the arithmetic behind any derived number it mentions. */
export function TextBody({
  text,
  fluff,
  facts,
  formula,
  sourcePath,
  unverified,
}: {
  text?: string;
  fluff?: string;
  facts?: Fact[];
  formula?: string;
  sourcePath?: string;
  unverified?: readonly string[];
}): ReactNode {
  return (
    <>
      {formula ? <p className="dg-sheet-formula">{formula}</p> : null}
      <UnverifiedNote notes={unverified} />
      {fluff ? <Markdown source={fluff} sourcePath={sourcePath} className="dg-fluff" /> : null}
      <Facts facts={facts} />
      {text ? <Markdown source={text} sourcePath={sourcePath} /> : <p className="dg-muted">No rules text.</p>}
    </>
  );
}

// ---------------------------------------------------------------------------
// Rolling
// ---------------------------------------------------------------------------

/** A damage amount followed by the icon of its type: "14 🔥". */
function DamageTotal({ total, type }: { total: ReactNode; type: string }): ReactNode {
  return (
    <span className="dg-damage-total">
      {total}
      <Icon name={`dg-damage-${type}`} className="dg-damage-type" />
      <span className="dg-sr-only">{` ${type} damage`}</span>
    </span>
  );
}

function toastFor(explanation: Explanation, options: RollOptions, note?: string): ToastSpec {
  const notation = explanation.notation ?? `1d20 ${explanation.total >= 0 ? `+${explanation.total}` : explanation.total}`;
  const result = rollNotation(notation, undefined, options);
  const qualifier = options.advantage
    ? " with advantage"
    : options.disadvantage
      ? " with disadvantage"
      : options.critical
        ? " critical"
        : "";
  return {
    label: `${explanation.label}${qualifier}${note ? ` · ${note}` : ""}`,
    detail: describeRoll(result),
    total: explanation.damageType ? <DamageTotal total={result.total} type={explanation.damageType} /> : result.total,
    tag:
      result.natural === 20
        ? { text: "nat 20", tone: "crit" }
        : result.natural === 1
          ? { text: "nat 1", tone: "fumble" }
          : undefined,
  };
}

/**
 * Tap rolls, hold explains. Returns the two handlers so any rollable — an
 * ability, a skill, an attack, a weapon's damage — behaves identically.
 */
export function useRollable(
  explanation: () => Explanation,
  /**
   * Runs before a roll: what rolling costs, such as a spell slot. Returns a note for the
   * toast, or false when it can't be paid and nothing should be rolled.
   */
  beforeRoll?: () => string | false | void,
): { roll: (options?: RollOptions) => void; explain: () => void } {
  const sheet = useSheet();
  const toast = useToast();
  const haptics = useHaptics();

  const roll = (options: RollOptions = {}): void => {
    const current = explanation();
    const note = beforeRoll?.();
    if (note === false) return;
    haptics.buzz(UI.rollHaptic);
    toast.show(toastFor(current, options, note || undefined));
  };

  const explain = (): void => {
    const current = explanation();
    sheet.open({
      title: current.label,
      subtitle: current.kind === "d20" ? "d20 roll" : current.kind === "damage" ? "Damage" : undefined,
      body: () => <BreakdownBody explanation={current} />,
      actions:
        current.kind === "none"
          ? undefined
          : () =>
              current.kind === "d20" ? (
                <>
                  <button className="dg-sheet-button" onClick={() => roll({ disadvantage: true })}>
                    Disadvantage
                  </button>
                  <button className="dg-sheet-button is-primary" onClick={() => roll()}>
                    Roll
                  </button>
                  <button className="dg-sheet-button" onClick={() => roll({ advantage: true })}>
                    Advantage
                  </button>
                </>
              ) : (
                <>
                  <button className="dg-sheet-button is-primary" onClick={() => roll()}>
                    Roll
                  </button>
                  <button className="dg-sheet-button" onClick={() => roll({ critical: true })}>
                    Roll critical
                  </button>
                </>
              ),
    });
  };

  return { roll, explain };
}

/** An outlined box for d20 rolls, a filled one for everything else (spec 3.1.2). */
export function RollBox({
  explanation,
  display,
  kind,
  label,
  lead,
  beforeRoll,
}: {
  explanation: () => Explanation;
  /** What the box shows; defaults to the signed total. */
  display?: ReactNode;
  kind: "d20" | "damage";
  /** Accessible name, when the display alone isn't enough. */
  label?: string;
  /** An icon drawn before the display, on the same line: the die an attack rolls. */
  lead?: string;
  /** See `useRollable`. */
  beforeRoll?: () => string | false | void;
}): ReactNode {
  const { roll, explain } = useRollable(explanation, beforeRoll);
  const { handlers } = useHold({
    onTap: () => roll(),
    onHold: explain,
    className: kind === "d20" ? "dg-roll-box" : "dg-roll-box is-dice",
  });
  const settings = useNarrowSettings();
  const damageType = kind === "damage" ? explanation().damageType : undefined;
  const total = display ?? defaultDisplay(explanation);

  return (
    <span className="dg-target">
      <button
        {...handlers}
        style={{ ...handlers.style, minWidth: UI.rollBoxMinWidth, height: UI.rollBoxHeight }}
        aria-label={label}
        aria-haspopup="dialog"
      >
        {damageType ? (
          <DamageTotal total={total} type={damageType} />
        ) : lead ? (
          <span className="dg-lead-total">
            <Icon name={lead} className="dg-lead-icon" />
            {total}
          </span>
        ) : (
          total
        )}
      </button>
      {settings.infoButtons ? <InfoButton onClick={explain} /> : null}
      <button className="dg-sr-only" onClick={explain}>
        View details
      </button>
    </span>
  );
}

/**
 * A button that casts a spell. With a save, the DC over a small CAST, so it's plain that a
 * tap spends the slot; the save itself is the target's to roll, so nothing is rolled. A
 * spell with no roll or save is the word alone. AT WILL is the same box for a spell cast
 * without a slot or a use, which spends nothing.
 */
export function CastBox({
  label,
  detail,
  cast,
  atWill,
  ritual,
}: {
  /** Cast as a ritual: no slot, and the button says so. */
  ritual?: boolean;
  /** "DEX 14"; absent for a spell with no save. */
  label?: string;
  /** Heard by a screen reader: "Fireball, DC 14 DEX save". */
  detail: string;
  /** Spends the slot and returns a note for the toast, or false when it can't be paid. */
  cast: () => string | false | void;
  atWill?: boolean;
}): ReactNode {
  const toast = useToast();
  const haptics = useHaptics();
  const sheet = useSheet();
  const tap = (): void => {
    const note = cast();
    if (note === false) return;
    haptics.buzz(UI.rollHaptic);
    toast.show({ label: detail, detail: note || undefined });
  };
  // Holding it reads, like every other target; the hold is also what gives it the press
  // fill and stops the row behind it opening its own sheet.
  const { handlers } = useHold({
    onTap: tap,
    onHold: () =>
      sheet.open({
        title: detail,
        subtitle: ritual
          ? "Cast as a ritual: ten minutes longer, and no slot spent"
          : atWill
            ? "Cast at will, without a slot"
            : "Casting spends a spell slot",
        body: () => (label ? <TextBody formula={label} /> : null),
        actions: () => (
          <button className="dg-sheet-button is-primary" onClick={tap}>
            Cast
          </button>
        ),
      }),
    className: label ? "dg-save-box" : "dg-save-box is-bare",
  });
  return (
    <button {...handlers} style={handlers.style}>
      {label ? (
        <span className="dg-save-dc" aria-hidden="true">
          {label}
        </span>
      ) : null}
      <span className="dg-save-cast" aria-hidden="true">
        {ritual ? "RITUAL" : atWill ? "AT WILL" : "CAST"}
      </span>
      <span className="dg-sr-only">{ritual ? `Cast ${detail} as a ritual` : atWill ? `Cast ${detail} at will` : `Cast ${detail}`}</span>
    </button>
  );
}

/**
 * A desktop-format tile (`dg-d-target`) with the phone's gesture: tap rolls, hold
 * explains. The shape is the desktop's own, so an ability or save reads the same
 * on both layouts; only what touching it does is different.
 */
export function HoldRollTarget({
  explanation,
  children,
  label,
  className,
}: {
  explanation: () => Explanation;
  children: ReactNode;
  label: string;
  className?: string;
}): ReactNode {
  const { roll, explain } = useRollable(explanation);
  const { handlers } = useHold({
    onTap: () => roll(),
    onHold: explain,
    className: ["dg-d-target", className].filter(Boolean).join(" "),
  });

  return (
    <button {...handlers} style={handlers.style} aria-haspopup="dialog">
      {children}
      <span className="dg-sr-only">{label}</span>
    </button>
  );
}

function defaultDisplay(explanation: () => Explanation): string {
  const current = explanation();
  return current.kind === "d20"
    ? current.total >= 0
      ? `+${current.total}`
      : String(current.total)
    : (current.notation ?? String(current.total));
}

/**
 * Tapping something that only reads teaches the gesture rather than doing
 * nothing (spec 3.4), and says so a couple of times at most.
 */
function useHoldHint(): () => void {
  const settings = useNarrowSettings();
  const toast = useToast();
  const hints = useRef(0);
  return () => {
    if (!settings.holdHint || hints.current >= UI.holdHintCount) return;
    hints.current += 1;
    toast.show({ label: "Hold to read" });
  };
}

/**
 * A number that is read rather than rolled, in the desktop's tile shape: AC,
 * speed, proficiency. Holding it opens the breakdown; a tap gives the hint.
 */
export function HoldReadTarget({
  explanation,
  children,
  label,
  className,
}: {
  explanation?: () => Explanation;
  children: ReactNode;
  label: string;
  className?: string;
}): ReactNode {
  if (!explanation) return <span className={className}>{children}</span>;
  return (
    <HeldReadButton explanation={explanation} label={label} className={className}>
      {children}
    </HeldReadButton>
  );
}

function HeldReadButton({
  explanation,
  children,
  label,
  className,
}: {
  explanation: () => Explanation;
  children: ReactNode;
  label: string;
  className?: string;
}): ReactNode {
  const sheet = useSheet();
  const hint = useHoldHint();
  const { handlers } = useHold({
    onHold: () => {
      const current = explanation();
      sheet.open({ title: current.label, body: () => <TextBody formula={current.formula} /> });
    },
    onTap: hint,
    className: ["dg-d-target", className].filter(Boolean).join(" "),
  });

  return (
    <button {...handlers} style={handlers.style} aria-haspopup="dialog">
      {children}
      <span className="dg-sr-only">{label}</span>
    </button>
  );
}

/**
 * A row that only reads: a feature, a spell, a weapon, an item. The hold target
 * is the whole row (spec 3.1.3).
 */
export function ReadRow({
  title,
  titleSuffix,
  subtitle,
  meta,
  icon,
  lead,
  text,
  fluff,
  facts,
  formula,
  children,
  onTap,
  className,
  unverified,
  detail,
  actions,
  warning,
}: {
  title: string;
  /** A line under the subtitle in the warning colour: what is wrong with the thing, said where it is. */
  warning?: string;
  /** What a hold opens instead of the row's text: a view that edits. */
  detail?: (close: () => void) => ReactNode;
  /** Drawn after the text in the sheet a hold opens: what can be done with the thing read. */
  actions?: ReactNode;
  /** Drawn after the title in the row, quieter than it; the sheet's title stays plain. */
  titleSuffix?: ReactNode;
  /** Why the row's parts are unverified, one note each; the marker is only drawn when there are some. */
  unverified?: readonly string[];
  /** "Wizard 1 · Class feature". */
  subtitle?: string;
  /** Drawn in the row in place of the subtitle, which the sheet still uses: an item's glance. */
  meta?: ReactNode;
  /** An icon before the title, saying what kind of thing the row is. */
  icon?: string;
  /** Icons that begin the subtitle in the row; the sheet reads their labels as text instead. */
  lead?: readonly Lead[];
  text?: string;
  fluff?: string;
  facts?: Fact[];
  formula?: string;
  /** Tap targets inside the row; they stop the row's own hold. */
  children?: ReactNode;
  /** When the row itself does something on tap, no hint is shown. */
  onTap?: () => void;
  className?: string;
}): ReactNode {
  const sheet = useSheet();
  const settings = useNarrowSettings();
  const hint = useHoldHint();

  const open = (): void =>
    sheet.open({
      title,
      subtitle: [...(lead ?? []).map((l) => l.label), subtitle].filter(Boolean).join(" · ") || undefined,
      body: detail
        ? () => detail(sheet.close)
        : () => (
            <>
              <TextBody text={text} fluff={fluff} facts={facts} formula={formula} unverified={unverified} />
              {actions ? <div className="dg-sheet-actions">{actions}</div> : null}
            </>
          ),
    });

  const { handlers } = useHold({
    onHold: open,
    onTap: onTap ? onTap : hint,
    className: ["dg-read-row", className].filter(Boolean).join(" "),
  });

  return (
    <div {...handlers} style={handlers.style}>
      {icon ? <Icon name={icon} className="dg-read-icon" /> : null}
      <span className="dg-read-main">
        <span className="dg-read-title">
          {title}
          <ProvenanceMark notes={unverified} />
          {titleSuffix ? <span className="dg-read-title-suffix">{titleSuffix}</span> : null}
        </span>
        {meta ? (
          <span className="dg-read-subtitle">{meta}</span>
        ) : subtitle || lead?.length ? (
          <span className="dg-read-subtitle">
            <Leads lead={lead ?? []} />
            {lead?.length && subtitle ? <span aria-hidden="true"> · </span> : null}
            {subtitle}
          </span>
        ) : null}
        {warning ? <span className="dg-read-warning">{warning}</span> : null}
      </span>
      {children}
      {settings.infoButtons ? <InfoButton onClick={open} /> : null}
      <button className="dg-sr-only" onClick={open}>
        View details
      </button>
    </div>
  );
}

/** A button that taps as itself and holds to read: a filled choice, read as what was chosen. */
export function HoldReadable({ spec, onTap, className, children }: ReadableProps): ReactNode {
  const sheet = useSheet();
  const { handlers } = useHold({
    onTap,
    onHold: spec ? () => sheet.open({ title: spec.title, subtitle: spec.subtitle, body: () => <DetailBody spec={spec} /> }) : undefined,
    className,
  });
  return (
    <button {...handlers} style={handlers.style}>
      {children}
    </button>
  );
}

export function InfoButton({ onClick }: { onClick: () => void }): ReactNode {
  return (
    <button
      className="dg-info-button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      aria-label="View details"
    >
      <Icon name="info" />
    </button>
  );
}

/**
 * A resource's pips in a bordered pill. Tapping spends one use; holding opens the
 * resource menu, which is where putting a use back lives — so a misfire is fixed
 * in the same place rather than by chasing an undo button on a toast (spec 3.3.3).
 */
export function ResourcePill({
  name,
  remaining,
  max,
  text,
  subtitle,
  read,
  onSpend,
  onSet,
}: {
  name: string;
  /** For the pill itself, which redraws with the rest of the screen. */
  remaining: number;
  max: number;
  text?: string;
  subtitle?: string;
  /**
   * The current numbers, read when asked. The menu needs this rather than the
   * props above: the sheet host sits above this component in the tree, so by
   * the time a prop reaches here the host has already rendered, and anything
   * the host read would be one update behind for as long as the sheet stays
   * open — which, for the resource menu, is the whole point of it.
   */
  read: () => { remaining: number; max: number };
  onSpend: () => void;
  onSet: (remaining: number) => void;
}): ReactNode {
  const { open: menu, spend } = useResourceMenu({ name, subtitle, text, read, onSpend, onSet });

  const { handlers } = useHold({ onTap: spend, onHold: menu, className: "dg-resource-pill" });

  return (
    <button {...handlers} style={handlers.style} aria-label={Number.isFinite(max) ? `${name}, ${remaining} of ${max} left` : `${name}, unlimited`}>
      <Pips total={max} filled={remaining} />
    </button>
  );
}

/**
 * The resource menu (spec 3.3.3): the pool's text, a stepper for its uses, and Use
 * one and Restore all. It re-reads its numbers on every render of the host, so
 * spending from inside it updates the pips under it without closing. A resource
 * pill opens it, and so does holding the Use button of an action that spends one.
 */
export function useResourceMenu({
  name,
  subtitle,
  text,
  read,
  onSpend,
  onSet,
}: {
  name: string;
  subtitle?: string;
  text?: string;
  read: () => { remaining: number; max: number };
  onSpend: () => void;
  onSet: (remaining: number) => void;
}): { open: () => void; spend: () => void } {
  const sheet = useSheet();
  const toast = useToast();
  const haptics = useHaptics();

  /** Spends one from a tap or the menu's Use one, and says what is left. */
  const spend = (): void => {
    const now = read();
    if (now.remaining <= 0) {
      toast.show({ label: name, detail: "No uses left" });
      return;
    }
    haptics.buzz(UI.rollHaptic);
    onSpend();
    toast.show({ label: name, detail: Number.isFinite(now.max) ? `${now.remaining - 1} of ${now.max} left` : "Unlimited" });
  };

  const open = (): void =>
    sheet.open({
      title: name,
      subtitle,
      body: () => {
        const now = read();
        return (
          <>
            <TextBody text={text} />
            <div className="dg-uses">
              <span className="dg-uses-label">Uses left</span>
              <div className="dg-stepper">
                <button
                  onClick={() => onSet(Math.max(0, read().remaining - 1))}
                  aria-label="One fewer use"
                  disabled={now.remaining <= 0 || !Number.isFinite(now.max)}
                >
                  −
                </button>
                <Pips total={now.max} filled={now.remaining} />
                <button
                  onClick={() => onSet(Math.min(read().max, read().remaining + 1))}
                  aria-label="One more use"
                  disabled={now.remaining >= now.max || !Number.isFinite(now.max)}
                >
                  +
                </button>
              </div>
              <span className="dg-uses-count">{describeUses(now.remaining, now.max)}</span>
            </div>
          </>
        );
      },
      actions: () => {
        const now = read();
        return (
          <>
            <button className="dg-sheet-button is-primary" onClick={spend} disabled={now.remaining <= 0}>
              Use one
            </button>
            <button
              className="dg-sheet-button"
              onClick={() => onSet(read().max)}
              disabled={now.remaining >= now.max || !Number.isFinite(now.max)}
            >
              Restore all
            </button>
          </>
        );
      },
    });

  return { open, spend };
}

/**
 * Changing a pool reads its current value from the store when the button is
 * pressed, not from the render that drew the row. The resource menu stays open
 * while you spend (spec 3.3.3), so by the second press the captured value would
 * be a step behind and the stepper would fight the player.
 */
export function usePoolControls(
  store: CharacterStore,
  target: string,
  read: () => number,
): { spend: () => void; set: (to: number) => void } {
  return {
    spend: () => store.appendEvents(event("spend", { target, amount: 1 })),
    set: (to) => {
      const delta = to - read();
      if (delta === 0) return;
      store.appendEvents(
        delta > 0 ? event("regain", { target, amount: delta }) : event("spend", { target, amount: -delta }),
      );
    },
  };
}

/** Pips as plain marks: in the narrow layout the pill around them is the target. */
export function Pips({ total, filled }: { total: number; filled: number }): ReactNode {
  // A long track of pips stops being countable, so past a dozen it becomes a number.
  if (!Number.isFinite(total)) return <span className="dg-pip-count">∞</span>;
  if (total > 12) return <span className="dg-pip-count">{filled}</span>;
  return (
    <span className="dg-pip-row" aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={i < filled ? "dg-pip-dot is-filled" : "dg-pip-dot"} />
      ))}
    </span>
  );
}

/** A row's leads: icons, each with the short text it carries, dotted apart. */
export function Leads({ lead }: { lead: readonly Lead[] }): ReactNode {
  return lead.map((l, i) => (
    <Fragment key={l.label}>
      {i > 0 ? <span aria-hidden="true"> · </span> : null}
      <span className="dg-read-lead">
        {(typeof l.icon === "string" ? [l.icon] : l.icon).map((name) => (
          <Icon key={name} name={name} tooltip={iconHint(name, l)} />
        ))}
        {l.text ? (
          <span aria-hidden="true" aria-label={iconHint("", l)}>
            {l.text}
          </span>
        ) : null}
        <span className="dg-sr-only">{l.label}</span>
      </span>
    </Fragment>
  ));
}
