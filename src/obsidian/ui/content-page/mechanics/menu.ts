/**
 * The Obsidian pieces the foldout uses: a row's menu, and the notice a delete leaves behind with
 * an Undo button for five seconds.
 */

import { Menu, Notice } from "obsidian";

export interface MenuEntry {
  title: string;
  icon: string;
  run(): void;
  warning?: boolean;
}

/** A menu at the pointer, or under `anchor` when there is no pointer to go by (a hold, the ⋯ button). */
export function showMenu(entries: readonly MenuEntry[], at: { x: number; y: number }): void {
  const menu = new Menu();
  for (const e of entries)
    menu.addItem((item) => {
      item.setTitle(e.title).setIcon(e.icon).onClick(e.run);
      if (e.warning) item.setWarning(true);
    });
  menu.showAtPosition(at);
}

export function pointOf(el: Element): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: r.right, y: r.bottom };
}

/** "Removed Proficiency in Insight and Religion", with Undo, for five seconds. */
export function noticeWithUndo(message: string, undo: () => void): void {
  const fragment = document.createDocumentFragment();
  const box = fragment.appendChild(document.createElement("div"));
  box.className = "dg-mech-undo";
  box.appendChild(document.createElement("span")).textContent = message;
  const button = box.appendChild(document.createElement("button"));
  button.textContent = "Undo";
  const notice = new Notice(fragment, 5000);
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    undo();
    notice.hide();
  });
}
