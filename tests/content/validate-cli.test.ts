/** The filesystem loader's discovery and the validate CLI's patch checks, over fake source folders. */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { hashValue } from "../../src/core/patch";
import { diskSourceKey, loadLocationFromDisk } from "../../src/node/load-source";
import { validate } from "../../src/node/validate";

const REPO = join(__dirname, "..", "..");

function tree(files: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), "dg-validate-"));
  for (const [path, value] of Object.entries(files)) {
    const full = join(root, ...path.split("/"));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, typeof value === "string" ? value : JSON.stringify(value));
  }
  return root;
}

const manifest = (id: string, extra: Record<string, unknown> = {}) => ({ format: "dragonglass-source", schemaVersion: 2, id, name: `${id} name`, ...extra });
const content = (id: string) => [
  { id, kind: "sourcebook", name: `${id} book`, source: id, abbreviation: id.toUpperCase(), ruleset: "2014" },
  { id: `${id}:feat:alert`, kind: "feat", name: "Alert", source: id, text: "Always on guard." },
];
const patch = (ops: unknown[], name = "Fixes") => ({ format: "dragonglass-patch", schemaVersion: 1, name, ops });

async function run(...argv: string[]): Promise<{ code: number; out: string }> {
  let out = "";
  const code = await validate(argv, { stdout: (t) => (out += t), stderr: (t) => (out += t), cwd: REPO });
  return { code, out };
}

