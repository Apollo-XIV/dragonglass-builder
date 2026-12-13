/**
 * The one way into the content browser. Every "open in browser" action goes through this, so
 * building the browser is one change here rather than a hunt for call sites.
 */

import { Notice, type App } from "obsidian";

export interface BrowserFilter {
  kind?: string;
  /** Sourcebook id. */
  sourcebook?: string;
  text?: string;
  /** Entity id, for "show me this thing". */
  entity?: string;
}

/**
 * PLACEHOLDER until the content browser is built. Keep the signature stable.
 * TODO(content-browser): open the browser with `filter` applied.
 */
export function openContentBrowser(app: App, filter: BrowserFilter): void {
  void app;
  new Notice("The content browser isn't built yet.");
  console.debug("[dragonglass] openContentBrowser (placeholder)", filter);
}
