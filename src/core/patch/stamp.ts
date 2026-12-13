/**
 * Stamping (docs/patches.md, "Stamping"): giving each op written without a `base` the one it
 * would be compared against, so a patch written by hand or by an LLM becomes staleness-aware.
 *
 * Two halves. `planStamp` decides, from the layer's report of an apply run with `hashBelow`,
 * what happens to each op: only an op that takes a base, has none, and was reached gets one.
 * An op that already has a base is never touched, stale or not; an orphan or an invalid op
 * is reported and left. `stampText` then writes the bases into the file's own text, so its
 * formatting and op order survive, and falls back to re-serialising only if it can't.
 */

import { canonicalJson } from "./hash";
import type { LayerReport, Patch, PatchOp } from "./types";

interface OpWhere {
  index: number;
  op: string;
  id?: string;
  path?: string;
}

export type StampOutcome = OpWhere &
  (
    | { outcome: "stamped"; base: string }
    /** Has a base, and it matches. */
    | { outcome: "current" }
    /** Has a base that no longer matches. Left as it is: re-basing is a person's review. */
    | { outcome: "stale"; expected: string; actual: string }
    | { outcome: "orphan"; message: string }
    | { outcome: "invalid"; message: string }
    /** `include` and `exclude` carry no base: they commute. */
    | { outcome: "commutes" }
  );

/** What stamping a layer would do to each of its ops, in op order. */
export function planStamp(patch: Patch, report: LayerReport | undefined): StampOutcome[] {
  const orphans = new Map((report?.orphans ?? []).map((o) => [o.index, o.message]));
  const invalid = new Map((report?.invalid ?? []).map((o) => [o.index, o.message]));
  const stale = new Map((report?.stale ?? []).map((o) => [o.index, o]));
  return patch.ops.map((raw, index): StampOutcome => {
    const op = (raw ?? {}) as Partial<PatchOp> & { path?: unknown; base?: unknown };
    const where: OpWhere = {
      index,
      op: String(op.op),
      ...(typeof op.id === "string" ? { id: op.id } : {}),
      ...(typeof op.path === "string" ? { path: op.path } : {}),
    };
    if (invalid.has(index)) return { ...where, outcome: "invalid", message: invalid.get(index)! };
    if (orphans.has(index)) return { ...where, outcome: "orphan", message: orphans.get(index)! };
    if (op.op === "include" || op.op === "exclude") return { ...where, outcome: "commutes" };
    if (op.base !== undefined) {
      const s = stale.get(index);
      return s ? { ...where, outcome: "stale", expected: s.expected, actual: s.actual } : { ...where, outcome: "current" };
    }
    const base = report?.below?.[index];
    return base
      ? { ...where, outcome: "stamped", base }
      : { ...where, outcome: "invalid", message: "wasn't reached when the patch was applied" };
  });
}

/** The bases to write, by op index. */
export function stampsOf(plan: readonly StampOutcome[]): Map<number, string> {
  return new Map(plan.flatMap((o) => (o.outcome === "stamped" ? [[o.index, o.base] as const] : [])));
}

/**
 * The patch file's text with `"base"` added to each op in `stamps`, placed after the op's
 * `path` (or its `id` when it has none) and spaced like that member. `preserved` is false
 * when the text couldn't be edited in place and was re-serialised instead.
 */
export function stampText(text: string, stamps: ReadonlyMap<number, string>): { text: string; preserved: boolean } {
  if (!stamps.size) return { text, preserved: true };
  const expected = withBases(JSON.parse(text) as Record<string, unknown>, stamps);
  try {
    const edited = editInPlace(text, stamps);
    if (edited !== undefined && canonicalJson(JSON.parse(edited)) === canonicalJson(expected)) return { text: edited, preserved: true };
  } catch {
    // Fall through to re-serialising.
  }
  return { text: `${JSON.stringify(expected, null, 2)}${text.endsWith("\n") ? "\n" : ""}`, preserved: false };
}