describe("loading a directory as a location", () => {
  it("discovers every source in it, skipping nested manifests and node_modules", async () => {
    const root = tree({
      "README.md": "hi",
      "srd/dragonglass.json": manifest("srd"),
      "srd/content/a.json": content("srd"),
      "srd/fixtures/dragonglass.json": manifest("fixture"),
      "srd24/dragonglass.json": manifest("srd24"),
      "srd24/content/a.json": content("srd24"),
      "node_modules/x/dragonglass.json": manifest("x"),
    });
    const { sources, dirs, discovery } = await loadLocationFromDisk(root);
    expect(sources.map((s) => [s.id, s.name, s.elements.length])).toEqual([
      ["srd", "srd name", 2],
      ["srd24", "srd24 name", 2],
    ]);
    expect(sources[0].key).toBe(diskSourceKey(root, "srd"));
    expect(sources[0].key).toMatch(/^path:\/.*#srd$/);
    expect(dirs.get(sources[1].key)).toBe("srd24");
    expect(discovery.diagnostics.map((d) => d.message).join("\n")).toContain("fixtures/dragonglass.json is inside the source");
  });

  it("reports a directory with no sources", async () => {
    const { code, out } = await run(tree({ "content/a.json": [] }));
    expect(code).toBe(1);
    expect(out).toMatch(/^error {2}\[missing-source\] .*no Dragonglass sources found/m);
  });
});

describe("validate with patches", () => {
  it("validates each of several sources and the combination, with codes on every line", async () => {
    const root = tree({
      "srd/dragonglass.json": manifest("srd"),
      "srd/content/a.json": content("srd"),
      "srd24/dragonglass.json": manifest("srd24"),
      // Fine together, broken alone: grants a feat only srd supplies.
      "srd24/content/a.json": [...content("srd24"), { id: "srd24:feat:x", kind: "feat", name: "X", source: "srd24", grants: ["srd:feat:alert"] }],
    });
    const { code, out } = await run(root, "--strict");
    expect(code).toBe(1);
    expect(out).toMatch(/^warn {3}\[unresolved-reference\] content\/a\.json · srd24:feat:x · grants: .*srd:feat:alert/m);
    expect(out.trim().split("\n").pop()).toMatch(/^\d+ elements · 0 errors · 1 warnings$/);
  });

  it("checks a --patch file: an orphan is a warning, which --strict fails", async () => {
    const root = tree({ "dragonglass.json": manifest("hb"), "content/a.json": content("hb") });
    const file = join(tree({ "fixes.5epatch": patch([{ op: "set", id: "hb:feat:gone", path: "name", value: "Gone", base: hashValue("Gone") }]) }), "fixes.5epatch");
    const loose = await run(root, "--patch", file);
    expect(loose.code).toBe(0);
    expect(loose.out).toContain(`warn   [orphan-op] local:${file} op 0 · hb:feat:gone · name: Fixes op 0 (set hb:feat:gone name): no enabled source supplies "hb:feat:gone"; kept, not applied`);
    expect((await run(root, "--patch", file, "--strict")).code).toBe(1);
  });

  it("applies a source's shipped patches, flags stale ops, and makes an orphan there an error under --strict", async () => {
    const root = tree({
      "dragonglass.json": manifest("hb", {
        patches: [
          { file: "patches/fixes.5epatch", name: "Fixes" },
          { file: "patches/optional.5epatch", name: "Optional", default: false },
        ],
      }),
      "content/a.json": content("hb"),
      "patches/fixes.5epatch": patch([
        { op: "set", id: "hb:feat:alert", path: "text", value: "Never surprised.", base: hashValue("Something else.") },
        { op: "set", id: "hb:feat:gone", path: "name", value: "Gone", base: hashValue("Gone") },
      ]),
      // Only checked because every shipped patch is: it is off by default.
      "patches/optional.5epatch": patch([{ op: "unset", id: "hb:feat:alert", path: "name", base: hashValue("Alert") }], "Optional"),
    });
    const { code, out } = await run(root, "--strict");
    expect(code).toBe(1);
    expect(out).toMatch(/^warn {3}\[stale-op\] .*patches\/fixes\.5epatch op 0 · hb:feat:alert · text: Fixes op 0/m);
    expect(out).toMatch(/^error {2}\[orphan-op\] .*patches\/fixes\.5epatch op 1 · hb:feat:gone · name:/m);
    expect(out).toMatch(/^error {2}\[invalid-patch\] .*patches\/optional\.5epatch op 0 · hb:feat:alert: .*unpatched element is used/m);
    expect(out).toMatch(/^note {3}.*patches\/optional\.5epatch: "Optional" is off by default/m);

    const loose = await run(root);
    expect(loose.out).toMatch(/^warn {3}\[orphan-op\]/m);

    const json = JSON.parse((await run(root, "--json")).out);
    expect(json.diagnostics.map((d: { code: string }) => d.code).sort()).toEqual(["invalid-patch", "orphan-op", "stale-op"]);
    expect(json.defaultOff).toEqual([expect.objectContaining({ name: "Optional" })]);
  });

  it("lays a --patch over the whole location only, so an op on one source's id is no orphan", async () => {
    const root = tree({
      "srd/dragonglass.json": manifest("srd"),
      "srd/content/a.json": content("srd"),
      "srd24/dragonglass.json": manifest("srd24"),
      "srd24/content/a.json": content("srd24"),
    });
    const file = join(tree({ "fixes.5epatch": patch([{ op: "set", id: "srd:feat:alert", path: "text", value: "Wary.", base: hashValue("Always on guard.") }]) }), "fixes.5epatch");
    const { code, out } = await run(root, "--patch", file, "--strict");
    expect(out).not.toContain("[orphan-op]");
    expect(out).not.toContain("[stale-op]");
    expect(code).toBe(0);
  });

  it("reports a malformed op once, naming its layer and op", async () => {
    const root = tree({ "dragonglass.json": manifest("hb"), "content/a.json": content("hb") });
    const file = join(tree({ "fixes.5epatch": patch([{ op: "frobnicate", id: "hb:feat:alert" }]) }), "fixes.5epatch");
    const { code, out } = await run(root, "--patch", file);
    expect(code).toBe(1);
    const lines = out.split("\n").filter((l) => l.includes("[invalid-patch]"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(new RegExp(`^error {2}\\[invalid-patch\\] local:.*fixes\\.5epatch op 0 · hb:feat:alert`));

    const shipped = tree({
      "dragonglass.json": manifest("hb", { patches: [{ file: "patches/fixes.5epatch", name: "Fixes" }] }),
      "content/a.json": content("hb"),
      "patches/fixes.5epatch": patch([{ op: "frobnicate", id: "hb:feat:alert" }]),
    });
    expect((await run(shipped)).out.split("\n").filter((l) => l.includes("[invalid-patch]"))).toHaveLength(1);
  });

  it("keeps passing the in-repo content", async () => {
    expect((await run("content/srd", "--strict")).code).toBe(0);
    expect((await run("content/core", "--strict")).code).toBe(0);
  });
});

describe("validate --stamp", () => {
  const source = (patches: unknown[] = []) => ({
    "dragonglass.json": manifest("hb", { patches }),
    "content/a.json": content("hb"),
  });
  // Written by hand: two-space indents, a one-line op, and an order of its own.
  const handWritten = `{
  "format": "dragonglass-patch",
  "schemaVersion": 1,
  "name": "House",
  "ops": [
    {
      "op": "set",
      "id": "hb:feat:alert",
      "path": "text",
      "value": "Never surprised."
    },
    { "op": "set", "id": "hb:feat:alert", "path": "name", "value": "Alert!", "base": "h:000000000000" },
    { "op": "delete", "id": "hb:feat:gone" },
    { "op": "include", "id": "hb:feat:alert", "path": "tags", "values": ["house"] },
    { "op": "put", "id": "hb:feat:new", "value": { "id": "hb:feat:new", "kind": "feat", "name": "New", "source": "hb" } }
  ]
}
`;

  it("stamps each op without a base, in place, and leaves a stale op and an orphan as they were", async () => {
    const root = tree(source());
    const file = join(tree({ "house.5epatch": handWritten }), "house.5epatch");
    const { code, out } = await run(root, "--stamp", file);
    expect(code).toBe(0);
    const after = readFileSync(file, "utf8");
    const ops = JSON.parse(after).ops;
    expect(ops[0].base).toBe(hashValue("Always on guard."));
    expect(ops[1].base).toBe("h:000000000000");
    expect(ops[2]).not.toHaveProperty("base");
    expect(ops[3]).not.toHaveProperty("base");
    expect(ops[4].base).toBe("h:absent");
    // Only the bases were added, each placed and spaced like the member it follows.
    expect(after).toBe(
      handWritten
        .replace(`"path": "text",\n`, `"path": "text",\n      "base": "${hashValue("Always on guard.")}",\n`)
        .replace(`"id": "hb:feat:new", "value"`, `"id": "hb:feat:new", "base": "h:absent", "value"`),
    );
    expect(out).toMatch(/^stamp {2}local:.*house\.5epatch op 0 · hb:feat:alert · text: h:[0-9a-f]{12}$/m);
    expect(out).toMatch(/^keep {3}local:.*op 1 · hb:feat:alert · name: has a base, written against h:000000000000/m);
    expect(out).toMatch(/^skip {3}local:.*op 2 · hb:feat:gone: orphaned, not stamped/m);
    expect(out).toMatch(/^stamped .*house\.5epatch: 2 stamped · 0 already based · 1 stale, kept · 1 orphaned · 0 invalid$/m);
    // Validation follows, over the stamped file.
    expect(out).toMatch(/^warn {3}\[stale-op\] .*op 1/m);
    expect(out).not.toContain("has no base");
  });

  it("is idempotent", async () => {
    const root = tree(source());
    const file = join(tree({ "house.5epatch": handWritten }), "house.5epatch");
    await run(root, "--stamp", file);
    const once = readFileSync(file, "utf8");
    const again = await run(root, "--stamp", file);
    expect(readFileSync(file, "utf8")).toBe(once);
    expect(again.out).toMatch(/: 0 stamped · 2 already based · 1 stale, kept · 1 orphaned/);
  });

  it("stamps against what the ops before it left, as applying compares", async () => {
    const root = tree(source());
    const file = join(tree({ "two.5epatch": patch([
      { op: "set", id: "hb:feat:alert", path: "text", value: "First." },
      { op: "set", id: "hb:feat:alert", path: "text", value: "Second." },
    ]) }), "two.5epatch");
    expect((await run(root, "--stamp", file, "--strict")).code).toBe(0);
    const ops = JSON.parse(readFileSync(file, "utf8")).ops;
    expect(ops.map((o: { base: string }) => o.base)).toEqual([hashValue("Always on guard."), hashValue("First.")]);
  });

  it("makes a stamped op report stale once the field under it changes", async () => {
    const root = tree(source());
    const file = join(tree({ "house.5epatch": patch([{ op: "set", id: "hb:feat:alert", path: "text", value: "Never surprised." }]) }), "house.5epatch");
    expect((await run(root, "--stamp", file, "--strict")).code).toBe(0);
    expect((await run(root, "--patch", file, "--strict")).code).toBe(0);
    writeFileSync(join(root, "content/a.json"), JSON.stringify([content("hb")[0], { ...content("hb")[1], text: "Rewritten upstream." }]));
    const { code, out } = await run(root, "--patch", file, "--strict");
    expect(code).toBe(1);
    expect(out).toMatch(/^warn {3}\[stale-op\] local:.*house\.5epatch op 0 · hb:feat:alert · text:/m);
  });

  it("stamps a source's shipped patches, each against the run that has it on, and leaves --patch files alone", async () => {
    const root = tree({
      ...source([
        { file: "patches/fixes.5epatch", name: "Fixes" },
        { file: "patches/optional.5epatch", name: "Optional", default: false },
      ]),
      "patches/fixes.5epatch": patch([{ op: "set", id: "hb:feat:alert", path: "text", value: "Fixed." }]),
      "patches/optional.5epatch": patch([{ op: "unset", id: "hb:feat:alert", path: "page" }, { op: "set", id: "hb:feat:alert", path: "text", value: "Optional." }]),
    });
    const local = join(tree({ "l.5epatch": patch([{ op: "set", id: "hb:feat:alert", path: "name", value: "L" }]) }), "l.5epatch");
    const { code, out } = await run(root, "--stamp", "--patch", local);
    expect(code).toBe(0);
    const read = (f: string) => JSON.parse(readFileSync(join(root, "patches", f), "utf8")).ops.map((o: { base?: string }) => o.base);
    expect(read("fixes.5epatch")).toEqual([hashValue("Always on guard.")]);
    // Off by default, so it was stamped over the defaults: Fixes' text is under it.
    expect(read("optional.5epatch")).toEqual(["h:absent", hashValue("Fixed.")]);
    expect(JSON.parse(readFileSync(local, "utf8")).ops[0]).not.toHaveProperty("base");
    expect(out).toMatch(/^stamped patches\/fixes\.5epatch: 1 stamped/m);
    expect(out).toMatch(/^stamped patches\/optional\.5epatch: 2 stamped/m);

    const json = JSON.parse((await run(root, "--stamp", "--json")).out);
    expect(json.stamp.map((s: { file: string; plan: { outcome: string }[] }) => [s.file, s.plan.map((o) => o.outcome)])).toEqual([
      ["patches/fixes.5epatch", ["current"]],
      ["patches/optional.5epatch", ["current", "current"]],
    ]);
  });
});
