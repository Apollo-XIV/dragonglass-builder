/**
 * The message log: every toast this character has shown, oldest first, with a
 * field at the bottom that rolls typed dice or leaves a note. Belongs to neither
 * layout: the narrow sheet opens it from above the rail, the desktop sheet from
 * its header, and both get this same overlay on the right.
 *
 * Nothing here writes to the log. A typed roll or a note is a toast like any
 * other, and `ToastHost` both records it and, while the log is open, holds it
 * back from the toast position so it arrives here instead.
 */

import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  characterVariables,
  describeRolled,
  evaluateRoll,
  simpleDiceParser,
  type DiceParser,
  type RolledExpression,
} from "../../core/roller";
import type { ToastLogEntry } from "../toast-log";
import { Icon } from "./components";
import { StoreContext, useToastLog } from "./context";
import { UI } from "./narrow/constants";
import { useHaptics, useShell } from "./narrow/platform";
import { ToastBody, useMessageLog, useToast, type ToastSpec } from "./narrow/toast";

/** The one parser the field uses; a fuller one replaces it here. */
const PARSER: DiceParser = simpleDiceParser;

/** Within this many pixels of the end, the list counts as following the newest entry. */
const FOLLOW_SLACK = 24;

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

export function MessageLog({ focusOnOpen = false }: { focusOnOpen?: boolean }): ReactNode {
  const { open, setOpen } = useMessageLog();
  // Stable, because closing is claimed from the back gesture for as long as the log is open.
  const close = useCallback(() => setOpen(false), [setOpen]);
  return open ? <MessageLogPane focusOnOpen={focusOnOpen} onClose={close} /> : null;
}

function MessageLogPane({ focusOnOpen, onClose }: { focusOnOpen: boolean; onClose: () => void }): ReactNode {
  const entries = useToastLog();
  const shell = useShell();
  const listRef = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  // What was already there when the log opened is shown still; only arrivals animate.
  const [firstNew] = useState(() => (entries.length ? entries[entries.length - 1].id + 1 : 0));

  // Opened at the newest entry, and kept there as entries arrive unless the
  // reader has scrolled up to look at something older.
  const newest = entries.length ? entries[entries.length - 1].id : -1;
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && following.current) list.scrollTop = list.scrollHeight;
  }, [newest]);

  // Back on a phone and Escape on a desktop close the log, as they close a sheet.
  useEffect(() => shell.claimBack(onClose), [shell, onClose]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="dg-msglog" role="dialog" aria-label="Message log">
      <header className="dg-msglog-head">
        <span className="dg-msglog-title">
          <Icon name="dg-message-log" />
          Log
        </span>
        <button type="button" className="dg-msglog-close" onClick={onClose}>
          <Icon name="x" />
          <span className="dg-sr-only">Close the log</span>
        </button>
      </header>
      <ol
        className="dg-msglog-list"
        ref={listRef}
        onScroll={(event) => {
          const list = event.currentTarget;
          following.current = list.scrollHeight - list.scrollTop - list.clientHeight <= FOLLOW_SLACK;
        }}
      >
        {entries.length ? (
          entries.map((entry) => <LogEntry key={entry.id} entry={entry} arriving={entry.id >= firstNew} />)
        ) : (
          <li className="dg-msglog-empty">Nothing yet. Roll something below, like d20+@prof, or write a note.</li>
        )}
      </ol>
      <RollField focusOnOpen={focusOnOpen} />
    </div>
  );
}

function LogEntry({ entry, arriving }: { entry: ToastLogEntry; arriving: boolean }): ReactNode {
  return (
    <li className={arriving ? "dg-msglog-entry is-arriving" : "dg-msglog-entry"}>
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

/**
 * The field: Enter rolls or notes, the field clears and keeps focus, so rolls
 * chain. A roll with a mistake in it stays in the field with the reason under it.
 */
function RollField({ focusOnOpen }: { focusOnOpen: boolean }): ReactNode {
  const store = useContext(StoreContext);
  const toast = useToast();
  const haptics = useHaptics();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | undefined>();
  const inputRef = useRef<HTMLInputElement>(null);

  // A phone keeps its keyboard down until asked: it would cover the log just opened.
  useEffect(() => {
    if (focusOnOpen) inputRef.current?.focus();
  }, [focusOnOpen]);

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
  };

  return (
    <div className="dg-msglog-field">
      {error ? (
        <p className="dg-msglog-error" role="alert">
          {error}
        </p>
      ) : null}
      <input
        ref={inputRef}
        className={error ? "dg-msglog-input is-invalid" : "dg-msglog-input"}
        value={text}
        placeholder="Roll 2d6+3, or write a note"
        aria-label="Roll or note"
        enterKeyHint="send"
        autoCapitalize="off"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          setText(event.currentTarget.value);
          setError(undefined);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            submit();
          }
        }}
      />
    </div>
  );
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
