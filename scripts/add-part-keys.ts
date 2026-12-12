/**
 * One-off: gives every modifier and equipment line in a source's JSON a `key`, derived by
 * `src/core/content/part-keys.ts`, in place. Hand-written content keeps its layout, so the key is
 * inserted as text — first in its object, on its own line in a multi-line object and inline in a
 * one-line one — rather than by re-serialising the file. A line that already has a key is left
 * alone, so running it twice changes nothing.
 *
 *   npx tsx scripts/add-part-keys.ts content/core content/srd
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assignKeys, isValidPartKey, KEY_BASES, keyedArrays } from "../src/core/content/part-keys";

/** A JSON parser that also says where each object's `{` is. */
function parseWithOffsets(src: string): { value: unknown; starts: WeakMap<object, number> } {
  const starts = new WeakMap<object, number>();
  let i = 0;
  const ws = (): void => {
    while (/\s/.test(src[i] ?? "")) i++;
  };
  const fail = (what: string): never => {
    throw new Error(`${what} at offset ${i}`);
  };
  const string = (): string => {
    const start = i;
    i++;
    while (src[i] !== '"') {
      if (i >= src.length) fail("unterminated string");
      i += src[i] === "\\" ? 2 : 1;
    }
    i++;
    return JSON.parse(src.slice(start, i)) as string;
  };
  const value = (): unknown => {
    ws();
    const c = src[i];
    if (c === "{") {
      const obj: Record<string, unknown> = {};
      starts.set(obj, i);
      i++;
      ws();
      if (src[i] === "}") return i++, obj;
      for (;;) {
        ws();
        if (src[i] !== '"') fail("expected a key");
        const k = string();
        ws();
        if (src[i++] !== ":") fail("expected :");
        obj[k] = value();
        ws();
        if (src[i] === ",") i++;
        else if (src[i] === "}") return i++, obj;
        else fail("expected , or }");
      }
    }
    if (c === "[") {
      const arr: unknown[] = [];
      i++;
      ws();
      if (src[i] === "]") return i++, arr;
      for (;;) {
        arr.push(value());
        ws();
        if (src[i] === ",") i++;
        else if (src[i] === "]") return i++, arr;
        else fail("expected , or ]");
      }
    }
    if (c === '"') return string();
    const m = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)/.exec(src.slice(i, i + 64));
    if (!m) fail("unexpected token");
    i += m![0].length;
    return JSON.parse(m![0]);
  };
  const v = value();
  ws();
  if (i !== src.length) fail("trailing content");
  return { value: v, starts };
}

/** The text that puts `"key": k` first in the object whose `{` is at `at`. */
function insertion(src: string, at: number, key: string): string {
  const pair = `"key": ${JSON.stringify(key)},`;
  const after = /^[ \t]*\r?\n([ \t]*)/.exec(src.slice(at + 1));
  if (after) return `\n${after[1]}${pair}`;
  return src[at + 1] === " " ? ` ${pair}` : `${pair} `;
}

function keyFile(file: string): number {
  const src = readFileSync(file, "utf8");
  const { value, starts } = parseWithOffsets(src);
  const elements = Array.isArray(value) ? value : [value];
  const edits: { at: number; text: string }[] = [];
  for (const el of elements)
    for (const { part, items } of keyedArrays(el)) {
      const objects = items.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x));
      const missing = objects.filter((x) => x.key === undefined);
      if (!missing.length) continue;
      const taken = objects.map((x) => x.key).filter(isValidPartKey);
      const keys = assignKeys(missing.map(KEY_BASES[part]), taken);
      missing.forEach((x, n) => {
        const at = starts.get(x)!;
        edits.push({ at, text: insertion(src, at, keys[n]) });
      });
    }
  if (!edits.length) return 0;
  let out = src;
  for (const { at, text } of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, at + 1) + text + out.slice(at + 1);
  JSON.parse(out);
  writeFileSync(file, out);
  return edits.length;
}

function walk(dir: string, files: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, files);
    else if (name.endsWith(".json")) files.push(p);
  }
  return files;
}

for (const root of process.argv.slice(2))
  for (const file of walk(root)) {
    const n = keyFile(file);
    if (n) console.log(`${file}: ${n} key${n === 1 ? "" : "s"}`);
  }