function withBases(file: Record<string, unknown>, stamps: ReadonlyMap<number, string>): Record<string, unknown> {
  const ops = (file.ops as Record<string, unknown>[]).map((op, i) => {
    const base = stamps.get(i);
    if (base === undefined) return op;
    const anchor = "path" in op ? "path" : "id";
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(op)) {
      out[k] = v;
      if (k === anchor) out.base = base;
    }
    return out;
  });
  return { ...file, ops };
}

function editInPlace(text: string, stamps: ReadonlyMap<number, string>): string | undefined {
  const root = new Scanner(text).document();
  if (root.type !== "object") return undefined;
  const ops = root.members.find((m) => m.key === "ops")?.value;
  if (ops?.type !== "array") return undefined;
  const inserts: { at: number; text: string }[] = [];
  for (const [index, base] of stamps) {
    const op = ops.items[index];
    if (op?.type !== "object") return undefined;
    const anchor = op.members.find((m) => m.key === "path") ?? op.members.find((m) => m.key === "id");
    if (!anchor) return undefined;
    let ws = anchor.keyStart;
    while (ws > 0 && /\s/.test(text[ws - 1])) ws--;
    const spacing = text.slice(ws, anchor.keyStart);
    const colon = text.slice(anchor.keyEnd, anchor.value.start);
    inserts.push({ at: anchor.value.end, text: `,${spacing}"base"${colon}${JSON.stringify(base)}` });
  }
  let out = text;
  for (const { at, text: insert } of inserts.sort((a, b) => b.at - a.at)) out = out.slice(0, at) + insert + out.slice(at);
  return out;
}

// ---------------------------------------------------------------------------
// A JSON scanner that keeps positions: just enough to find each op and its members.
// ---------------------------------------------------------------------------

interface Member {
  key: string;
  keyStart: number;
  keyEnd: number;
  value: Node;
}
type Node =
  | { type: "object"; start: number; end: number; members: Member[] }
  | { type: "array"; start: number; end: number; items: Node[] }
  | { type: "scalar"; start: number; end: number };

class Scanner {
  private pos = 0;
  constructor(private readonly text: string) {}

  document(): Node {
    const node = this.value();
    this.ws();
    if (this.pos !== this.text.length) throw new Error("trailing text");
    return node;
  }

  private ws(): void {
    while (this.pos < this.text.length && /\s/.test(this.text[this.pos])) this.pos++;
  }

  private expect(ch: string): void {
    if (this.text[this.pos] !== ch) throw new Error(`expected ${ch} at ${this.pos}`);
    this.pos++;
  }

  private value(): Node {
    this.ws();
    const start = this.pos;
    const ch = this.text[this.pos];
    if (ch === "{") {
      this.pos++;
      const members: Member[] = [];
      this.ws();
      if (this.text[this.pos] === "}") this.pos++;
      else
        for (;;) {
          this.ws();
          const keyStart = this.pos;
          this.string();
          const keyEnd = this.pos;
          const key = JSON.parse(this.text.slice(keyStart, keyEnd)) as string;
          this.ws();
          this.expect(":");
          members.push({ key, keyStart, keyEnd, value: this.value() });
          this.ws();
          if (this.text[this.pos] === ",") this.pos++;
          else {
            this.expect("}");
            break;
          }
        }
      return { type: "object", start, end: this.pos, members };
    }
    if (ch === "[") {
      this.pos++;
      const items: Node[] = [];
      this.ws();
      if (this.text[this.pos] === "]") this.pos++;
      else
        for (;;) {
          items.push(this.value());
          this.ws();
          if (this.text[this.pos] === ",") this.pos++;
          else {
            this.expect("]");
            break;
          }
        }
      return { type: "array", start, end: this.pos, items };
    }
    if (ch === '"') this.string();
    else {
      const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(this.text.slice(this.pos, this.pos + 64));
      if (!m) throw new Error(`unexpected ${ch} at ${this.pos}`);
      this.pos += m[0].length;
    }
    return { type: "scalar", start, end: this.pos };
  }

  private string(): void {
    this.expect('"');
    while (this.pos < this.text.length && this.text[this.pos] !== '"') this.pos += this.text[this.pos] === "\\" ? 2 : 1;
    this.expect('"');
  }
}
