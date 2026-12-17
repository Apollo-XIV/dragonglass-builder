/**
 * The two ways into a content page's tab: `openContentPage` reads an element, `openDraft` edits a
 * draft. One read tab per element and one edit tab per draft, so opening one that is already
 * open focuses it; the same element may be open to read and to edit at once.
 */

import type { WorkspaceLeaf } from "obsidian";
import type DragonglassPlugin from "../../../main";

export const CONTENT_PAGE_VIEW = "dragonglass-content-page-view";

/** What the opening functions ask of an open tab, without importing the view. */
interface PageTab {
  readonly currentEntityId?: string;
  readonly currentDraftId?: string;
}

export function newDraftId(): string {
  return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function openTab(plugin: DragonglassPlugin, matches: (tab: PageTab) => boolean): WorkspaceLeaf | undefined {
  return plugin.app.workspace.getLeavesOfType(CONTENT_PAGE_VIEW).find((leaf) => matches(leaf.view as unknown as PageTab));
}

async function open(plugin: DragonglassPlugin, existing: WorkspaceLeaf | undefined, state: Record<string, string>): Promise<void> {
  if (existing) {
    await plugin.app.workspace.revealLeaf(existing);
    plugin.app.workspace.setActiveLeaf(existing, { focus: true });
    return;
  }
  const leaf = plugin.app.workspace.getLeaf("tab");
  await leaf.setViewState({ type: CONTENT_PAGE_VIEW, active: true, state });
  await plugin.app.workspace.revealLeaf(leaf);
}

/** A read tab for `entityId`. */
export async function openContentPage(plugin: DragonglassPlugin, entityId: string): Promise<void> {
  await open(plugin, openTab(plugin, (t) => t.currentEntityId === entityId), { entityId });
}

/** An edit tab for a draft in `plugin.editorDrafts`. */
export async function openDraft(plugin: DragonglassPlugin, draftId: string): Promise<void> {
  await open(plugin, openTab(plugin, (t) => t.currentDraftId === draftId), { draftId });
}
