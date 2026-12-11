/**
 * The content manager's Sourcebooks screen: reading a book's tick and its ruleset's switch out
 * of the allow-list as two separate things, writing each without touching the other, the
 * groups and their counts, new books, a character's overrides and the books it still uses,
 * and the screen rendered at both scopes.
 */

import { describe, expect, it } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { heldBySourcebook } from "../src/core/content/allow-list";
import { matchesFilter, type SourceFilter } from "../src/core/content/source-filter";
import type { SourcebookView } from "../src/core/content/catalog";
import { DEFAULT_SETTINGS } from "../src/obsidian/settings";
import { PluginContext } from "../src/obsidian/ui/context";
import { SourcebooksScreen, type AllowListAccess } from "../src/obsidian/ui/content-management/SourcebooksScreen";
import {
  groupTicks,
  matchesQuery,
  setRuleset,
  setTicks,
  sourcebooksView,
  withSeen,
} from "../src/obsidian/ui/content-management/sourcebooks";
import { resetSection } from "../src/obsidian/ui/content-management/model";

const book = (id: string, abbreviation: string, category: SourcebookView["category"], ruleset?: string): { id: string; book: SourcebookView } => ({
  id,
  book: { id, name: `${abbreviation} Book`, abbreviation, ...(category ? { category } : {}), ...(ruleset ? { ruleset } : {}) },
});

const BOOKS = [
  book("phb14", "PHB14", "core", "2014"),
  book("phb24", "PHB24", "core", "2024"),
  book("xge", "XGE", "supplement", "2014"),
  book("erlw", "ERLW", "setting", "2014"),
  book("lmop", "LMoP", "adventure", "2014"),
  book("home", "HB", undefined),
];
const IDS = BOOKS.map((b) => b.id);
const ref = (id: string) => {
  const b = BOOKS.find((x) => x.id === id)!.book;
  return { id, label: b.abbreviation ?? id, name: b.name, ...(b.ruleset ? { ruleset: b.ruleset } : {}) };
};

describe("reading the allow-list", () => {
  it("allows everything when nothing is set, with every group full", () => {
    const view = sourcebooksView(BOOKS, { filter: {} });
    expect(view.allowed).toBe(6);
    expect(view.total).toBe(6);
    expect(view.groups.map((g) => [g.id, g.allowed, g.total, g.state])).toEqual([
      ["core", 2, 2, "checked"],
      ["supplement", 1, 1, "checked"],
      ["setting", 1, 1, "checked"],
      ["adventure", 1, 1, "checked"],
      ["other", 1, 1, "checked"],
    ]);
  });

  it("keeps a book's tick when its ruleset is switched off, and leaves it out of the counts", () => {
    const filter: SourceFilter = { "ruleset:2014": "exclude", "source:phb14": "include", "source:phb24": "include" };
    const view = sourcebooksView(BOOKS, { filter });
    const phb14 = view.groups[0].books[0];
    expect(phb14).toMatchObject({ ticked: true, rulesetOn: false, allowed: false });
    expect(view.groups[0]).toMatchObject({ allowed: 1, total: 1, state: "checked" });
    // Only PHB24 and the homebrew book (no ruleset, not ticked) are counted; one is allowed.
    expect([view.allowed, view.total]).toEqual([1, 2]);
    expect(view.rulesets).toEqual([
      { ruleset: "2014", on: false, books: 4, differs: false },
      { ruleset: "2024", on: true, books: 1, differs: false },
    ]);
  });
});

describe("writing the allow-list", () => {
  it("writes every book down on the first untick, so a book that arrives later is kept out", () => {
    const filter = setTicks({}, IDS, new Map([["lmop", false]]));
    expect(filter["source:lmop"]).toBe("exclude");
    expect(filter["source:phb14"]).toBe("include");
    expect(matchesFilter(filter, { id: "new-book", label: "NB", name: "New" })).toBe(false);
  });

  it("switches a ruleset off and on again without touching a single tick", () => {
    const ticked = setTicks({}, IDS, new Map([["xge", false]]));
    const off = setRuleset(ticked, ["2014", "2024"], "2014", false);
    expect(off["ruleset:2014"]).toBe("exclude");
    expect(matchesFilter(off, ref("phb14"))).toBe(false);
    const on = setRuleset(off, ["2014", "2024"], "2014", true);
    expect(on).toEqual(ticked);
  });

  it("turns an old include for one ruleset into excludes that say the same", () => {
    const filter = setRuleset({ "ruleset:2024": "include" }, ["2014", "2024"], "2024", true);
    expect(filter).toEqual({ "ruleset:2014": "exclude" });
    expect(setRuleset({ "ruleset:2024": "include" }, ["2014", "2024"], "2014", true)).toEqual({});
  });

  it("has a group's checkbox allow all unless all are allowed, and pass over a book whose ruleset is off", () => {
    const filter = setRuleset(setTicks({}, IDS, new Map([["phb24", false]])), ["2014", "2024"], "2014", false);
    const core = sourcebooksView(BOOKS, { filter }).groups[0];
    // PHB14's ruleset is off, so the group is PHB24 alone: unticked, so the box allows.
    expect(core.state).toBe("unchecked");
    expect([...groupTicks(core)]).toEqual([["phb24", true]]);
    const all = sourcebooksView(BOOKS, { filter: {} }).groups[0];
    expect([...groupTicks(all)]).toEqual([
      ["phb14", false],
      ["phb24", false],
    ]);
  });
});

