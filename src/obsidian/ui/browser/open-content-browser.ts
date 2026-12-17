/**
 * The one way into the content browser. Every "open in browser" action goes through this, so
 * what the browser opens on is decided in one place (`stackFor`, in core, which the view runs).
 */

import type { App } from "obsidian";

export const CONTENT_BROWSER_VIEW = "dragonglass-content-browser-view";

export interface BrowserFilter {
  kind?: string;
  /** Sourcebook id. */
  sourcebook?: string;
  text?: string;
  /** Entity id, for "show me this thing". */
  entity?: string;
}

/**
 * Opens the browser on what `filter` asks for: an entity's page, a kind's results, a search,
 * or the landing. There is one browser tab: an open one is reused, otherwise one opens in the
 * main pane.
 */
export function openContentBrowser(app: App, filter: BrowserFilter): void {
  void openBrowser(app, filter);
}

async function openBrowser(app: App, filter: BrowserFilter): Promise<void> {
  const open = app.workspace.getLeavesOfType(CONTENT_BROWSER_VIEW)[0];
  // Nothing asked for (the command, the ribbon): an open browser is only brought forward, where it was.
  if (open && !filter.entity && !filter.kind && !filter.text && !filter.sourcebook) {
    await app.workspace.revealLeaf(open);
    return;
  }
  // The view works out where that is, once the index it needs to know an entity's kind exists.
  const leaf = open ?? app.workspace.getLeaf("tab");
  await leaf.setViewState({ type: CONTENT_BROWSER_VIEW, active: true, state: { target: { ...filter } } });
  await app.workspace.revealLeaf(leaf);
}
