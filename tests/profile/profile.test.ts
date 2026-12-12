import { describe, expect, it } from "vitest";
import {
  applyProfilePlan,
  buildProfile,
  parseProfile,
  planProfile,
  profilePatchPaths,
  serialiseProfile,
  slug,
  type ProfileCurrent,
  type ProfileIO,
  type SourcesFile,
  type TableProfile,
} from "../../src/core/profile";
import { parsePatch, type Patch } from "../../src/core/patch";
import { CHARACTER_FILTER_REPLACES, effectiveSources, layeredFilter } from "../../src/core/sources/scope";
import { flattenScope } from "../../src/core/profile/build";
import type { LocationRef, SourcesConfig } from "../../src/core/types";

const repo: LocationRef = { type: "github", location: "Dave/table-rules", pin: "v3", auth: { type: "token", secret: "dave-pat" } };
const srd: LocationRef = { type: "github", location: "Apollo-XIV/dragonglass-source-5e-srd-5.1", pin: "1.0.0" };
const homebrew: LocationRef = { type: "vault", location: "Rules/homebrew" };
const DAVE = "github:dave/table-rules#daves-table";
const SRD = "github:apollo-xiv/dragonglass-source-5e-srd-5.1#srd";
const HOME = "vault:Rules/homebrew#home";

const flanking: Patch = {
  format: "dragonglass-patch",
  schemaVersion: 1,
  name: "Flanking",
  ops: [{ op: "include", id: "srd:species:dwarf", path: "tags", values: ["stout"] }],
};
const slowDwarves: Patch = {
  format: "dragonglass-patch",
  schemaVersion: 1,
  name: "Slow dwarves",
  ops: [{ op: "set", id: "srd:species:dwarf", path: "speed", value: 20, base: "h:absent" }],
};
const untried: Patch = { format: "dragonglass-patch", schemaVersion: 1, name: "Untried", ops: [{ op: "delete", id: "srd:spell:wish" }] };

const vault: SourcesConfig = {
  locations: [repo, srd, homebrew],
  sources: [
    { source: DAVE, enabled: true, patches: { "patches/flanking.5epatch": true }, found: { dir: "", name: "Dave's table", isNew: true } },
    { source: SRD, enabled: true },
    { source: HOME, enabled: false },
  ],
  localPatches: [
    { path: "House/flanking.5epatch", enabled: true },
    { path: "Downloads/untried.5epatch", enabled: false },
    { path: "House/slow dwarves.5epatch", enabled: true },
  ],
  sourcebookFilter: { "source:phb": "include", "ruleset:2014": "include" },
};
const vaultFiles: Record<string, Patch> = {
  "House/flanking.5epatch": flanking,
  "Downloads/untried.5epatch": untried,
  "House/slow dwarves.5epatch": slowDwarves,
};

const EMPTY: SourcesConfig = { locations: [], sources: [], localPatches: [], sourcebookFilter: {} };

/** An in-memory vault: the files, the settings, and each character's `sources.5e`. */
function memory(config: SourcesConfig = EMPTY, files: Record<string, string> = {}) {
  const state = { config, files: { ...files }, characters: {} as Record<string, SourcesFile> };
  const io: ProfileIO = {
    exists: (path) => path in state.files,
    writeFile: (path, text) => {
      state.files[path] = text;
    },
    saveSettings: (c) => {
      state.config = c;
    },
    saveSourcesFile: (folder, file) => {
      state.characters[folder] = file;
    },
  };
  const current = (folder?: string): ProfileCurrent => ({
    vault: state.config,
    ...(folder ? { character: { folder, ...(state.characters[folder] ? { file: state.characters[folder] } : {}) } } : {}),
    patchFiles: Object.fromEntries(Object.entries(state.files).map(([p, t]) => [p, parsePatch(t).patch])),
  });
  return { state, io, current };
}

/** The local patches' contents, in order, by reading back what the io holds. */
function patchesIn(paths: string[], files: Record<string, string>): Patch[] {
  return paths.map((p) => parsePatch(files[p]!).patch!);
}

