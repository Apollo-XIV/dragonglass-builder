/**
 * The purse, at the head of the sheet's inventory in both layouts: rolled-up totals over a row
 * of coin fields, and a one-line transaction field that grows over the coin fields.
 *
 * The surface stays quiet and core carries the rules. What a line of text means, what it does
 * to the purse and how an amount is written are `core/currency/`; what is held is the resolved
 * character's accounts, folded from the event log; and every change is one `store.moveCoins`,
 * so a transaction or a coin field's edit is one log entry and one undo. The builder passes
 * `move` instead, which changes the opening balance its session holds (`openWith`).
 *
 * Opening and closing are one choreography played either way, and the CSS plays it from the
 * field's `is-open` class (`styles.css`, "The purse"): the field grows from the transaction
 * button over the coin fields while its fill darkens to show the close button and the details
 * button becomes confirm, all over the same time. Closing reverses it. The numbers that change roll on
 * `Reel`, one per digit, for as long as `purse-motion.ts` says.
 *
 * The currency details view shows the same purse scoped to one account (`account`), with that
 * account's balance as its one readout, and the temporary transfer chips (`transferTo`). Its
 * `details` layout is the view's own: the readouts on a band headed by `header` (the account
 * dropdown), all five coin fields in a fixed grid, and the transaction as a bar pinned to the
 * foot of the view (`barHost`), where "+ Transaction" becomes the field with its confirm.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import type { ResolvedCharacter } from "../../core/resolver/resolved";
import { denominations, valueOf, type Coins, type Denomination } from "../../core/currency/denominations";
import { formatTotal, formatValue, groupDigits, MINUS, type FormattedAmount } from "../../core/currency/format";
import { parseTransaction, previewTransaction, type TxParse } from "../../core/currency/transaction";
import { currencyTotals, ON_HAND, transferPreview, type CoinsEntry } from "../../core/currency/ledger";
import type { CharacterStore } from "../character-store";
import { Icon } from "./components";
import { Reel } from "./reel";
import { prefersReducedMotion } from "./builder/glide";
import { CANCEL_ROLL_MS, TYPING_ROLL_MS, confirmPlan, reelDuration, rollEase } from "./purse-motion";
import { layoutPills, pillWidth } from "./purse-layout";
import { useHaptics } from "./narrow/platform";
import { UI } from "./narrow/constants";

/** How many coins make a pound. */
export const COINS_PER_LB = 50;

/** How long the numbers about to change should roll: set by a confirm or a cancel, for one render. */
interface RollPlan {
  pills?: Record<string, number>;
  totals?: number;
  onHand?: number;
}

