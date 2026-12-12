/**
 * SourceManager against an in-memory vault and a fake GitHub: locations, discovery, loading
 * each discovered source, reconciliation after a re-read, private repos and the cache.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import * as obsidian from "obsidian";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync, strToU8 } from "fflate";
import {
  LOGIN_SECRET_ID,
  clearSessionLogin,
  forgetLogin,
  saveGithubToken,
  saveLogin,
  savedLoginExists,
  secretIdFor,
  sessionLoginToken,
  setSessionLogin,
  unlockLogin,
} from "../src/obsidian/github-auth";
import { WrongPasswordError } from "../src/obsidian/login-crypto";
import { SourceManager } from "../src/obsidian/sources";
import { ScopeIndexes } from "../src/obsidian/scope-index";
import { addLocation, reconcileRead } from "../src/obsidian/source-config";
import { describeLocationRef } from "../src/obsidian/settings";
import { effectiveSources, locationKey, parseLocationInput, sourceKey } from "../src/core/sources";
import type { LocationRef, SourcesConfig, SourcesFile } from "../src/core/types";
import { CACHE_PATH, MemoryAdapter, PLUGIN_DIR, feat, makeManager, manifest } from "./helpers-vault";

type Req = { url: string; headers?: Record<string, string> };

/**
 * A fake GitHub over repos keyed `owner/repo@pin`: the recursive tree, raw files, the contents
 * API, a repo's default branch and its tags. Paths are relative to the repo root.
 */
function fakeGithub(repos: Record<string, Record<string, string>>, options: { tags?: string[]; failOn?: string; delay?: number } = {}) {
  const calls: Req[] = [];
  let inFlight = 0;
  const stats = { peak: 0 };
  vi.spyOn(obsidian as { requestUrl: unknown }, "requestUrl" as never).mockImplementation((async (req: Req) => {
    calls.push(req);
    const url = req.url;
    const tree = /api\.github\.com\/repos\/([^/]+\/[^/]+)\/git\/trees\/([^?]+)\?recursive=1/.exec(url);
    if (tree) {
      const files = repos[`${tree[1]}@${decodeURIComponent(tree[2])}`];
      if (!files) return { status: 404, json: {}, text: "" };
      return { status: 200, json: { tree: Object.keys(files).map((path) => ({ path, type: "blob" })) }, text: "" };
    }
    const tags = /api\.github\.com\/repos\/([^/]+\/[^/]+)\/tags/.exec(url);
    if (tags) return { status: 200, json: (options.tags ?? []).map((name) => ({ name })), text: "" };
    const repo = /api\.github\.com\/repos\/([^/]+\/[^/]+)$/.exec(url);
    if (repo) return { status: 200, json: { default_branch: "main" }, text: "" };
    const raw = /raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/([^/]+)\/(.+)$/.exec(url);
    const contents = /api\.github\.com\/repos\/([^/]+\/[^/]+)\/contents\/(.+)\?ref=(.+)$/.exec(url);
    const [repoName, pin, path] = raw ? [raw[1], decodeURIComponent(raw[2]), raw[3]] : contents ? [contents[1], decodeURIComponent(contents[3]), decodeURIComponent(contents[2])] : [];
    inFlight++;
    stats.peak = Math.max(stats.peak, inFlight);
    if (options.delay) await new Promise((r) => setTimeout(r, options.delay));
    inFlight--;
    if (path === options.failOn) return { status: 500, json: {}, text: "" };
    const text = repoName ? repos[`${repoName}@${pin}`]?.[path!] : undefined;
    return text === undefined ? { status: 404, json: {}, text: "" } : { status: 200, json: {}, text };
  }) as never);
  return { calls, stats, trees: () => calls.filter((c) => c.url.includes("/git/trees/")) };
}

/** An index for a configuration, through the plugin's own scope builder. */
function scopes(manager: SourceManager, config: SourcesConfig, adapter?: MemoryAdapter): ScopeIndexes {
  return new ScopeIndexes({ sources: manager, config: () => config, readVaultFile: async (p) => adapter?.files.get(p) });
}

function config(locations: LocationRef[], sources: SourcesConfig["sources"] = []): SourcesConfig {
  return { locations, sources, localPatches: [], sourcebookFilter: {} };
}

/** A configuration with one location and every source it discovers enabled. */
async function enabledAll(manager: SourceManager, location: LocationRef): Promise<SourcesConfig> {
  const read = await manager.discover(location);
  const added = addLocation(config([]), location, read.sources);
  return { ...added, sources: added.sources.map((e) => ({ ...e, enabled: true })) };
}