describe("the character's sourcebook filter (Q3)", () => {
  it("layers the same way in a profile as in the scope, through the one helper", () => {
    const file: SourcesFile = { kind: "sources", schemaVersion: 1, sourcebookFilter: { "source:phb": "exclude" } };
    const flat = flattenScope({ scope: "character", file, vault }).sourcebookFilter;
    expect(flat).toEqual(effectiveSources(vault, file).sourcebookFilter);
    expect(flat).toEqual(layeredFilter(vault.sourcebookFilter, file.sourcebookFilter, CHARACTER_FILTER_REPLACES));
    // The two readings Q3 chooses between; the scope and the profile follow whichever the constant picks.
    expect(layeredFilter(vault.sourcebookFilter, file.sourcebookFilter, true)).toEqual({ "source:phb": "exclude" });
    expect(layeredFilter(vault.sourcebookFilter, file.sourcebookFilter, false)).toEqual({ "source:phb": "exclude", "ruleset:2014": "include" });
    expect(flattenScope({ scope: "character", file: { kind: "sources", schemaVersion: 1 }, vault }).sourcebookFilter).toEqual(vault.sourcebookFilter);
  });
});

describe("buildProfile", () => {
  it("writes the vault's configuration with no auth and its enabled local patches embedded", () => {
    const profile = buildProfile({ scope: "vault", config: vault, patchFiles: vaultFiles }, { name: "Thursday Curse of Strahd" });
    expect(profile.format).toBe("dragonglass-table");
    expect(profile.locations).toEqual([{ type: "github", location: "Dave/table-rules", pin: "v3" }, srd, homebrew]);
    expect(JSON.stringify(profile)).not.toContain("auth");
    expect(JSON.stringify(profile)).not.toContain("dave-pat");
    expect(profile.sources[0]).toEqual({ source: DAVE, enabled: true, patches: { "patches/flanking.5epatch": true }, found: { dir: "", name: "Dave's table" } });
    expect(profile.patches).toEqual([
      { embedded: flanking, file: "flanking" },
      { embedded: slowDwarves, file: "slow dwarves" },
    ]);
    expect(profile.sourcebookFilter).toEqual(vault.sourcebookFilter);
  });

  it("carries disabled patches, marked off, only when asked", () => {
    const state = { scope: "vault" as const, config: vault, patchFiles: vaultFiles };
    expect(buildProfile(state, { name: "t", embed: "all" }).patches.map((p) => p.enabled)).toEqual([undefined, false, undefined]);
    expect(buildProfile(state, { name: "t", embed: ["Downloads/untried.5epatch"] }).patches).toEqual([
      { embedded: untried, enabled: false, file: "untried" },
    ]);
  });

  it("names the files the caller must read, and leaves out one it didn't supply", () => {
    expect(profilePatchPaths({ scope: "vault", config: vault }).map((e) => e.path)).toEqual(["House/flanking.5epatch", "House/slow dwarves.5epatch"]);
    const profile = buildProfile({ scope: "vault", config: vault, patchFiles: { "House/flanking.5epatch": flanking } }, { name: "t" });
    expect(profile.patches.map((p) => p.embedded)).toEqual([flanking]);
  });

  it("flattens a character over the vault: switched-off sources travel off, toggles travel on their entries", () => {
    const file: SourcesFile = {
      kind: "sources",
      schemaVersion: 1,
      locations: [{ type: "github", location: "dave/table-rules", pin: "v4" }],
      sources: [{ source: HOME, enabled: true }],
      disabled: [SRD],
      patchToggles: { [`${DAVE}/patches/flanking.5epatch`]: false, "Downloads/untried.5epatch": true },
      localPatches: [{ path: "Chars/Bree/mine.5epatch", enabled: true }],
    };
    const mine: Patch = { ...flanking, name: "Mine" };
    const profile = buildProfile(
      { scope: "character", file, vault, patchFiles: { ...vaultFiles, "Chars/Bree/mine.5epatch": mine } },
      { name: "Bree" },
    );
    expect(profile.locations[0]).toEqual({ type: "github", location: "dave/table-rules", pin: "v4" });
    expect(profile.sources.map((s) => [s.source, s.enabled])).toEqual([[HOME, true], [DAVE, true], [SRD, false]]);
    expect(profile.sources[1].patches).toEqual({ "patches/flanking.5epatch": false });
    expect(profile.patches.map((p) => p.embedded.name)).toEqual(["Flanking", "Untried", "Slow dwarves", "Mine"]);
    expect(profile.sourcebookFilter).toEqual(vault.sourcebookFilter);
  });
});