export function Purse({
  store,
  character,
  move = (entry) => store.moveCoins(entry),
  onDetails,
  account = ON_HAND,
  single = false,
  transferTo,
  layout = "inline",
  header,
  barHost,
}: {
  store: CharacterStore;
  character: ResolvedCharacter;
  /** Where a change goes: the event log unless said otherwise. */
  move?: (entry: CoinsEntry) => void;
  /**
   * What the details button opens (`useCurrencyDetails`). Never called while the button is
   * acting as confirm. Without one there is no details button, only the confirm while the field
   * is open: the builder's purse, whose coins are the session's opening balance, and the details
   * view's own.
   */
  onDetails?: () => void;
  /** The account the coin fields show and a typed transaction hits. */
  account?: string;
  /** One readout, the account's exact balance, in place of the three totals. */
  single?: boolean;
  /**
   * Temporary: the accounts a transaction can be moved to instead, as chips under the open field,
   * until a way of typing a transfer is settled.
   */
  transferTo?: { id: string; name: string; icon: string }[];
  /** `details`: the details view's arrangement, with the transaction in a bar at `barHost`. */
  layout?: "inline" | "details";
  /** Over the readouts, on their band, in the details layout: the account dropdown. */
  header?: ReactNode;
  /** Where the details layout's transaction bar goes: the foot of the view, outside its scroll. */
  barHost?: HTMLElement | null;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [plan, setPlan] = useState<RollPlan | undefined>();
  const [target, setTarget] = useState<string | undefined>();
  const haptics = useHaptics();
  const labelId = useId();
  // A plan is for the render that changed the numbers; the children's effects have read it by now.
  useEffect(() => {
    if (plan) setPlan(undefined);
  }, [plan]);

  const from = character.accounts.find((a) => a.id === account);
  const purse = (from?.coins ?? (account === ON_HAND ? character.currency : {})) as Coins;
  const totals = currencyTotals(character.accounts, character.inventory);
  const parse: TxParse = parseTransaction(text);
  const moving = target && from && transferTo?.some((t) => t.id === target) ? transferPreview(from, parse.amounts, target, parse.note) : undefined;
  const { outcome, valid } = moving ? { outcome: moving.outcome, valid: !parse.error && moving.valid } : previewTransaction(purse, parse);
  // RESULT reads the purse after what is typed, once anything typed can be read.
  const reading = open && parse.amounts.length > 0 && !parse.error ? outcome : undefined;
  const balance = single ? valueOf(purse) : totals.onHand;
  const onHand = reading ? reading.total : balance;
  const direction = reading ? Math.sign(reading.net) : 0;

  // A pill holds something while some is held, or while the typed transaction would bring some
  // in, so it is already laid out under the field when the field shrinks off it. Electrum shows
  // only then; any other empty pill gives way when the row is short of room (`purse-layout.ts`).
  const holds = (key: string): boolean => (purse[key] ?? 0) > 0 || (open && (outcome?.after[key] ?? 0) > 0);
  const inDetails = layout === "details";
  // The details view always shows all five, however few are held.
  const shown = inDetails ? denominations() : denominations().filter((d) => !d.optional || holds(d.key));

  const coins = useRef<HTMLDivElement>(null);
  const room = useRoom(coins);
  const rows = room
    ? layoutPills(
        shown.map((d) => ({
          key: d.key,
          width: pillWidth(groupDigits(purse[d.key] ?? 0).length, room.base, room.perChar),
          empty: !holds(d.key),
        })),
        room.available,
        room.gap,
      )
    : [shown.map((d) => d.key)];
  const rowOf = new Map(rows.flatMap((row, i) => row.map((key) => [key, i] as const)));

  const field = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  useBandHeight(hero);
  const input = useRef<HTMLInputElement>(null);
  const pills = useRef(new Map<string, HTMLElement>());

  const begin = (): void => {
    // The field is inert until it is open, and it is focused in the press itself, which is
    // what lets a phone raise its keyboard: so it opens now, not on the next render.
    flushSync(() => setOpen(true));
    input.current?.focus();
  };

  const finish = (next: RollPlan): void => {
    setPlan(next);
    setOpen(false);
    setText("");
    setTarget(undefined);
    button.current?.focus();
  };

  const cancel = (): void => finish({ onHand: CANCEL_ROLL_MS });

  const confirm = (): void => {
    if (!valid || !outcome) return;
    // When the closing edge uncovers each pill, from where they are laid out now. The details
    // bar never covers the coin fields, so there nothing waits to be uncovered.
    const box = inDetails ? undefined : field.current?.getBoundingClientRect();
    const travel = box && button.current ? button.current.getBoundingClientRect().left - box.left : 0;
    const timing = confirmPlan(
      shown.map((d) => ({
        key: d.key,
        change: Math.abs(outcome.change[d.key] ?? 0) * d.value,
        right: box ? (pills.current.get(d.key)?.getBoundingClientRect().right ?? 0) - box.left : 0,
      })),
      travel,
      outcome.net,
    );
    move(moving?.entry ?? { account, kind: "transaction", change: outcome.change, typed: parse.typed, note: parse.note });
    haptics.buzz(UI.rollHaptic);
    finish(timing);
  };

  const readouts: { id: string; label: ReactNode; value: number; duration?: number; tone?: string; arrow?: number; exact?: boolean }[] = single
    ? [
        {
          id: "balance",
          label: open ? <PushLabel text="Result" /> : <PushLabel text={from?.default ? weightLine(purse) : "Weightless"} />,
          value: onHand,
          duration: plan?.onHand ?? (open ? TYPING_ROLL_MS : undefined),
          tone: onHand < 0 ? "danger" : undefined,
          arrow: open ? direction : 0,
          exact: true,
        },
      ]
    : [
    {
      id: "on-hand",
      label: <PushLabel text={open ? "Result" : "On hand"} />,
      value: onHand,
      duration: plan?.onHand ?? (open ? TYPING_ROLL_MS : undefined),
      tone: onHand < 0 ? "danger" : undefined,
      arrow: open ? direction : 0,
    },
    ...(totals.hasAccounts ? [{ id: "accounts", label: "All accts.", value: totals.allAccounts, duration: plan?.totals }] : []),
    { id: "worth", label: "Net worth", value: totals.netWorth, duration: plan?.totals },
  ];
  const details = onDetails !== undefined;

  const head = (
    <div className="dg-purse-head" data-count={readouts.length}>
      {readouts.map((r) => (
        <div key={r.id} className="dg-purse-readout" data-tone={r.tone}>
          <span className="dg-purse-value">
            <RollingTotal value={r.value} duration={r.duration} exact={r.exact} />
            <span className="dg-purse-arrow" data-direction={r.arrow ? (r.arrow > 0 ? "up" : "down") : undefined} aria-hidden="true">
              {r.arrow ? <Icon name={r.arrow > 0 ? "dg-purse-up" : "dg-purse-down"} /> : null}
            </span>
          </span>
          <span className="dg-purse-label">{r.label}</span>
        </div>
      ))}
    </div>
  );

  const pill = (d: Denomination, row: number | undefined): ReactNode => (
    <CoinPill
      key={d.key}
      denomination={d}
      count={purse[d.key] ?? 0}
      hidden={row === undefined}
      row={row ?? 0}
      duration={plan?.pills?.[d.key]}
      pillRef={(el) => {
        if (el) pills.current.set(d.key, el);
        else pills.current.delete(d.key);
      }}
      onCommit={(from, to) => move({ kind: "adjustment", change: { [d.key]: to - from } })}
    />
  );

  const transactionField = (
    <TransactionField
      fieldRef={field}
      inputRef={input}
      open={open}
      text={text}
      parse={parse}
      lead={target ? MINUS : "+"}
      onText={setText}
      onCommit={confirm}
      onCancel={cancel}
    />
  );

  const transfer = transferTo?.length ? (
    <div className={open ? "dg-purse-transfer is-open" : "dg-purse-transfer"} inert={!open}>
      <div className="dg-purse-transfer-inner">
        <span className="dg-purse-transfer-label">Move to</span>
        {transferTo.map((t) => (
          <button
            key={t.id}
            type="button"
            className={target === t.id ? "dg-purse-transfer-chip is-on" : "dg-purse-transfer-chip"}
            aria-pressed={target === t.id}
            // Keeps the field's focus, and a phone's keyboard, while a target is picked.
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              const next = target === t.id ? undefined : t.id;
              setTarget(next);
              // A move takes coins out, so the field's leading sign follows.
              setText((was) => (next ? was.replace(/^\s*\+/, MINUS) : was.replace(/^\s*[−-]/, "+")));
              input.current?.focus();
            }}
          >
            <Icon name={`dg-account-${t.icon}`} />
            {t.name}
          </button>
        ))}
      </div>
    </div>
  ) : null;

  const className = ["dg-purse", single ? "is-single" : "", inDetails ? "is-details" : ""].filter(Boolean).join(" ");

  if (inDetails)
    return (
      <section className={className} aria-labelledby={labelId}>
        <span id={labelId} className="dg-sr-only">
          Currency
        </span>
        <div ref={hero} className="dg-purse-hero">
          {header}
          {head}
        </div>
        {/* Three over two, the pair centred under the three: the grid is the stylesheet's. */}
        <div ref={coins} className="dg-purse-coins is-grid">
          {shown.map((d) => pill(d, 0))}
        </div>
        {barHost
          ? createPortal(
              // A `dg-purse` of its own, for the field's and the chips' rules and the metal tints.
              <div className={open ? "dg-purse dg-purse-bar is-open" : "dg-purse dg-purse-bar"}>
                {transfer}
                <div className="dg-purse-bar-row">
                  {transactionField}
                  <button
                    ref={button}
                    type="button"
                    className="dg-purse-add"
                    tabIndex={open ? -1 : undefined}
                    aria-hidden={open || undefined}
                    onClick={begin}
                  >
                    <Icon name="plus" />
                    Transaction
                  </button>
                  <button
                    type="button"
                    className="dg-purse-bar-confirm"
                    aria-disabled={!valid ? true : undefined}
                    tabIndex={open ? undefined : -1}
                    aria-hidden={open ? undefined : true}
                    onClick={confirm}
                  >
                    <Icon name="dg-transaction-confirm" />
                    <span className="dg-sr-only">Confirm transaction</span>
                  </button>
                </div>
              </div>,
              barHost,
            )
          : null}
      </section>
    );

  return (
    <section className={className} aria-labelledby={labelId}>
      <span id={labelId} className="dg-sr-only">
        Currency
      </span>
      {head}

      <div className={["dg-purse-controls", open ? "is-open" : "", details ? "" : "no-details"].filter(Boolean).join(" ")}>
        <div ref={coins} className="dg-purse-coins" inert={open} style={{ "--dg-purse-rows": rows.length } as CSSProperties}>
          {/* One flat list, rows marked by breaks, so a pill moving between rows stays mounted
              and a pill that has given way is only hidden: neither loses a roll or an edit. */}
          {shown.flatMap((d) => {
            const row = rowOf.get(d.key);
            return row && rows[row][0] === d.key
              ? [<span key={`break-${d.key}`} className="dg-purse-break" aria-hidden="true" />, pill(d, row)]
              : [pill(d, row)];
          })}
          {/* What a pill's width is made of, measured where the pills are so it is in their font. */}
          <span className="dg-purse-probe" aria-hidden="true">
            <PillProbe chars={0} />
            <PillProbe chars={10} />
          </span>
        </div>

        {transactionField}
        <button
          ref={button}
          type="button"
          className="dg-purse-tx-button"
          tabIndex={open ? -1 : undefined}
          aria-hidden={open || undefined}
          onClick={begin}
        >
          <Icon name="dg-transaction" />
          <span className="dg-sr-only">New transaction</span>
        </button>

        {/* One element in two roles: the details button, and confirm while the field is open. */}
        <button
          type="button"
          className={open ? "dg-purse-details is-confirm" : "dg-purse-details"}
          aria-disabled={open && !valid ? true : undefined}
          tabIndex={open || details ? undefined : -1}
          aria-hidden={open || details ? undefined : true}
          onClick={() => (open ? confirm() : onDetails?.())}
        >
          <Icon name="dg-details-view" className="dg-purse-details-icon" />
          <Icon name="dg-transaction-confirm" className="dg-purse-confirm-icon" />
          <span className="dg-sr-only">{open ? "Confirm transaction" : "Details"}</span>
        </button>
      </div>

      {transfer}
    </section>
  );
}