const ALL = "Apollo-XIV/dragonglass-source-5e-all";
const ALL_REPO = {
  "README.md": "#",
  "srd/dragonglass.json": manifest("srd", { name: "SRD 5.1" }),
  "srd/content/feats.json": feat("srd"),
  "srd24/dragonglass.json": manifest("srd24", { name: "SRD 5.2" }),
  "srd24/content/feats.json": feat("srd24"),
  "srd24/content/more/extra.json": feat("srd24", "more"),
};

describe("adding a location by its repo URL alone", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("discovers every source in it with one listing, and offers them as toggles, all off", async () => {
    const gh = fakeGithub({ [`${ALL}@v1`]: ALL_REPO });
    const { manager } = await makeManager();
    const location = parseLocationInput(`https://github.com/${ALL}/tree/v1`)!;
    expect(location).toEqual({ type: "github", location: ALL, pin: "v1" });

    const read = await manager.discover(location);
    expect(read.error).toBeUndefined();
    expect(read.sources.map((s) => [s.id, s.dir, s.manifest.name])).toEqual([
      ["srd", "srd", "SRD 5.1"],
      ["srd24", "srd24", "SRD 5.2"],
    ]);
    // Discovery costs the tree and one read per manifest: no folder was typed anywhere.
    expect(gh.trees()).toHaveLength(1);
    expect(gh.calls.filter((c) => c.url.includes("raw.githubusercontent")).map((c) => c.url.split("/v1/")[1])).toEqual(["srd/dragonglass.json", "srd24/dragonglass.json"]);

    const vault = addLocation(config([]), location, read.sources);
    expect(vault.locations).toEqual([location]);
    expect(vault.sources).toEqual([
      { source: "github:apollo-xiv/dragonglass-source-5e-all#srd", enabled: false, found: { dir: "srd", name: "SRD 5.1" } },
      { source: "github:apollo-xiv/dragonglass-source-5e-all#srd24", enabled: false, found: { dir: "srd24", name: "SRD 5.2" } },
    ]);
    expect(describeLocationRef(location)).toBe(`GitHub ${ALL}@v1`);
  });

  it("enables the one source of a single-source repo", async () => {
    fakeGithub({ "me/one@v1": { "dragonglass.json": manifest("one"), "content/a.json": feat("one") } });
    const { manager } = await makeManager();
    const location: LocationRef = { type: "github", location: "me/one", pin: "v1" };
    const read = await manager.discover(location);
    expect(addLocation(config([]), location, read.sources).sources).toEqual([{ source: "github:me/one#one", enabled: true, found: { dir: "", name: "Source one" } }]);
  });

  it("names the location when it holds no sources", async () => {
    fakeGithub({ "me/empty@v1": { "README.md": "#", "source.json": "{}" } });
    const { manager } = await makeManager();
    const read = await manager.discover({ type: "github", location: "me/empty", pin: "v1" });
    expect(read.error).toBe("no Dragonglass sources found in me/empty@v1");
    expect(manager.locationStatus({ type: "github", location: "me/empty" })).toMatchObject({ state: "error", error: read.error });
  });

  it("loads each enabled source's own content, filed under its manifest id, with paths relative to its folder", async () => {
    const gh = fakeGithub({ [`${ALL}@v1`]: ALL_REPO });
    const { manager } = await makeManager();
    const location: LocationRef = { type: "github", location: ALL, pin: "v1" };
    const vault = await enabledAll(manager, location);
    const index = await scopes(manager, vault).indexFor();
    expect(index.get("srd:feat:lucky")).toBeDefined();
    expect(index.get("srd24:feat:more")).toBeDefined();
    const key = sourceKey(location, "srd24");
    expect(manager.statusFor(key)).toMatchObject({ state: "loaded", sourceId: "srd24", name: "SRD 5.2", elementCount: 2, found: { dir: "srd24" } });
    expect(index.origin("srd24:feat:more")).toMatchObject({ source: "srd24", file: "content/more/extra.json" });
    // Still one listing: the location is read once for both sources.
    expect(gh.trees()).toHaveLength(1);
    expect(manager.targetFor(key)).toMatchObject({ dir: "srd24", sourceId: "srd24", name: "SRD 5.2" });
  });
});

