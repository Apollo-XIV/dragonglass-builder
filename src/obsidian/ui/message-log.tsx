/**
 * The message log: every toast this character has shown, oldest first, with a
 * field at the bottom that rolls typed dice or leaves a note. Belongs to neither
 * layout: the narrow sheet opens it from under the rail, the desktop sheet from
 * its header. There is no panel: the page dims and the toasts stack over it where
 * toasts appear, with the field floating at the bottom. A tap on the dimmed page
 * closes it.
 *
 * Nothing here writes to the log. A typed roll or a note is a toast like any
 * other, and `ToastHost` both records it and, while the log is open, holds it
 * back from the toast position so it arrives here instead.
 */

import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  addDie,
  addVariable,
  characterVariableKeys,
  characterVariables,
  describeRolled,
  evaluateRoll,
  modeOf,
  simpleDiceParser,
  toggleMode,
  type DiceParser,
  type RolledExpression,
} from "../../core/roller";
import type { ToastLogEntry } from "../toast-log";
import { StoreContext, useToastLog } from "./context";
import { UI } from "./narrow/constants";
import { useBackClaim, useHaptics } from "./narrow/platform";
import { ToastBody, useMessageLog, useToast, type ToastSpec } from "./narrow/toast";

/** The one parser the field uses; a fuller one replaces it here. */
const PARSER: DiceParser = simpleDiceParser;

/** Opens and closes the log. Each layout gives it its own look. */
export function MessageLogButton({ className, children }: { className: string; children: ReactNode }): ReactNode {
  const log = useMessageLog();
  return (
    <button
      type="button"
      className={log.open ? `${className} is-open` : className}
      aria-expanded={log.open}
      onClick={() => log.setOpen(!log.open)}
    >
      {children}
    </button>
  );
}

/**
 * `rail` is the narrow layout's rail side: the stack narrows to clear it, and the
 * rail stays above the dimmed page, so its button closes the log again.
 */
export function MessageLog({ focusOnOpen = false, rail }: { focusOnOpen?: boolean; rail?: "left" | "right" }): ReactNode {
  const { open, setOpen } = useMessageLog();
  // Stable, because closing is claimed from the back gesture for as long as the log is open.
  const close = useCallback(() => setOpen(false), [setOpen]);
  return open ? <MessageLogPane focusOnOpen={focusOnOpen} rail={rail} onClose={close} /> : null;
}

function MessageLogPane({
  focusOnOpen,
  rail,
  onClose,
}: {
  focusOnOpen: boolean;
  rail?: "left" | "right";
  onClose: () => void;
}): ReactNode {
  const entries = useToastLog();
  // What was already there when the log opened is shown still; only arrivals animate.
  const [firstNew] = useState(() => (entries.length ? entries[entries.length - 1].id + 1 : 0));
  // Newest first, so an arrival drops in at the top the way a toast does. A reader
  // scrolled down to something older keeps their place: the browser's scroll
  // anchoring holds what they are looking at while the top grows.
  const newestFirst = useMemo(() => [...entries].reverse(), [entries]);
  const listRef = useRef<HTMLOListElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useSlideDown(listRef, newestFirst.length ? newestFirst[0].id : -1);

  // Back on a phone and Escape on a desktop close the log, as they close a sheet.
  // The claim is let go while the field has focus, which it could not keep otherwise.
  const typing = useBackClaim(paneRef, onClose);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    // Named by hidden text, not aria-label, which Obsidian shows as a tooltip over the keys.
    <div ref={paneRef} className={typing ? "dg-msglog is-typing" : "dg-msglog"} role="dialog" aria-labelledby={titleId} data-rail={rail}>
      <span id={titleId} className="dg-sr-only">
        Message log
      </span>
      <div className="dg-msglog-scrim" onClick={onClose} />
      {/* Clicks between the cards land on the list itself, and close like the scrim. */}
      <ol
        className="dg-msglog-list"
        ref={listRef}
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        {newestFirst.length ? (
          newestFirst.map((entry) => <LogEntry key={entry.id} entry={entry} arriving={entry.id >= firstNew} />)
        ) : (
          <li className="dg-msglog-empty">Nothing yet. Roll something below, like d20+@prof, or write a note.</li>
        )}
      </ol>
      <RollField focusOnOpen={focusOnOpen} />
    </div>
  );
}