/**
 * The details band's height and the view's scroll offset, given to the scroll as `--dg-cd-band-h`
 * and `--dg-cd-band-y`: the scroll paints the band's gradient behind itself there too, so it shows
 * under a desktop's scrollbar, which the band, being content, stops short of. Chromium paints a
 * `local` background short of the scrollbar as well, hence following the scroll by hand.
 */
function useBandHeight(hero: RefObject<HTMLDivElement | null>): void {
  useLayoutEffect(() => {
    const el = hero.current;
    const scroll = el?.closest<HTMLElement>(".dg-currency-scroll");
    if (!el || !scroll || typeof ResizeObserver === "undefined") return;
    const measure = (): void => scroll.style.setProperty("--dg-cd-band-h", `${el.offsetHeight}px`);
    const follow = (): void => scroll.style.setProperty("--dg-cd-band-y", `${-scroll.scrollTop}px`);
    measure();
    follow();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    scroll.addEventListener("scroll", follow, { passive: true });
    return () => {
      observer.disconnect();
      scroll.removeEventListener("scroll", follow);
    };
  }, [hero]);
}

/** `120 coins · 2.4 lb`: what the on-hand account weighs, fifty coins to the pound. */
export function weightLine(coins: Coins): string {
  const count = Object.values(coins).reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const lb = Math.round((count / COINS_PER_LB) * 100) / 100;
  return `${groupDigits(count)} ${count === 1 ? "coin" : "coins"} · ${lb} lb`;
}