describe("re-reading a location", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("adds a source found for the first time off and new, marks a gone one missing, and loads that one as an error naming it", async () => {
    const repo: Record<string, string> = { ...ALL_REPO };
    fakeGithub({ [`${ALL}@main`]: repo });
    const { manager } = await makeManager();
    const location: LocationRef = { type: "github", location: ALL, pin: "main" };
    let vault = await enabledAll(manager, location);
    manager.onDiscovered((read) => {
      const out = reconcileRead(vault.locations, vault.sources, read.location, read.sources);
      if (out.changed) vault = { ...vault, sources: out.sources };
    });

    // Upstream moves on: srd24 goes, homebrew arrives.
    delete repo["srd24/dragonglass.json"];
    repo["homebrew/dragonglass.json"] = manifest("homebrew", { name: "Homebrew" });
    manager.invalidate();
    await scopes(manager, vault).indexFor();

    expect(vault.sources).toEqual([
      { source: "github:apollo-xiv/dragonglass-source-5e-all#srd", enabled: true, found: { dir: "srd", name: "SRD 5.1" } },
      { source: "github:apollo-xiv/dragonglass-source-5e-all#srd24", enabled: true, found: { dir: "srd24", name: "SRD 5.2", missing: true } },
      { source: "github:apollo-xiv/dragonglass-source-5e-all#homebrew", enabled: false, found: { dir: "homebrew", name: "Homebrew", isNew: true } },
    ]);
    const missing = manager.statusFor(sourceKey(location, "srd24"));
    expect(missing?.state).toBe("missing");
    expect(missing?.diagnostics[0].message).toContain('"SRD 5.2" is missing from');
    expect(manager.statusFor(sourceKey(location, "srd"))?.state).toBe("loaded");
  });

  it("keeps a source's identity when its folder moves", async () => {
    const repo: Record<string, string> = { "a/dragonglass.json": manifest("x"), "a/content/f.json": feat("x") };
    fakeGithub({ "me/r@main": repo });
    const { manager } = await makeManager();
    const location: LocationRef = { type: "github", location: "me/r", pin: "main" };
    let vault = await enabledAll(manager, location);
    manager.onDiscovered((read) => {
      vault = { ...vault, sources: reconcileRead(vault.locations, vault.sources, read.location, read.sources).sources };
    });
    delete repo["a/dragonglass.json"];
    delete repo["a/content/f.json"];
    repo["b/dragonglass.json"] = manifest("x");
    repo["b/content/f.json"] = feat("x");
    manager.invalidate();
    const index = await scopes(manager, vault).indexFor();
    expect(vault.sources).toEqual([{ source: "github:me/r#x", enabled: true, found: { dir: "b", name: "Source x" } }]);
    expect(index.get("x:feat:lucky")).toBeDefined();
  });
  it("reconciles each list only from a read at its own pin", async () => {
    const repoAt = (ids: string[]) => Object.fromEntries(ids.flatMap((id) => [[`${id}/dragonglass.json`, manifest(id)], [`${id}/content/f.json`, feat(id)]]));
    fakeGithub({ "me/repo@v2": repoAt(["a", "b"]), "me/repo@v1": repoAt(["a"]) });
    const { manager } = await makeManager();
    let vault = await enabledAll(manager, { type: "github", location: "me/repo", pin: "v2" });
    const v1: LocationRef = { type: "github", location: "me/repo", pin: "v1" };
    let character: Partial<SourcesFile> = addLocation({ locations: [], sources: [] }, v1, (await manager.discover(v1)).sources);
    const vaultBefore = vault.sources;
    const characterBefore = character.sources;
    manager.onDiscovered((read) => {
      vault = { ...vault, sources: reconcileRead(vault.locations, vault.sources, read.location, read.sources).sources };
      character = { ...character, sources: reconcileRead(character.locations ?? [], character.sources ?? [], read.location, read.sources).sources };
    });

    // Opening the character reads me/repo at v1, which has no B; the vault's B stays.
    manager.invalidate();
    const charIndex = await scopes(manager, vault).indexFor(character);
    expect(charIndex.get("a:feat:lucky")).toBeDefined();
    expect(charIndex.get("b:feat:lucky")).toBeUndefined();
    expect(vault.sources).toEqual(vaultBefore);
    expect(vault.sources.some((e) => e.found?.missing)).toBe(false);

    // And the vault's read at v2 adds nothing new to the character.
    const index = await scopes(manager, vault).indexFor();
    expect(index.get("b:feat:lucky")).toBeDefined();
    expect(character.sources).toEqual(characterBefore);
    expect(character.sources!.some((e) => e.found?.isNew)).toBe(false);
  });
});