describe("parseProfile", () => {
  const good = () => buildProfile({ scope: "vault", config: vault, patchFiles: vaultFiles }, { name: "Thursday", description: "CoS" });

  it("reads back what serialiseProfile writes", () => {
    const profile = good();
    const parsed = parseProfile(serialiseProfile(profile));
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.profile).toEqual(profile);
  });

  it("refuses what isn't a profile", () => {
    expect(parseProfile("{nope").profile).toBeUndefined();
    expect(parseProfile("[]").profile).toBeUndefined();
    expect(parseProfile(JSON.stringify({ ...good(), format: "dragonglass-patch" })).diagnostics[0].path).toBe("format");
    const future = parseProfile(JSON.stringify({ ...good(), schemaVersion: 2 }));
    expect(future.profile).toBeUndefined();
    expect(future.diagnostics[0].message).toContain("newer");
  });

  it("degrades: drops broken entries, strips auth, keeps the rest", () => {
    const raw = {
      format: "dragonglass-table",
      schemaVersion: 1,
      locations: [{ type: "github", location: "a/b", pin: "v1", auth: { type: "oauth" } }, { type: "ftp", location: "x" }],
      sources: [{ source: "github:a/b#x", enabled: true }, { enabled: true }],
      patches: [{ embedded: flanking }, { embedded: { format: "nope" } }, {}],
      sourcebookFilter: { "ruleset:2014": "include", "source:phb": "maybe" },
    };
    const { profile, diagnostics } = parseProfile(JSON.stringify(raw));
    expect(profile).toBeDefined();
    expect(profile!.name).toBe("Untitled table");
    expect(profile!.locations).toEqual([{ type: "github", location: "a/b", pin: "v1" }]);
    expect(profile!.sources).toEqual([{ source: "github:a/b#x", enabled: true }]);
    expect(profile!.patches).toEqual([{ embedded: flanking }]);
    expect(profile!.sourcebookFilter).toEqual({ "ruleset:2014": "include" });
    const paths = diagnostics.map((d) => d.path);
    expect(paths).toEqual(
      expect.arrayContaining(["name", "locations[0].auth", "locations[1]", "sources[1]", "patches[1].embedded.format", "patches[1]", "patches[2]", "sourcebookFilter.source:phb"]),
    );
  });

  it("reports an embedded patch's own op problems under its path", () => {
    const raw = { ...good(), patches: [{ embedded: { ...flanking, ops: [{ op: "frobnicate", id: "x" }] } }] };
    const { profile, diagnostics } = parseProfile(JSON.stringify(raw));
    expect(profile!.patches).toHaveLength(1);
    expect(diagnostics.some((d) => d.path === "patches[0].embedded.ops[0]" && d.severity === "error")).toBe(true);
  });
});