// ---------------------------------------------------------------------------
// The transaction field
// ---------------------------------------------------------------------------

function TransactionField({
  fieldRef,
  inputRef,
  open,
  text,
  parse,
  lead,
  onText,
  onCommit,
  onCancel,
}: {
  fieldRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  open: boolean;
  text: string;
  parse: TxParse;
  /** The sign put in front of a first amount typed without one. */
  lead: string;
  onText: (text: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}): ReactNode {
  const labelId = useId();
  // Where the caret goes once the leading `+` has been put in front of what was typed.
  const caret = useRef<number | undefined>(undefined);
  const ink = useRef<HTMLSpanElement>(null);
  // A line longer than the field scrolls the input, and the ink under it has to follow.
  const follow = (): void => {
    if (ink.current && inputRef.current) ink.current.scrollLeft = inputRef.current.scrollLeft;
  };
  useLayoutEffect(() => {
    if (caret.current !== undefined && inputRef.current) {
      inputRef.current.setSelectionRange(caret.current, caret.current);
      caret.current = undefined;
    }
    follow();
  });

  return (
    <div ref={fieldRef} className="dg-purse-field" inert={!open}>
      <span id={labelId} className="dg-sr-only">
        Transaction: amounts, then a note
      </span>
      <span className="dg-purse-field-well">
        {/* The coloured copy under a transparent input, as the HP calc does. */}
        <span ref={ink} className="dg-purse-ink" aria-hidden="true">
          <span>{inkOf(text, parse)}</span>
        </span>
        <input
          ref={inputRef}
          className="dg-purse-input"
          type="text"
          value={text}
          aria-labelledby={labelId}
          enterKeyHint="done"
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          onScroll={follow}
          onSelect={follow}
          onChange={(e) => {
            const value = e.currentTarget.value;
            // A first amount with no sign is a gain (or, moving, what leaves), and the field
            // says so as it is typed.
            if (/^\s*[\d.]/.test(value)) {
              caret.current = (e.currentTarget.selectionStart ?? value.length) + 1;
              onText(`${lead}${value.trimStart()}`);
            } else onText(value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onCommit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onCancel();
            }
          }}
        />
      </span>
      <button type="button" className="dg-purse-cancel" tabIndex={open ? undefined : -1} onClick={onCancel}>
        <Icon name="dg-transaction-cancel" />
        <span className="dg-sr-only">Cancel transaction</span>
      </button>
    </div>
  );
}

/** The typed text, coloured by what each stretch of it was read as, character for character. */
function inkOf(text: string, parse: TxParse): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const [i, token] of parse.tokens.entries()) {
    if (token.at > at) out.push(<span key={`gap-${i}`}>{text.slice(at, token.at)}</span>);
    out.push(
      <span key={i} className={`dg-purse-token is-${token.role}`} data-coin={token.denomination}>
        {token.text}
      </span>,
    );
    at = token.at + token.text.length;
  }
  if (at < text.length) out.push(<span key="tail">{text.slice(at)}</span>);
  return out;
}