describe("vault and path locations", () => {
  it("walks a vault folder for manifests, skipping dot-folders and node_modules, and limits the search depth", async () => {
    const { manager, adapter } = await makeManager();
    adapter.files.set("Rules/homebrew/dragonglass.json", manifest("hb"));
    adapter.files.set("Rules/homebrew/content/deep/a/b/c/d/e/f/g/feats.json", feat("hb"));
    adapter.files.set("Rules/.hidden/dragonglass.json", manifest("hidden"));
    adapter.files.set("Rules/node_modules/x/dragonglass.json", manifest("nm"));
    adapter.files.set("Rules/1/2/3/4/5/6/7/dragonglass.json", manifest("too-deep"));
    adapter.files.set("Rules/1/2/3/4/5/6/dragonglass.json", manifest("deep-enough"));
    const read = await manager.discover({ type: "vault", location: "Rules" });
    expect(read.sources.map((s) => s.id)).toEqual(["hb", "deep-enough"]);
    expect(adapter.lists.some((p) => p.includes(".hidden") || p.includes("node_modules"))).toBe(false);
    // Inside a found root the walk keeps going for the source's own content.
    expect(read.sources[0].files).toContain("content/deep/a/b/c/d/e/f/g/feats.json");
  });

  it("reads the whole vault when the location is its root", async () => {
    const { manager, adapter } = await makeManager();
    adapter.files.set("Homebrew/dragonglass.json", manifest("hb"));
    adapter.files.set("Homebrew/content/f.json", feat("hb"));
    const location: LocationRef = { type: "vault", location: "/" };
    const index = await scopes(manager, await enabledAll(manager, location)).indexFor();
    expect(index.get("hb:feat:lucky")).toBeDefined();
    expect(manager.statusFor("vault:/#hb")?.version).toMatch(/^sha256:/);
  });

  it("reads, lists, writes and creates relative to the source's discovered folder (vault)", async () => {
    const { manager, adapter } = await makeManager();
    adapter.files.set("Repo/srd24/dragonglass.json", manifest("srd24"));
    adapter.files.set("Repo/srd24/content/feats.json", feat("srd24"));
    const location: LocationRef = { type: "vault", location: "Repo" };
    await scopes(manager, await enabledAll(manager, location)).indexFor();
    const target = manager.targetFor("vault:Repo#srd24")!;
    expect(target).toMatchObject({ dir: "srd24", sourceId: "srd24" });
    expect(await manager.listFiles(target)).toEqual(["content/feats.json"]);
    expect(await manager.fileExists(target, "dragonglass.json")).toBe(true);
    expect(JSON.parse(await manager.readFile(target, "content/feats.json"))[0].id).toBe("srd24:feat:lucky");
    await manager.writeFile(target, "content/new.json", "[]");
    expect(adapter.files.has("Repo/srd24/content/new.json")).toBe(true);
    await manager.createSource({ location, dir: "mine" }, { id: "m", name: "Mine" });
    expect(JSON.parse(adapter.files.get("Repo/mine/dragonglass.json")!)).toEqual({ format: "dragonglass-source", schemaVersion: 2, id: "m", name: "Mine", sourcebooks: [] });
    await expect(manager.createSource({ location, dir: "mine" }, { id: "m" })).rejects.toThrow("already exists");
    await expect(manager.writeFile({ location: { type: "github", location: "a/b" }, dir: "" }, "x", "")).rejects.toThrow("read-only");
  });

  it("does the same for a path outside the vault", async () => {
    const { manager } = await makeManager();
    const root = mkdtempSync(join(tmpdir(), "dg-loc-"));
    const location: LocationRef = { type: "path", location: root };
    await manager.createSource({ location, dir: "srd24" }, { id: "srd24" });
    expect(existsSync(join(root, "srd24", "content"))).toBe(true);
    mkdirSync(join(root, ".git"));
    writeFileSync(join(root, ".git", "dragonglass.json"), manifest("git"));
    await manager.writeFile({ location, dir: "srd24" }, "content/feats.json", feat("srd24"));
    expect(readFileSync(join(root, "srd24", "content", "feats.json"), "utf8")).toBe(feat("srd24"));
    const vault = await enabledAll(manager, location);
    expect(vault.sources.map((s) => s.source)).toEqual([sourceKey(location, "srd24")]);
    await scopes(manager, vault).indexFor();
    expect(manager.statusFor(sourceKey(location, "srd24"))).toMatchObject({ state: "loaded", sourceId: "srd24", elementCount: 1 });
    expect(await manager.listFiles({ location, dir: "srd24" })).toEqual(["content/feats.json"]);
  });
});

