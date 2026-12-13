/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * The page (spec §3): one scrolling column, the subclass first and then its features in level
 * order, every section the same parts in the same order.
 */

import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ContentIndex } from "../../../core/content";
import {
  addChild,
  moveChild,
  orderedChildren,
  removeChild,
  replaceElement,
  setField,
  setLens,
  unresolvedGrants,
  type DraftSection,
} from "../../../core/editor/draft";
import { childLabel, rootLabel } from "../../../core/editor/templates";
import { ConfirmModal } from "../../modals/confirm";
import { usePlugin } from "../context";
import type { DraftSession } from "./draft-store";
import { Section, type SectionActions } from "./Section";

export interface EditorPageProps {
  session: DraftSession;
  /** The vault's index, for class names, grant names and ids already taken. */
  index?: ContentIndex;
}

export function EditorPage({ session, index }: EditorPageProps): ReactNode {
  const { app } = usePlugin();
  useSyncExternalStore(
    (onChange) => session.subscribe(onChange),
    () => session.version,
    () => session.version,
  );
  const page = session.page;
  const [focusUid, setFocusUid] = useState<string>();
  const clearFocus = useCallback(() => setFocusUid(undefined), []);

  const taken = useMemo(() => new Set(index?.all().map((e) => e.id) ?? []), [index]);
  const className = typeof page.root.element.class === "string" ? index?.get(page.root.element.class)?.name : undefined;
  const nameOf = (id: string) => page.children.find((c) => c.element.id === id)?.element.name ?? index?.get(id)?.name;
  const unresolved = unresolvedGrants(page, (id) => index?.has(id) ?? true);

  // Each action reads the section's id at the moment it runs: an unsaved section's id follows its name.
  const actionsFor = (uid: string, isRoot: boolean): SectionActions => {
    const idOf = () => [session.page.root, ...session.page.children].find((s) => s.uid === uid)?.element.id ?? "";
    const now = Date.now;
    return {
      setName: (name) => session.update((p) => setField(p, idOf(), "name", name, taken, now())),
      setText: (text) => session.update((p) => setField(p, idOf(), "text", text, taken, now())),
      setLens: (lens) => session.update((p) => setLens(p, idOf(), lens)),
      replace: (element) => {
        const result = replaceElement(session.page, idOf(), element, now());
        if (result.error) return result.error;
        session.update(() => result.page);
        return undefined;
      },
      ...(isRoot
        ? {
            addFeature: (level: number) => {
              const before = new Set(session.page.children.map((c) => c.uid));
              session.update((p) => addChild(p, level, taken, now()).page);
              setFocusUid(session.page.children.find((c) => !before.has(c.uid))?.uid);
            },
          }
        : {
            setLevel: (level: number) => session.update((p) => moveChild(p, idOf(), level, now())),
            remove: () => {
              const name = session.page.children.find((c) => c.uid === uid)?.element.name ?? "this feature";
              void ConfirmModal.ask(app, "Delete feature", `Delete "${name}"? Saving removes it from its file.`, "Delete").then((ok) => {
                if (ok) session.update((p) => removeChild(p, idOf(), now()));
              });
            },
          }),
    };
  };

  const render = (section: DraftSection, isRoot: boolean) => (
    <Section
      key={section.uid}
      section={section}
      root={page.root.element}
      isRoot={isRoot}
      kindLabel={isRoot ? rootLabel(className) : childLabel(className)}
      nameOf={nameOf}
      sourcePath={page.root.file}
      unresolved={isRoot ? unresolved : undefined}
      focusTitle={focusUid === section.uid}
      onTitleFocused={clearFocus}
      actions={actionsFor(section.uid, isRoot)}
    />
  );

  return (
    <div className="dg-editor-page">
      {render(page.root, true)}
      {orderedChildren(page).map((c) => render(c, false))}
    </div>
  );
}
