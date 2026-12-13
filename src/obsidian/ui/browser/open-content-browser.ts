/**
 * The one way into the content browser. Every "open in browser" action goes through this, so
 * what the browser opens on is decided in one place (`stackFor`, in core).
 */

import { Notice, type App } from "obsidian";
import { serialiseStack, stackFor } from "../../../core/browser/route";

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
  const { stack, unsupported } = stackFor(filter);
  if (unsupported === "sourcebook") new Notice("A sourcebook has no page in the content browser yet.");
  const leaf = open ?? app.workspace.getLeaf("tab");
  await leaf.setViewState({ type: CONTENT_BROWSER_VIEW, active: true, state: { stack: serialiseStack(stack) } });
  await app.workspace.revealLeaf(leaf);
}