describe("zip and url locations", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("reads a zip in the vault, stripping a single top folder, keyed by its content hash", async () => {
    const { manager, adapter } = await makeManager("all");
    adapter.binary.set(
      "Downloads/rules.zip",
      zipSync({
        "rules-1.0/a/dragonglass.json": strToU8(manifest("a")),
        "rules-1.0/a/content/f.json": strToU8(feat("a")),
        "rules-1.0/b/dragonglass.json": strToU8(manifest("b")),
      }),
    );
    const location: LocationRef = { type: "zip", location: "Downloads/rules.zip" };
    const read = await manager.discover(location);
    expect(read.sources.map((s) => [s.id, s.dir])).toEqual([
      ["a", "a"],
      ["b", "b"],
    ]);
    const index = await scopes(manager, await enabledAll(manager, location)).indexFor();
    expect(index.get("a:feat:lucky")).toBeDefined();
    const version = manager.statusFor("zip:Downloads/rules.zip#a")?.version;
    expect(version).toMatch(/^sha256:/);
    await vi.waitFor(() => expect(JSON.parse(adapter.files.get(CACHE_PATH) ?? "{}").sources?.map((s: { key: string }) => s.key)).toContain(`zip:Downloads/rules.zip#a@${version}`));
  });

  it("reads a URL as exactly one source, with no discovery", async () => {
    vi.spyOn(obsidian as { requestUrl: unknown }, "requestUrl" as never).mockImplementation((async () => ({
      status: 200,
      json: {},
      text: feat("u"),
    })) as never);
    const { manager } = await makeManager();
    const location: LocationRef = { type: "url", location: "https://example.com/share/My Feats.json" };
    const read = await manager.discover(location);
    expect(read.sources.map((s) => s.id)).toEqual(["my-feats"]);
    const index = await scopes(manager, await enabledAll(manager, location)).indexFor();
    expect(index.get("u:feat:lucky")).toBeDefined();
  });
});

describe("shipped patches", () => {
  beforeEach(() => vi.restoreAllMocks());

  const patch = (name: string, value: string) =>
    JSON.stringify({
      format: "dragonglass-patch",
      schemaVersion: 1,
      name,
      ops: [{ op: "set", id: "p:feat:lucky", path: "name", value }],
    });

  it("loads the source's enabled patches in manifest order, honouring default, locked and group, and a character's override", async () => {
    const { manager, adapter } = await makeManager();
    adapter.files.set(
      "P/dragonglass.json",
      manifest("p", {
        patches: [
          { file: "patches/errata.5epatch", name: "Errata", locked: true },
          { file: "patches/a.5epatch", name: "A", group: "g", default: false },
          { file: "patches/b.5epatch", name: "B", group: "g", default: false },
        ],
      }),
    );
    adapter.files.set("P/content/f.json", feat("p"));
    adapter.files.set("P/patches/errata.5epatch", patch("Errata", "Errata"));
    adapter.files.set("P/patches/a.5epatch", patch("A", "From A"));
    adapter.files.set("P/patches/b.5epatch", patch("B", "From B"));
    const location: LocationRef = { type: "vault", location: "P" };
    const vault = await enabledAll(manager, location);
    const built = scopes(manager, vault);

    expect((await built.indexFor()).get("p:feat:lucky")?.name).toBe("Errata");

    // The vault turns on A; a character prefers B, which switches A off for it alone.
    vault.sources[0].patches = { "patches/a.5epatch": true };
    expect((await built.indexFor()).get("p:feat:lucky")?.name).toBe("From A");
    const character: Partial<SourcesFile> = { patchToggles: { "vault:P#p/patches/b.5epatch": true } };
    expect((await built.indexFor(character)).get("p:feat:lucky")?.name).toBe("From B");
    expect((await built.indexFor()).get("p:feat:lucky")?.name).toBe("From A");
    // A character can't switch a locked patch off.
    const lockedOff: Partial<SourcesFile> = { patchToggles: { "vault:P#p/patches/errata.5epatch": false, "vault:P#p/patches/a.5epatch": false } };
    expect((await built.indexFor(lockedOff)).get("p:feat:lucky")?.name).toBe("Errata");
  });
});

