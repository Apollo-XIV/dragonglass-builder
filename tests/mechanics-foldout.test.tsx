/**
 * The Mechanics foldout rendered to static markup, in read and edit mode, so a crash in a row or
 * a token fails a test instead of showing a blank foldout.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { recipeCtx } from "../src/core/editor/recipes/ctx";
import { levelBasis } from "../src/core/editor/recipes/levels";
import type { Element } from "../src/core/types";
import { Foldout } from "../src/obsidian/ui/content-page/mechanics/Foldout";
import type { MechanicsEdit, MechanicsHost } from "../src/obsidian/ui/content-page/mechanics/host";
import { srdIndex } from "./helpers";

const index = srdIndex();
const devotion = index.get("srd:subclass:oath-of-devotion")!;
const children = new Set(["srd:devotion:channel-divinity", "srd:devotion:aura-of-devotion", "srd:devotion:purity-of-spirit", "srd:devotion:holy-nimbus"]);

function host(element: Element, edit?: Partial<MechanicsEdit>): MechanicsHost {
  const { basis, header } = levelBasis(element, devotion, (id) => index.get(id)?.name);
  return {
    ctx: recipeCtx(element, index, { isChild: (id) => children.has(id) }),
    index,
    sectionName: element.name,
    basis,
    levelHeader: header,
    ...(edit ? { edit: { element, commit: () => {}, checkpoint: () => () => {}, basis, ...edit } } : {}),
    openReading: () => {},
    badgeFor: (id) => (id === "srd:devotion:holy-nimbus" ? "New in patch" : undefined),
  };
}

const render = (h: MechanicsHost, open = true) => renderToStaticMarkup(createElement(Foldout, { host: h, errors: 0, warnings: 0, defaultOpen: open }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("the Mechanics foldout", () => {
  it("closed, shows the root's chips", () => {
    expect(text(render(host(devotion), false))).toBe("Mechanics 4 features 6 spells");
  });

  it("says None when there is nothing", () => {
    const bare = index.get("srd:devotion:purity-of-spirit")!;
    expect(text(render(host(bare), false))).toBe("Mechanics None");
  });

  it("open, draws the root's ladder under its header, with the patch's tag", () => {
    const out = text(render(host(devotion)));
    expect(out).toContain("By paladin level");
    expect(out).not.toContain("Always");
    expect(out).toContain("3 Channel Divinity Protection from Evil and Good Sanctuary");
    expect(out).toContain("20 Holy Nimbus New in patch");
  });

  it("draws Channel Divinity's nesting and Holy Nimbus's when, in read mode without edit affordances", () => {
    const cd = text(render(host(index.get("srd:devotion:channel-divinity")!)));
    expect(cd).toContain("Channel Divinity · 1 use · regains all on a short rest");
    expect(cd).toContain("Turns on Sacred Weapon · 1 minute");
    expect(cd).not.toContain("Add mechanic");
    const nimbus = text(render(host(index.get("srd:devotion:holy-nimbus")!)));
    expect(nimbus).toContain("Advantage on saving throws against spells cast by fiends or undead");
  });

  it("in edit mode, adds Add mechanic and each row's menu", () => {
    const out = render(host(index.get("srd:devotion:channel-divinity")!, {}));
    expect(text(out)).toContain("Add mechanic");
    expect(out).toContain("More");
  });

  it("draws a class's table as a chip and a row of its own, before its other rows", () => {
    const paladin = index.get("srd:class:paladin")!;
    expect(text(render(host(paladin), false))).toMatch(/^Mechanics Table /);
    const out = text(render(host(paladin)));
    expect(out).toContain("Always Class table: Lay on hands , Divine smite dice");
  });
});