describe("new books", () => {
  it("is nothing until a seen list exists, then each book not on it", () => {
    expect(sourcebooksView(BOOKS, { filter: {} }).fresh).toEqual([]);
    const view = sourcebooksView(BOOKS, { filter: {}, seen: IDS.filter((id) => id !== "erlw") });
    expect(view.fresh).toEqual(["erlw"]);
    expect(view.groups.find((g) => g.id === "setting")?.hasNew).toBe(true);
    expect(withSeen(["a"], ["b", "a", "c"])).toEqual(["a", "b", "c"]);
  });
});

describe("a character's view", () => {
  it("marks what differs from the vault, and a hidden book it still uses", () => {
    const vaultFilter = setTicks({}, IDS, new Map());
    const filter = setRuleset(setTicks({}, IDS, new Map([["erlw", false]])), ["2014", "2024"], "2024", false);
    const view = sourcebooksView(BOOKS, { filter, vaultFilter, usage: new Map([["erlw", 3], ["xge", 2]]) });
    const all = view.groups.flatMap((g) => g.books);
    expect(all.filter((b) => b.differs).map((b) => b.id)).toEqual(["phb24", "erlw"]);
    expect(view.rulesets.find((r) => r.ruleset === "2024")?.differs).toBe(true);
    expect(all.find((b) => b.id === "erlw")?.inUse).toBe(3);
    // Allowed, so not stranded, however much it is used.
    expect(all.find((b) => b.id === "xge")?.inUse).toBeUndefined();
    expect(view.inUse).toBe(1);
  });

  it("counts what a character holds by book, each thing once", () => {
    const elements: Record<string, { source: string }> = { elf: { source: "phb14" }, a: { source: "erlw" }, b: { source: "erlw" } };
    const index = { get: (id: string) => elements[id] } as never;
    const counts = heldBySourcebook(index, { build: { species: "elf", choices: { x: ["a", "b"], y: ["a"] } } as never });
    expect([...counts]).toEqual([
      ["phb14", 1],
      ["erlw", 2],
    ]);
  });

  it("resets its seen list with its allow-list", () => {
    expect(resetSection({ sourcebookFilter: {}, seenSourcebooks: ["a"], disabled: [] }, "sourcebooks")).toEqual({ disabled: [] });
  });
});

describe("search", () => {
  it("matches a name or an abbreviation, ignoring case", () => {
    expect(matchesQuery({ name: "Eberron: Rising", abbreviation: "ERLW" }, "erl")).toBe(true);
    expect(matchesQuery({ name: "Eberron: Rising", abbreviation: "ERLW" }, "rising")).toBe(true);
    expect(matchesQuery({ name: "Eberron: Rising", abbreviation: "ERLW" }, "phb")).toBe(false);
  });
});

describe("the screen", () => {
  const catalog = {
    sources: () => [{ enabled: true, missing: false, sourcebooks: IDS }],
    sourcebook: (id: string) => BOOKS.find((b) => b.id === id)?.book,
  };
  const render = (node: ReactNode) =>
    renderToStaticMarkup(
      createElement(
        PluginContext.Provider,
        { value: { plugin: { settings: DEFAULT_SETTINGS, catalog } as never, app: {} as never, view: {} as never } },
        node,
      ),
    );
  const access = (over: Partial<AllowListAccess> = {}): AllowListAccess => ({ filter: {}, write: () => undefined, ...over });

  it("lays out the vault's books with ruleset switches, groups, folds and a new badge", () => {
    const html = render(
      createElement(SourcebooksScreen, {
        scope: "vault",
        subtitle: "Vault-Wide",
        access: access({ filter: { "ruleset:2024": "exclude" }, seen: IDS.filter((id) => id !== "xge") }),
        onBack: () => undefined,
      }),
    );
    for (const text of ["Sourcebooks", "Vault-Wide", "5 of 5 allowed", "Pick the books this table plays with", "2014 rules", "2024 rules", "1 book · hidden", "1 new", "Supplement", "Tap to allow or hide"])
      expect(html).toContain(text);
    expect(html).toContain('aria-label="Back to Content Management"');
    expect(html).toContain('aria-label="Hide all Core books"');
    expect(html).toContain("ruleset off");
    // Adventure starts folded: its header is there, its book isn't.
    expect(html).toContain("Adventure");
    expect(html).not.toContain("LMoP Book");
    expect(html).not.toContain("dg-cm-reset");
  });

  it("at a character's scope, says whose it is, dots what differs and warns of a hidden book in use", () => {
    const html = render(
      createElement(SourcebooksScreen, {
        scope: { character: "Ilsa" },
        subtitle: "Ilsa",
        access: access({ filter: setTicks({}, IDS, new Map([["erlw", false]])), vaultFilter: {} }),
        character: { name: "Ilsa", usage: new Map([["erlw", 2]]) },
        onBack: () => undefined,
        onReset: () => undefined,
      }),
    );
    expect(html).toContain("Changes here apply to Ilsa only");
    expect(html).toContain("Ilsa already uses 2 options from this book. They stay, but can&#x27;t be picked again.");
    expect(html).toContain('data-state="warning"');
    expect(html).toContain("Differs from the vault");
    expect(html).toContain("dg-cm-reset");
  });
});