describe("private GitHub locations", () => {
  const secrets = new Map<string, string>();
  const app = { secretStorage: { getSecret: (id: string) => secrets.get(id) ?? null, setSecret: (id: string, v: string) => secrets.set(id, v) } };
  const REPO = { "me/private@v1": { "dragonglass.json": manifest("p"), "content/a.json": feat("p", "a") } };
  let gh: ReturnType<typeof fakeGithub>;

  beforeEach(() => {
    vi.restoreAllMocks();
    secrets.clear();
    gh = fakeGithub(REPO);
  });

  const location = (auth: LocationRef["auth"], pin = "v1"): LocationRef => ({ type: "github", location: "me/private", pin, ...(auth ? { auth } : {}) });
  const vaultWith = (loc: LocationRef): SourcesConfig => config([loc], [{ source: sourceKey(loc, "p"), enabled: true }]);
  const KEY = "github:me/private#p";
  const build = (manager: SourceManager, loc: LocationRef) => scopes(manager, vaultWith(loc)).indexFor();

  it("sends the token to GitHub's API, and reads files through the contents API", async () => {
    const { manager } = await makeManager("smart", app);
    const auth = saveGithubToken(manager["app"], "me/private", " ghp_secret ");
    expect(auth).toEqual({ type: "token", secret: secretIdFor("me/private") });
    const index = await build(manager, location(auth));
    expect(index.get("p:feat:a")).toBeDefined();
    expect(gh.calls.every((c) => c.url.startsWith("https://api.github.com/"))).toBe(true);
    expect(gh.calls.every((c) => c.headers?.Authorization === "Bearer ghp_secret")).toBe(true);
  });

  it("replaces a token in place under the secret the location already names", async () => {
    const { manager } = await makeManager("none", app);
    const custom = { type: "token" as const, secret: "my-own-name" };
    expect(saveGithubToken(manager["app"], "me/private", "new", custom)).toEqual(custom);
    expect(secrets.get("my-own-name")).toBe("new");
    expect(secrets.has(secretIdFor("me/private"))).toBe(false);
  });

  it("sends nothing and uses raw.githubusercontent.com for a public repo", async () => {
    const { manager } = await makeManager("none", app);
    await build(manager, location(undefined));
    expect(gh.calls.some((c) => c.url.startsWith("https://raw.githubusercontent.com/"))).toBe(true);
    expect(gh.calls.every((c) => !c.headers?.Authorization)).toBe(true);
  });

  it("says so when the stored token is missing, and when Obsidian is too old to hold one", async () => {
    const { manager } = await makeManager("none", app);
    await build(manager, location({ type: "token", secret: "gone" }));
    expect(manager.statusFor(KEY)?.diagnostics[0].message).toMatch(/no token is stored/);
    const old = { vault: { adapter: new MemoryAdapter() } } as unknown as import("obsidian").App;
    expect(() => saveGithubToken(old, "me/private", "x")).toThrow(/Obsidian 1\.11\.4/);
  });

  describe("session login", () => {
    const login = { type: "oauth" as const };
    beforeEach(() => clearSessionLogin());

    it("fetches with the login, and caches the files even with caching off", async () => {
      setSessionLogin(" gho_login ");
      const { manager, adapter } = await makeManager("none", app);
      const index = await build(manager, location(login));
      expect(index.get("p:feat:a")).toBeDefined();
      expect(gh.calls.every((c) => c.headers?.Authorization === "Bearer gho_login")).toBe(true);
      await vi.waitFor(() => expect(adapter.files.get(CACHE_PATH)).toContain('"private":true'));
    });

    it("never writes the login anywhere", async () => {
      setSessionLogin("gho_login");
      const { manager, adapter } = await makeManager("smart", app);
      await build(manager, location(login));
      expect(secrets.size).toBe(0);
      for (const text of adapter.files.values()) expect(text).not.toContain("gho_login");
    });

    it("then loads from the cache with no login and no request, across a reload and a restart", async () => {
      setSessionLogin("gho_login");
      const { manager, adapter } = await makeManager("none", app);
      await build(manager, location(login));
      await vi.waitFor(() => expect(adapter.files.has(CACHE_PATH)).toBe(true));
      clearSessionLogin();
      gh.calls.length = 0;
      manager.invalidate();
      expect((await build(manager, location(login))).get("p:feat:a")).toBeDefined();
      expect(gh.calls).toHaveLength(0);
      expect(manager.statusFor(KEY)).toMatchObject({ state: "loaded", diagnostics: [] });
      expect(manager.statusFor(KEY)?.origin).toMatch(/sign in to check for updates/);

      const restarted = new SourceManager({ ...app, vault: { adapter } } as unknown as import("obsidian").App, PLUGIN_DIR, "none");
      expect((await build(restarted, location(login))).get("p:feat:a")).toBeDefined();
      expect(gh.calls).toHaveLength(0);
    });

    it("asks to sign in when there is no login and nothing cached", async () => {
      const { manager } = await makeManager("none", app);
      await build(manager, location(login));
      expect(manager.statusFor(KEY)?.state).toBe("error");
      expect(manager.statusFor(KEY)?.diagnostics[0].message).toMatch(/not signed in to GitHub/);
    });

    it("refreshes on request, and keeps the cached copy if that fails", async () => {
      setSessionLogin("gho_login");
      const { manager } = await makeManager("none", app);
      await build(manager, location(login));
      gh.calls.length = 0;

      manager.refresh(location(login));
      await build(manager, location(login));
      expect(gh.calls.length).toBeGreaterThan(0);

      clearSessionLogin();
      manager.refresh(location(login));
      const index = await build(manager, location(login));
      expect(index.get("p:feat:a")).toBeDefined();
      expect(manager.statusFor(KEY)?.state).toBe("cached");
      expect(manager.statusFor(KEY)?.diagnostics[0].message).toMatch(/not signed in/);
    });

    it("treats a changed pin as a miss, and drops the copy when the location is removed", async () => {
      setSessionLogin("gho_login");
      const { manager, adapter } = await makeManager("none", app);
      await build(manager, location(login));
      clearSessionLogin();
      manager.invalidate();
      await build(manager, location(login, "v2"));
      expect(manager.statusFor(KEY)?.diagnostics[0].message).toMatch(/not signed in/);

      manager.invalidate(locationKey(location(login)));
      await vi.waitFor(() => expect(JSON.parse(adapter.files.get(CACHE_PATH)!)).toEqual({ version: 2, sources: [], locations: [] }));
    });
  });

  describe("saved login", () => {
    const login = { type: "oauth" as const };
    beforeEach(() => clearSessionLogin());

    it("is stored sealed, unlocks with the password, and is gone when forgotten", async () => {
      const { manager } = await makeManager("none", app);
      const a = manager["app"];
      await saveLogin(a, "gho_login", "pw");
      expect(secrets.get(LOGIN_SECRET_ID)).not.toContain("gho_login");
      expect(savedLoginExists(a)).toBe(true);
      clearSessionLogin();
      expect(sessionLoginToken()).toBeUndefined();
      await expect(unlockLogin(a, "nope")).rejects.toBeInstanceOf(WrongPasswordError);
      await unlockLogin(a, "pw");
      expect(sessionLoginToken()).toBe("gho_login");
      forgetLogin(a);
      expect(sessionLoginToken()).toBeUndefined();
      expect(savedLoginExists(a)).toBe(false);
    });

    it("tells a cached source to enter the password, and a locked refresh says the same", async () => {
      const { manager } = await makeManager("none", app);
      await saveLogin(manager["app"], "gho_login", "pw");
      await build(manager, location(login));
      manager.invalidate();
      clearSessionLogin();
      await build(manager, location(login));
      expect(manager.statusFor(KEY)?.origin).toMatch(/enter password to check for updates/);

      manager.refresh(location(login));
      await build(manager, location(login));
      expect(manager.statusFor(KEY)?.diagnostics[0].message).toBe("enter your password to check for updates");
    });
  });
});