// ---------------------------------------------------------------------------
// Coin pills
// ---------------------------------------------------------------------------

function CoinPill({
  denomination,
  count,
  hidden,
  row,
  duration,
  pillRef,
  onCommit,
}: {
  denomination: Denomination;
  count: number;
  /** Given way for room while empty: kept mounted, so it comes back where its count stands. */
  hidden?: boolean;
  /** Which row it is on, which is how far it folds up while the transaction field is open. */
  row: number;
  duration?: number;
  pillRef: (el: HTMLElement | null) => void;
  onCommit: (from: number, to: number) => void;
}): ReactNode {
  const labelId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const reverting = useRef(false);
  // Whether the focus now arriving came from a press, which places the caret where it landed.
  const pressed = useRef(false);
  // A count typed here is already showing where it lands, so it doesn't roll there.
  const typed = useRef(false);
  const shown = useRolling(count, denomination.value, typed.current ? 0 : duration);
  useEffect(() => {
    typed.current = false;
  }, [count]);

  const commit = (): void => {
    if (draft === null) return;
    const clean = draft.replace(/[,\s]/g, "");
    // Anything but a whole number of coins puts the old count back.
    if (!reverting.current && /^\d+$/.test(clean) && Number(clean) !== count) {
      typed.current = true;
      onCommit(count, Number(clean));
    }
    reverting.current = false;
    setDraft(null);
  };

  // A pill is as wide as what it shows, so a long count takes room a short one doesn't need.
  const chars = Math.max(1, (draft ?? groupDigits(count)).length);

  return (
    <label
      ref={pillRef}
      className={draft === null ? "dg-purse-pill" : "dg-purse-pill is-editing"}
      data-coin={denomination.key}
      hidden={hidden}
      style={{ "--dg-pill-chars": chars, "--dg-pill-row": row } as CSSProperties}
    >
      <span id={labelId} className="dg-sr-only">
        {denomination.name} pieces
      </span>
      <span className="dg-purse-pill-well">
        <input
          className="dg-purse-pill-input"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          aria-labelledby={labelId}
          enterKeyHint="done"
          value={draft ?? String(count)}
          onPointerDown={() => {
            pressed.current = true;
          }}
          onFocus={(e) => {
            setDraft(String(count));
            // Tabbed to, the whole count is selected to type over; pressed, the caret stays where
            // the press put it, so a digit can be added or changed.
            if (!pressed.current) {
              const el = e.currentTarget;
              requestAnimationFrame(() => el.select());
            }
            pressed.current = false;
          }}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              reverting.current = true;
              e.currentTarget.blur();
            }
          }}
        />
        {draft === null ? (
          <span className="dg-purse-pill-value" aria-hidden="true">
            <Digits value={shown} />
          </span>
        ) : null}
      </span>
      <Icon name={`dg-coin-${denomination.key}`} className="dg-purse-coin" />
    </label>
  );
}