describe("round trip", () => {
  it("vault: plan(build(x)) on an empty vault reproduces x minus auth, its local patches written and on", async () => {
    const profile = parseProfile(serialiseProfile(buildProfile({ scope: "vault", config: vault, patchFiles: vaultFiles }, { name: "Thursday Curse of Strahd" }))).profile!;
    const m = memory();
    const plan = planProfile(profile, "vault", m.current());
    expect(plan.locationsAdded).toHaveLength(3);
    const result = await applyProfilePlan(plan, m.io);
    expect(result).toEqual({ ok: true, written: plan.writes.map((w) => w.path), conflicts: [] });

    const { config, files } = m.state;
    expect(config.locations).toEqual(vault.locations.map(({ auth: _, ...l }) => l));
    expect(config.sources.map(({ found, ...e }) => ({ ...e, dir: found?.dir }))).toEqual(vault.sources.map(({ found, ...e }) => ({ ...e, dir: found?.dir })));
    expect(config.sourcebookFilter).toEqual(vault.sourcebookFilter);
    expect(config.localPatches).toEqual([
      { path: "Table profiles/thursday-curse-of-strahd/flanking.5epatch", enabled: true, readOnly: true },
      { path: "Table profiles/thursday-curse-of-strahd/slow-dwarves.5epatch", enabled: true, readOnly: true },
    ]);
    expect(patchesIn(config.localPatches.map((e) => e.path), files)).toEqual([flanking, slowDwarves]);
    // The effective configuration is the original's, local patch paths aside.
    const before = effectiveSources(vault);
    const after = effectiveSources(config);
    expect(after.sources.map((s) => [s.key, s.patchLayers])).toEqual(before.sources.map((s) => [s.key, s.patchLayers]));
    expect(after.localPatches).toHaveLength(before.localPatches.length);
  });

  it("character: the imported sources.5e gives the character what it saw, over an empty vault", async () => {
    const file: SourcesFile = {
      kind: "sources",
      schemaVersion: 1,
      sources: [{ source: HOME, enabled: true }],
      disabled: [SRD],
      patchToggles: { "House/flanking.5epatch": false },
      localPatches: [{ path: "Chars/Bree/mine.5epatch", enabled: true }],
      sourcebookFilter: { "ruleset:2024": "include" },
    };
    const mine: Patch = { ...untried, name: "Mine" };
    const profile = buildProfile({ scope: "character", file, vault, patchFiles: { ...vaultFiles, "Chars/Bree/mine.5epatch": mine } }, { name: "Bree" });
    const m = memory();
    const plan = planProfile(profile, "character", m.current("Chars/Ash"));
    await applyProfilePlan(plan, m.io);
    const imported = m.state.characters["Chars/Ash"]!;

    const before = effectiveSources(vault, file);
    const after = effectiveSources(EMPTY, imported);
    expect(after.locations).toEqual(before.locations.map(({ auth: _, ...l }) => l));
    expect(after.sources.map((s) => s.key)).toEqual(before.sources.map((s) => s.key));
    expect(after.sourcebookFilter).toEqual({ "ruleset:2024": "include" });
    expect(patchesIn(after.localPatches.map((e) => e.path), m.state.files)).toEqual([slowDwarves, mine]);
    expect(imported.localPatches!.every((e) => e.enabled)).toBe(true);
  });

  it("character: over the receiver's own vault, known locations aren't repeated and a vault patch is switched by toggle", () => {
    const profile = buildProfile({ scope: "vault", config: vault, patchFiles: vaultFiles }, { name: "T" });
    const receiver: SourcesConfig = { ...vault, localPatches: [{ path: "Table profiles/t/flanking.5epatch", enabled: false }] };
    const plan = planProfile(profile, "character", {
      vault: receiver,
      character: { folder: "Chars/Ash" },
      patchFiles: { "Table profiles/t/flanking.5epatch": flanking },
    });
    expect(plan.file.locations).toEqual([]);
    expect(plan.locationsAdded).toEqual([]);
    expect(plan.writes.map((w) => w.path)).toEqual(["Table profiles/t/slow-dwarves.5epatch"]);
    expect(plan.file.patchToggles).toEqual({ "Table profiles/t/flanking.5epatch": true });
    expect(plan.file.localPatches).toEqual([{ path: "Table profiles/t/slow-dwarves.5epatch", enabled: true, readOnly: true }]);
    expect(effectiveSources(receiver, plan.file).localPatches.map((e) => e.path)).toEqual([
      "Table profiles/t/flanking.5epatch",
      "Table profiles/t/slow-dwarves.5epatch",
    ]);
  });
});