describe("the cache", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("keys a source on its key and pin, and serves a pinned copy without asking GitHub", async () => {
    const gh = fakeGithub({ "me/r@1.0.0": { "srd24/dragonglass.json": manifest("srd24"), "srd24/content/f.json": feat("srd24") } });
    const { manager, adapter } = await makeManager("all");
    const location: LocationRef = { type: "github", location: "me/r", pin: "1.0.0" };
    const vault = await enabledAll(manager, location);
    await scopes(manager, vault).indexFor();
    await vi.waitFor(() => expect(JSON.parse(adapter.files.get(CACHE_PATH) ?? "{}").sources?.[0]?.key).toBe("github:me/r#srd24@1.0.0"));
    expect(JSON.parse(adapter.files.get(CACHE_PATH)!).locations[0].key).toBe("github:me/r@1.0.0");

    gh.calls.length = 0;
    const restarted = new SourceManager({ vault: { adapter } } as unknown as import("obsidian").App, PLUGIN_DIR, "all");
    const index = await scopes(restarted, vault).indexFor();
    expect(index.get("srd24:feat:lucky")).toBeDefined();
    expect(gh.calls).toHaveLength(0);
  });

  it("drops a cache file from before locations", async () => {
    fakeGithub({});
    const { manager, adapter } = await makeManager("all");
    adapter.files.set(CACHE_PATH, JSON.stringify([{ key: "srd@v1#", fetchedAt: "then", manifest: { id: "srd" }, files: [] }]));
    await manager.discover({ type: "github", location: "me/none", pin: "v1" });
    expect(manager.statusList()).toEqual([]);
  });

  it("falls back to the cached copy when a read fails", async () => {
    const repo = { "dragonglass.json": manifest("s"), "content/f.json": feat("s") };
    fakeGithub({ "me/s@main": repo });
    const { manager } = await makeManager("all");
    const location: LocationRef = { type: "github", location: "me/s", pin: "main" };
    const vault = await enabledAll(manager, location);
    await scopes(manager, vault).indexFor();
    vi.restoreAllMocks();
    vi.spyOn(obsidian as { requestUrl: unknown }, "requestUrl" as never).mockImplementation((async () => ({ status: 500, json: {}, text: "" })) as never);
    manager.invalidate(sourceKey(location, "s"));
    // A branch pin is never trusted from the cache alone; the copy is only a fallback.
    expect((await scopes(manager, vault).indexFor()).get("s:feat:lucky")).toBeUndefined();
  });
});

