/**
 * The side panel, rendered to static markup: what it remembers decides how it
 * first draws. Docking against the frame's width needs a layout, so that part
 * is checked in a real Obsidian (docs/visual-testing.md).
 */

import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SidePanel } from "../src/obsidian/ui/desktop/side-panel";
import { ShellContext, memoryPrefs, NO_HAPTICS, type Shell } from "../src/obsidian/ui/narrow/platform";
import { NO_DRAFTS } from "../src/obsidian/ui/builder/drafts";

function render(saved?: unknown): string {
  const prefs = memoryPrefs();
  if (saved !== undefined) prefs.set("pane:test", saved);
  const shell: Shell = {
    haptics: NO_HAPTICS,
    prefs,
    drafts: NO_DRAFTS,
    setTitle: () => {},
    setLayout: () => {},
    openSheet: () => {},
    claimBack: () => () => {},
    addMenuItem: () => () => {},
  };
  return renderToStaticMarkup(
    createElement(
      ShellContext.Provider,
      { value: shell },
      createElement(SidePanel, { id: "test", label: "Details", mainMin: 600, defaultWidth: 320, main: "the page", children: "the reading" }),
    ),
  );
}

describe("side panel", () => {
  it("opens at its default width when nothing is remembered", () => {
    const html = render();
    expect(html).toContain("is-open");
    expect(html).toContain("--dg-pane-w:320px");
    expect(html).toContain("the page");
    expect(html).toContain("the reading");
  });

  it("comes back tucked away, still holding the width it was given", () => {
    const html = render({ width: 480, open: false });
    expect(html).toContain("is-collapsed");
    expect(html).toContain("--dg-pane-w:480px");
    // Its contents stay mounted, so whatever was being read is there when it opens.
    expect(html).toContain("the reading");
  });

  it("clamps a remembered width to its bounds as it renders", () => {
    expect(render({ width: 40, open: true })).toContain("--dg-pane-w:256px");
  });

  it("ignores a remembered value of the wrong shape", () => {
    expect(render("wide")).toContain("--dg-pane-w:320px");
  });

  it("is a separator to assistive tech, and carries no aria-label for Obsidian to tooltip", () => {
    const html = render();
    expect(html).toContain('role="separator"');
    expect(html).toContain('aria-valuenow="320"');
    expect(html).not.toContain("aria-label=");
  });
});