describe("planProfile", () => {
  const profile = (over: Partial<TableProfile> = {}): TableProfile => ({
    format: "dragonglass-table",
    schemaVersion: 1,
    name: "Thursday",
    locations: [{ type: "github", location: "https://github.com/DAVE/table-rules", pin: "v4" }, srd],
    sources: [{ source: DAVE, enabled: true }],
    patches: [],
    ...over,
  });

  it("deduplicates locations by place, re-pinning to the profile's and keeping auth", () => {
    const plan = planProfile(profile(), "vault", { vault, patchFiles: {} });
    expect(plan.locationsAdded).toEqual([]);
    expect(plan.config.locations).toHaveLength(3);
    expect(plan.config.locations[0]).toEqual({ ...repo, pin: "v4" });
    expect(plan.pinsChanged).toEqual([{ location: repo, from: "v3", to: "v4" }]);
  });

  it("at character scope, re-pins a vault location by adding it to the character with the vault's auth", () => {
    const plan = planProfile(profile(), "character", { vault, character: { folder: "C" }, patchFiles: {} });
    expect(plan.file.locations).toEqual([{ type: "github", location: "https://github.com/DAVE/table-rules", pin: "v4", auth: repo.auth }]);
    expect(plan.locationsAdded).toEqual([]);
    expect(effectiveSources(vault, plan.file).locations[0].pin).toBe("v4");
  });

  it("puts the profile's sources first and keeps the rest, or switches them off with exclusive", () => {
    const kept = planProfile(profile(), "vault", { vault, patchFiles: {} });
    expect(kept.config.sources.map((s) => [s.source, s.enabled])).toEqual([[DAVE, true], [SRD, true], [HOME, false]]);
    expect(kept.config.sources[0].found).toEqual(vault.sources[0].found);
    const only = planProfile(profile(), "vault", { vault, patchFiles: {} }, { exclusive: true });
    expect(only.config.sources.map((s) => s.enabled)).toEqual([true, false, false]);
    const char = planProfile(profile(), "character", { vault, character: { folder: "C" }, patchFiles: {} }, { exclusive: true });
    expect(effectiveSources(vault, char.file).sources.map((s) => s.key)).toEqual([DAVE]);
  });

  it("leaves the filter alone when the profile has none", () => {
    expect(planProfile(profile(), "vault", { vault, patchFiles: {} }).config.sourcebookFilter).toEqual(vault.sourcebookFilter);
    expect(planProfile(profile({ sourcebookFilter: {} }), "vault", { vault, patchFiles: {} }).config.sourcebookFilter).toEqual({});
  });

  it("finds a free path next to a taken one", () => {
    const p = profile({ patches: [{ embedded: flanking, file: "Flanking!" }, { embedded: slowDwarves, file: "flanking" }, { embedded: untried }] });
    const plan = planProfile(p, "vault", { vault: EMPTY, patchFiles: { "Table profiles/thursday/flanking.5epatch": undefined } });
    expect(plan.writes.map((w) => w.path)).toEqual([
      "Table profiles/thursday/flanking-2.5epatch",
      "Table profiles/thursday/flanking-3.5epatch",
      "Table profiles/thursday/untried.5epatch",
    ]);
    const folder = planProfile(p, "vault", { vault: EMPTY, patchFiles: {} }, { folder: "Rules/Tables/" });
    expect(folder.writes[0].path).toBe("Rules/Tables/thursday/flanking.5epatch");
  });

  it("uses an identical patch already in the vault rather than writing another", () => {
    const p = profile({ patches: [{ embedded: flanking, file: "flanking" }] });
    const reordered = JSON.parse(JSON.stringify({ ops: flanking.ops, name: flanking.name, schemaVersion: 1, format: "dragonglass-patch" }));
    const plan = planProfile(p, "vault", { vault, patchFiles: { "Elsewhere/f.5epatch": reordered } });
    expect(plan.writes).toEqual([]);
    expect(plan.patches).toEqual([{ path: "Elsewhere/f.5epatch", enabled: true, index: 0 }]);
    expect(plan.config.localPatches.at(-1)).toEqual({ path: "Elsewhere/f.5epatch", enabled: true, readOnly: true });
  });

  it("is idempotent: importing the same profile twice changes nothing the second time", async () => {
    const built = buildProfile({ scope: "vault", config: vault, patchFiles: vaultFiles }, { name: "Thursday", embed: "all" });
    for (const scope of ["vault", "character"] as const) {
      const m = memory(vault, { "House/flanking.5epatch": JSON.stringify(flanking) });
      const folder = scope === "character" ? "Chars/Ash" : undefined;
      await applyProfilePlan(planProfile(built, scope, m.current(folder)), m.io);
      const once = JSON.parse(JSON.stringify(m.state));
      const again = planProfile(built, scope, m.current(folder));
      expect(again.writes).toEqual([]);
      expect(again.locationsAdded).toEqual([]);
      expect(again.pinsChanged).toEqual([]);
      await applyProfilePlan(again, m.io);
      expect(JSON.parse(JSON.stringify(m.state))).toEqual(once);
    }
  });

  it("imports a patch the profile carries off as off", () => {
    const plan = planProfile(profile({ patches: [{ embedded: untried, enabled: false }] }), "vault", { vault: EMPTY, patchFiles: {} });
    expect(plan.config.localPatches).toEqual([{ path: "Table profiles/thursday/untried.5epatch", enabled: false, readOnly: true }]);
  });
});

describe("applyProfilePlan", () => {
  it("does nothing when a planned path has been taken since", async () => {
    const p: TableProfile = { format: "dragonglass-table", schemaVersion: 1, name: "T", locations: [], sources: [], patches: [{ embedded: flanking }] };
    const m = memory();
    const plan = planProfile(p, "vault", m.current());
    m.state.files[plan.writes[0].path] = "{}";
    const result = await applyProfilePlan(plan, m.io);
    expect(result).toEqual({ ok: false, written: [], conflicts: [plan.writes[0].path] });
    expect(m.state.config).toBe(EMPTY);
  });
});

describe("slug", () => {
  it("lowercases, folds accents and joins runs with a hyphen", () => {
    expect(slug("Thursday: Curse of Strahd!", "x")).toBe("thursday-curse-of-strahd");
    expect(slug("Élan Vital", "x")).toBe("elan-vital");
    expect(slug("???", "fallback")).toBe("fallback");
  });
});