describe("fetching a GitHub source", () => {
  const FILES = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`content/f${i}.json`, feat("s", `f${i}`)]));
  const REPO = { "me/repo@v1": { "dragonglass.json": manifest("s"), ...FILES } };
  const location: LocationRef = { type: "github", location: "me/repo", pin: "v1" };
  const KEY = "github:me/repo#s";
  const vault = config([location], [{ source: KEY, enabled: true }]);

  beforeEach(() => vi.restoreAllMocks());

  it("fetches files in parallel, but never more than the limit at once", async () => {
    const gh = fakeGithub(REPO, { delay: 2 });
    const { manager } = await makeManager();
    const index = await scopes(manager, vault).indexFor();
    expect(gh.stats.peak).toBeGreaterThan(1);
    expect(gh.stats.peak).toBeLessThanOrEqual(8);
    expect(manager.statusFor(KEY)).toMatchObject({ state: "loaded", elementCount: 30 });
    expect(index.get("s:feat:f29")).toBeDefined();
  });

  it("reports progress while loading, ending with the source loaded", async () => {
    fakeGithub(REPO, { delay: 1 });
    const { manager } = await makeManager();
    const seen: string[] = [];
    manager.onProgress(() => {
      const s = manager.statusFor(KEY);
      if (s) seen.push(s.state === "loading" ? `${s.progress?.done ?? "-"}/${s.progress?.total ?? "-"}` : s.state);
    });
    await scopes(manager, vault).indexFor();
    expect(seen).toContain("-/-");
    expect(seen).toContain("30/30");
    expect(seen.at(-1)).toBe("loaded");
  });

  it("marks the source as failed when one file fails", async () => {
    fakeGithub(REPO, { failOn: "content/f7.json" });
    const { manager } = await makeManager();
    await scopes(manager, vault).indexFor();
    expect(manager.statusFor(KEY)?.state).toBe("error");
    expect(manager.statusFor(KEY)?.diagnostics[0].message).toContain("500");
  });

  it("finds a newer release tag for the location's pin", async () => {
    fakeGithub(REPO, { tags: ["v0.9", "v1", "v1.2.0", "nightly"] });
    const { manager } = await makeManager();
    expect(await manager.latestTag(location)).toBe("v1.2.0");
    expect(await manager.latestTag({ ...location, pin: "abc" })).toBeUndefined();
  });
});

describe("export", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("pins a GitHub source by its tag with its key and folder, and a vault source by a content hash with neither key nor path", async () => {
    fakeGithub({ [`${ALL}@v1`]: ALL_REPO });
    const { manager, adapter } = await makeManager();
    const location: LocationRef = { type: "github", location: ALL, pin: "v1" };
    await scopes(manager, await enabledAll(manager, location)).indexFor();
    expect(await manager.exportRef("srd24")).toEqual({ ref: "v1", refType: "git", key: "github:apollo-xiv/dragonglass-source-5e-all#srd24", dir: "srd24" });

    adapter.files.set("Repo/dragonglass.json", manifest("r"));
    adapter.files.set("Repo/content/f.json", feat("r"));
    const local: LocationRef = { type: "vault", location: "Repo" };
    await scopes(manager, await enabledAll(manager, local)).indexFor();
    const ref = await manager.exportRef("r");
    expect(ref?.refType).toBe("hash");
    expect(ref?.ref).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(ref).not.toHaveProperty("key");
    expect(ref).not.toHaveProperty("dir");
  });
});

describe("the effective scope", () => {
  it("loads a character's own location first, and leaves out a vault source it switches off", async () => {
    const { manager, adapter } = await makeManager();
    adapter.files.set("A/dragonglass.json", manifest("a"));
    adapter.files.set("A/content/f.json", JSON.stringify([{ id: "x:feat:shared", kind: "feat", name: "From A", source: "a:book" }]));
    adapter.files.set("B/dragonglass.json", manifest("b"));
    adapter.files.set("B/content/f.json", JSON.stringify([{ id: "x:feat:shared", kind: "feat", name: "From B", source: "b:book" }]));
    const a: LocationRef = { type: "vault", location: "A" };
    const b: LocationRef = { type: "vault", location: "B" };
    const vault = config([a], [{ source: "vault:A#a", enabled: true }]);
    const built = scopes(manager, vault, adapter);
    expect((await built.indexFor()).get("x:feat:shared")?.name).toBe("From A");
    const character: Partial<SourcesFile> = { locations: [b], sources: [{ source: "vault:B#b", enabled: true }] };
    expect((await built.indexFor(character)).get("x:feat:shared")?.name).toBe("From B");
    const off: Partial<SourcesFile> = { disabled: ["vault:A#a"] };
    expect((await built.indexFor(off)).get("x:feat:shared")).toBeUndefined();
    expect(effectiveSources(vault, off).sources).toEqual([]);
  });

  it("loads a source whose location is not in scope as an error naming it", async () => {
    const { manager } = await makeManager();
    await scopes(manager, config([], [{ source: "vault:Gone#g", enabled: true, found: { dir: "", name: "Gone" } }])).indexFor();
    expect(manager.statusFor("vault:Gone#g")).toMatchObject({ state: "error" });
    expect(manager.statusFor("vault:Gone#g")?.diagnostics[0].message).toContain('"Gone" has no location');
  });
});