/** How long the older entries take to slide down out of an arrival's way: the toast's own drop. */
const SLIDE_MS = 160;

/**
 * When an entry arrives at the top, the ones already there slide down to make room
 * rather than jumping (FLIP: each is put back where it was drawn, then let go). Where
 * they are is measured against the list's scroll, so a reader scrolled down — whom
 * scroll anchoring keeps still — sees nothing move.
 */
function useSlideDown(listRef: RefObject<HTMLOListElement | null>, newest: number): void {
  // Each entry's offset in the list when last drawn, and the list's scroll then.
  // Scroll events arrive after layout, so `scrolled` still holds the scroll from
  // before an arrival when the layout effect below runs, anchoring's adjustment not
  // yet among them.
  const drawn = useRef(new Map<string, number>());
  const scrolled = useRef(0);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const onScroll = (): void => void (scrolled.current = list.scrollTop);
    list.addEventListener("scroll", onScroll, { passive: true });
    return () => list.removeEventListener("scroll", onScroll);
  }, [listRef]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const items = Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-id]"));
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    for (const el of items) {
      const was = drawn.current.get(el.dataset.id!);
      if (was === undefined || reduced) continue;
      const delta = was - scrolled.current - (el.offsetTop - list.scrollTop);
      if (Math.abs(delta) < 1) continue;
      el.animate([{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }], {
        duration: SLIDE_MS,
        easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
      });
    }
    drawn.current = new Map(items.map((el) => [el.dataset.id!, el.offsetTop]));
    scrolled.current = list.scrollTop;
  }, [listRef, newest]);
}

function LogEntry({ entry, arriving }: { entry: ToastLogEntry; arriving: boolean }): ReactNode {
  return (
    <li className={arriving ? "dg-msglog-entry is-arriving" : "dg-msglog-entry"} data-id={entry.id}>
      <div className="dg-toast">
        <ToastBody spec={entry.spec} />
      </div>
      <time className="dg-msglog-time" dateTime={new Date(entry.at).toISOString()}>
        {clock(entry.at)}
      </time>
    </li>
  );
}

