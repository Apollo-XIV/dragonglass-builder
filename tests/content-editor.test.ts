/**
 * Writing homebrew back into a vault source: new entries, edits in place, removal,
 * and scaffolding a brand-new source from scratch.
 */

import { describe, expect, it } from "vitest";
import { SourceManager } from "../src/obsidian/sources";
import { createSource, defaultFileFor, removeElement, upsertElement, type WriteTarget } from "../src/obsidian/content-editor";
import type { Element } from "../src/core/types";

/** A vault adapter backed by a plain map; folders are implicit in path prefixes. */
class MemoryAdapter {
  files = new Map<string, string>();

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || [...this.files.keys()].some((f) => f.startsWith(`${path}/`));
  }
  async read(path: string): Promise<string> {
    const text = this.files.get(path);
    if (text === undefined) throw new Error(`ENOENT ${path}`);
    return text;
  }
  async write(path: string, text: string): Promise<void> {
    this.files.set(path, text);
  }
  async mkdir(_path: string): Promise<void> {
    // Folders are implicit in this stub; nothing to create.
  }
  async list(path: string): Promise<{ files: string[]; folders: string[] }> {
    const files = [...this.files.keys()].filter((f) => f.startsWith(`${path}/`));
    return { files, folders: [] };
  }
}

function makeManager(): { manager: SourceManager; adapter: MemoryAdapter } {
  const adapter = new MemoryAdapter();
  const app = { vault: { adapter } } as unknown as import("obsidian").App;
  return { manager: new SourceManager(app, ".obsidian/plugins/dragonglass", "none"), adapter };
}

// A source found in the `homebrew` folder of a vault location: paths are relative to that folder.
const ref: WriteTarget = { location: { type: "vault", location: "Sources" }, dir: "homebrew", name: "Homebrew" };

const feat: Element = { id: "homebrew:feat:lucky-break", kind: "feat", name: "Lucky Break", source: "homebrew:book" };

describe("defaultFileFor", () => {
  it("pluralises a kind that doesn't already end in s", () => {
    expect(defaultFileFor("feat")).toBe("content/feats.json");
    expect(defaultFileFor("species")).toBe("content/species.json");
  });
});

describe("upsertElement", () => {
  it("creates the default file for a brand-new element", async () => {
    const { manager, adapter } = makeManager();
    const { file } = await upsertElement(manager, ref, feat);
    expect(file).toBe("content/feats.json");
    expect(JSON.parse(adapter.files.get("Sources/homebrew/content/feats.json")!)).toEqual([feat]);
  });

  it("appends to an existing file rather than overwriting it", async () => {
    const { manager, adapter } = makeManager();
    adapter.files.set(
      "Sources/homebrew/content/feats.json",
      JSON.stringify([{ id: "homebrew:feat:other", kind: "feat", name: "Other", source: "homebrew:book" }]),
    );
    await upsertElement(manager, ref, feat);
    const written = JSON.parse(adapter.files.get("Sources/homebrew/content/feats.json")!);
    expect(written).toHaveLength(2);
    expect(written.map((e: Element) => e.id)).toEqual(["homebrew:feat:other", "homebrew:feat:lucky-break"]);
  });

  it("edits an element in place at its known file, leaving siblings untouched", async () => {
    const { manager, adapter } = makeManager();
    const sibling = { id: "homebrew:feat:other", kind: "feat", name: "Other", source: "homebrew:book" };
    adapter.files.set("Sources/homebrew/content/feats.json", JSON.stringify([feat, sibling]));
    const edited = { ...feat, name: "Lucky Break (Revised)" };
    await upsertElement(manager, ref, edited, { file: "content/feats.json" });
    const written = JSON.parse(adapter.files.get("Sources/homebrew/content/feats.json")!);
    expect(written).toEqual([edited, sibling]);
  });

  it("relocates an element whose id changed, via previousId", async () => {
    const { manager, adapter } = makeManager();
    adapter.files.set("Sources/homebrew/content/feats.json", JSON.stringify([feat]));
    const renamed = { ...feat, id: "homebrew:feat:lucky-break-2" };
    await upsertElement(manager, ref, renamed, { file: "content/feats.json", previousId: feat.id });
    const written = JSON.parse(adapter.files.get("Sources/homebrew/content/feats.json")!);
    expect(written).toEqual([renamed]);
  });
});

describe("removeElement", () => {
  it("drops the element and keeps the rest of the file", async () => {
    const { manager, adapter } = makeManager();
    const sibling = { id: "homebrew:feat:other", kind: "feat", name: "Other", source: "homebrew:book" };
    adapter.files.set("Sources/homebrew/content/feats.json", JSON.stringify([feat, sibling]));
    await removeElement(manager, ref, feat.id, "content/feats.json");
    expect(JSON.parse(adapter.files.get("Sources/homebrew/content/feats.json")!)).toEqual([sibling]);
  });
});

describe("createSource", () => {
  it("scaffolds dragonglass.json and an empty content folder, as a location of its own", async () => {
    const { manager, adapter } = makeManager();
    const created = await createSource(manager, {
      type: "vault",
      location: "Sources/new-homebrew",
      id: "new-homebrew",
      name: "My Homebrew",
    });
    expect(created.location).toEqual({ type: "vault", location: "Sources/new-homebrew" });
    expect(created.entry).toEqual({ source: "vault:Sources/new-homebrew#new-homebrew", enabled: true, found: { dir: "", name: "My Homebrew" } });
    expect(created.target).toMatchObject({ key: "vault:Sources/new-homebrew#new-homebrew", dir: "", sourceId: "new-homebrew", name: "My Homebrew" });
    expect(JSON.parse(adapter.files.get("Sources/new-homebrew/dragonglass.json")!)).toEqual({
      format: "dragonglass-source",
      schemaVersion: 2,
      id: "new-homebrew",
      name: "My Homebrew",
      sourcebooks: [],
    });
    expect(adapter.files.has("Sources/new-homebrew/content/sourcebook.json")).toBe(false);
    await expect(createSource(manager, { type: "vault", location: "Sources/new-homebrew", id: "again" })).rejects.toThrow("already exists");
  });

  it("writes the source's first sourcebook beside it, listed in the manifest", async () => {
    const { manager, adapter } = makeManager();
    await createSource(manager, {
      type: "vault",
      location: "Dragonglass/Sources/greyhawk",
      id: "greyhawk",
      name: "Greyhawk Homebrew",
      description: "Our campaign's rules",
      book: { name: "Greyhawk Homebrew", abbreviation: "GH", ruleset: "2024", category: "homebrew", version: " ", license: "CC-BY-4.0" },
    });
    expect(JSON.parse(adapter.files.get("Dragonglass/Sources/greyhawk/dragonglass.json")!)).toMatchObject({ id: "greyhawk", description: "Our campaign's rules", sourcebooks: ["greyhawk"] });
    expect(JSON.parse(adapter.files.get("Dragonglass/Sources/greyhawk/content/sourcebook.json")!)).toEqual({
      id: "greyhawk",
      kind: "sourcebook",
      name: "Greyhawk Homebrew",
      source: "greyhawk",
      abbreviation: "GH",
      ruleset: "2024",
      category: "homebrew",
      description: "Our campaign's rules",
      license: "CC-BY-4.0",
    });
  });

  it("refuses a github or url source", async () => {
    const { manager } = makeManager();
    await expect(
      upsertElement(manager, { location: { type: "github", location: "a/b", pin: "v1" }, dir: "" }, feat),
    ).rejects.toThrow(/read-only/);
  });
});