/**
 * An empty pill of `chars` characters, laid out out of sight to be measured. It needs a coin:
 * the border's colour is drawn from it, and without one the whole border is dropped.
 */
function PillProbe({ chars }: { chars: number }): ReactNode {
  return (
    <span className="dg-purse-pill" data-coin="gp" style={{ "--dg-pill-chars": chars } as CSSProperties}>
      <span className="dg-purse-pill-well" />
      <Icon name="dg-coin-gp" className="dg-purse-coin" />
    </span>
  );
}

interface Room {
  /** The coin fields' width: the row less the buttons' columns. */
  available: number;
  gap: number;
  /** A pill's width with no characters, and what each character adds. */
  base: number;
  perChar: number;
}

/**
 * The room the pills have and what they measure, kept as the row is resized. Undefined until
 * measured, and where nothing can be (a static render), which lays every pill out on one row.
 * The probes are positioned out of the flow and the coin fields' column is sized by the grid,
 * not by the pills, so laying the pills out never changes what is measured.
 */
function useRoom(coins: RefObject<HTMLDivElement | null>): Room | undefined {
  const [room, setRoom] = useState<Room | undefined>();
  useLayoutEffect(() => {
    const el = coins.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = (): void => {
      const [none, ten] = Array.from(el.querySelectorAll<HTMLElement>(".dg-purse-probe > .dg-purse-pill"), (p) => p.getBoundingClientRect().width);
      if (none === undefined || ten === undefined) return;
      const next: Room = {
        available: el.clientWidth,
        gap: parseFloat(getComputedStyle(el).columnGap) || 0,
        base: none,
        perChar: (ten - none) / 10,
      };
      setRoom((was) =>
        was && was.available === next.available && was.gap === next.gap && was.base === next.base && was.perChar === next.perChar ? was : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [coins]);
  return room;
}

// ---------------------------------------------------------------------------
// Rolling numbers
// ---------------------------------------------------------------------------

/**
 * Where a number stands while it rolls to `target`: from wherever it had got to, for
 * `duration` or a time grown from the size of the change (`unit` is one step's worth in the
 * smallest coin). Without motion it is the target at once.
 */
function useRolling(target: number, unit = 1, duration?: number): number {
  const [shown, setShown] = useState(target);
  const at = useRef(target);
  at.current = shown;
  const asked = useRef(duration);
  asked.current = duration;

  useEffect(() => {
    const from = at.current;
    if (from === target) return;
    const ms = asked.current ?? reelDuration((target - from) * unit);
    if (!ms || prefersReducedMotion()) {
      setShown(target);
      return;
    }
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / ms);
      setShown(Math.round(from + (target - from) * rollEase(t)));
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
    // `unit` is a denomination's, which doesn't change under a pill.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  return shown;
}

/** A total, rolling: written by the notation rules at every step, its digits on reels. */
function RollingTotal({ value, duration, exact }: { value: number; duration?: number; exact?: boolean }): ReactNode {
  const shown = useRolling(value, 1, duration);
  const format = exact ? formatValue : formatTotal;
  return <Amount amount={format(shown)} plain={format(value).plain} fade={prefersReducedMotion() ? value : undefined} />;
}

/**
 * An amount in the sheet's notation: one denomination as digits and a coin icon, two or more
 * as digits with subscript letters. The plain text is what a screen reader hears.
 */
export function Amount({
  amount,
  plain,
  fade,
  still,
  sign,
}: {
  amount: FormattedAmount;
  plain?: string;
  fade?: number;
  /** Written digits, not wheels: a list of many amounts that never roll. */
  still?: boolean;
  /** Written before it in place of the amount's own minus: `+`, `⇄`. */
  sign?: string;
}): ReactNode {
  return (
    <span className="dg-amount" data-compound={amount.compound || undefined}>
      <span key={fade} className={fade === undefined ? "dg-amount-text" : "dg-amount-text is-fading"} aria-hidden="true">
        {amount.approx ? <span className="dg-amount-tilde">~</span> : null}
        {sign !== undefined ? <span className="dg-amount-minus">{sign}</span> : amount.negative ? <span className="dg-amount-minus">{MINUS}</span> : null}
        {amount.parts.map((part) => (
          <span key={part.denomination.key} className="dg-amount-part" data-coin={part.denomination.key}>
            {still ? part.digits : <Digits value={part.amount} />}
            {amount.compound ? (
              <span className="dg-amount-letter">{part.denomination.letter}</span>
            ) : (
              <Icon name={`dg-coin-${part.denomination.key}`} className="dg-amount-coin" />
            )}
          </span>
        ))}
      </span>
      <span className="dg-sr-only">{plain ?? amount.plain}</span>
    </span>
  );
}

const tenth = (n: number): number => ((n % 10) + 10) % 10;

/**
 * A whole number as a row of digit wheels, grouped as the notation groups it. Each column is
 * `Reel` turned to the number above it, so a roll turns the high columns a step at a time while
 * the low ones spin.
 */
function Digits({ value }: { value: number }): ReactNode {
  const written = groupDigits(value);
  const columns: ReactNode[] = [];
  let power = 0;
  for (let i = written.length - 1; i >= 0; i--) {
    const ch = written[i];
    if (ch >= "0" && ch <= "9") {
      columns.unshift(<Reel key={`d${power}`} className="dg-digit" value={Math.floor(Math.abs(value) / 10 ** power)} label={tenth} />);
      power += 1;
    } else columns.unshift(<span key={`g${power}`}>{ch}</span>);
  }
  return <span className="dg-digits">{columns}</span>;
}

/**
 * A label that changes by pushing the new text in from above and the old one out below:
 * ON HAND becoming RESULT and back.
 */
function PushLabel({ text }: { text: string }): ReactNode {
  const [labels, setLabels] = useState({ now: text, was: undefined as string | undefined, n: 0 });
  if (labels.now !== text) setLabels({ now: text, was: labels.now, n: labels.n + 1 });
  return (
    <span className="dg-push">
      <span key={`now${labels.n}`} className={labels.n ? "dg-push-in" : undefined}>
        {labels.now}
      </span>
      {labels.was !== undefined ? (
        <span key={`was${labels.n}`} className="dg-push-out" aria-hidden="true">
          {labels.was}
        </span>
      ) : null}
    </span>
  );
}