/** Local time as HH:MM. */
export function clock(at: number): string {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** The dice the keys offer, smallest first. */
const DICE = [4, 6, 8, 10, 12, 20, 100];

/**
 * The field: Enter rolls or notes, the field clears and keeps focus, so rolls
 * chain. A roll with a mistake in it stays in the field with the reason under it.
 * Under it are keys that build a roll without the keyboard: dice, adv and dis,
 * and @, which swaps the dice for the character's variables.
 */
function RollField({ focusOnOpen }: { focusOnOpen: boolean }): ReactNode {
  const store = useContext(StoreContext);
  const toast = useToast();
  const haptics = useHaptics();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [variables, setVariables] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const labelId = useId();

  // A phone keeps its keyboard down until asked: it would cover the log just opened.
  useEffect(() => {
    if (focusOnOpen) inputRef.current?.focus();
  }, [focusOnOpen]);

  // A key leaves the caret at the end of what it wrote, where typing carries on.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (input && document.activeElement === input) input.setSelectionRange(text.length, text.length);
  }, [text]);

  const edit = (next: string): void => {
    setText(next);
    setError(undefined);
  };

  const submit = (): void => {
    const outcome = submitLine(text, PARSER, store?.resolved);
    if (outcome.kind === "ignore") return;
    if (outcome.kind === "error") {
      setError(outcome.message);
      return;
    }
    if (outcome.kind === "roll") haptics.buzz(UI.rollHaptic);
    toast.show(outcome.toast);
    setText("");
    setError(undefined);
    setVariables(false);
  };

  const mode = modeOf(text);
  return (
    <div className="dg-msglog-field">
      {error ? (
        <p className="dg-msglog-error" role="alert">
          {error}
        </p>
      ) : null}
      <span id={labelId} className="dg-sr-only">
        Roll or note
      </span>
      <input
        ref={inputRef}
        className={error ? "dg-msglog-input is-invalid" : "dg-msglog-input"}
        value={text}
        placeholder="Roll 2d6+3, or write a note"
        aria-labelledby={labelId}
        enterKeyHint="send"
        autoCapitalize="off"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => edit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            submit();
          }
        }}
      />
      <div className="dg-msglog-keys">
        {variables
          ? characterVariableKeys(store?.resolved).map((variable) => (
              <Key key={variable.name} onPress={() => edit(addVariable(text, variable.name))}>
                @{variable.name}
                {variable.value !== undefined ? <small>{signed(variable.value)}</small> : null}
              </Key>
            ))
          : DICE.map((sides) => (
              <Key key={sides} onPress={() => edit(addDie(text, sides))}>
                d{sides}
              </Key>
            ))}
        {variables ? null : (
          <>
            <Key on={mode === "adv"} onPress={() => edit(toggleMode(text, "adv"))}>
              adv
            </Key>
            <Key on={mode === "dis"} onPress={() => edit(toggleMode(text, "dis"))}>
              dis
            </Key>
          </>
        )}
        <Key className="is-at" on={variables} label="Variables" onPress={() => setVariables(!variables)}>
          @
        </Key>
        <Key className="is-roll" disabled={!text.trim()} onPress={submit}>
          Roll
        </Key>
      </div>
    </div>
  );
}

/**
 * One key. Pressing it never takes focus from the field: on a desktop typing
 * carries on after a click, and on a phone the keyboard stays where it was,
 * down if the keys are being used instead of it.
 */
function Key({
  on,
  label,
  className,
  disabled,
  onPress,
  children,
}: {
  on?: boolean;
  label?: string;
  className?: string;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}): ReactNode {
  const classes = ["dg-msglog-key", className, on ? "is-on" : undefined].filter(Boolean).join(" ");
  return (
    <button
      type="button"
      className={classes}
      aria-pressed={on}
      disabled={disabled}
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
    >
      {label ? <span className="dg-sr-only">{label}</span> : null}
      <span className="dg-msglog-key-face" aria-hidden={label ? true : undefined}>
        {children}
      </span>
    </button>
  );
}

function signed(value: number): string {
  return value < 0 ? `−${-value}` : `+${value}`;
}

export type SubmitOutcome =
  | { kind: "ignore" }
  | { kind: "error"; message: string }
  | { kind: "roll" | "note"; toast: ToastSpec };

/** What a line typed into the field becomes: a roll, a note, a mistake, or nothing. */
export function submitLine(
  text: string,
  parser: DiceParser,
  character: Parameters<typeof characterVariables>[0],
  rng?: () => number,
): SubmitOutcome {
  const line = text.trim();
  if (!line) return { kind: "ignore" };
  const parsed = parser.parse(line);
  if (!parsed.ok) {
    if (parsed.kind === "invalid-roll") return { kind: "error", message: parsed.message };
    return { kind: "note", toast: { label: "Note", detail: line } };
  }
  const result = evaluateRoll(parsed.expr, { variables: characterVariables(character), rng });
  if (!result.ok) return { kind: "error", message: result.message };
  return { kind: "roll", toast: rollToast(result.roll) };
}

/** The same shape the sheet's own roll buttons toast: label, dice, total, natural tag. */
export function rollToast(roll: RolledExpression): ToastSpec {
  return {
    label: roll.source,
    detail: describeRolled(roll),
    total: roll.total,
    tag:
      roll.natural === 20
        ? { text: "nat 20", tone: "crit" }
        : roll.natural === 1
          ? { text: "nat 1", tone: "fumble" }
          : undefined,
  };
}
