/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * The page (spec §3): one scrolling column, the root first and then its children in level
 * order, every section the same parts in the same order. What the root offers to add, and what
 * each section lists, is its kind's template.
 */

import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ContentIndex } from "../../../core/content";
import { childSlots, findIdCollision, planIdChange, sentenceCase, suggestedFields, suggestedParts, type IdHolder } from "../../../core/content/kind-template";
import {
  addChild,
  moveChild,
  orderedChildren,
  removeChild,
  replaceElement,
  sectionById,
  sectionLevel,
  sectionOf,
  setField,
  setLens,
  unresolvedGrants,
  type DraftSection,
} from "../../../core/editor/draft";
import { ConfirmModal } from "../../modals/confirm";
import { usePlugin } from "../context";
import type { DraftSession } from "./draft-store";
import { Section, type SectionActions } from "./Section";

export interface EditorPageProps {
  session: DraftSession;
  /** The vault's index, for class names, grant names and ids already taken. */
  index?: ContentIndex;
}

/** Who else has an id in the index: every source that supplies it, the winner first. */
export function idHolders(index: ContentIndex | undefined): (id: string) => IdHolder[] {
  return (id) => {
    if (!index) return [];
    const name = index.get(id)?.name ?? index.unpatched(id)?.name;
    return index.suppliers(id).map((sourceKey) => ({ sourceKey, sourceName: index.sourceName(sourceKey), ...(name ? { name } : {}) }));
  };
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
  const holders = useMemo(() => idHolders(index), [index]);
  const sourceName = index?.sourceName(page.sourceKey) ?? "";
  const kindLabelOf = (kind: string) => index?.kindLabel(kind) ?? sentenceCase(kind);
  const rootDef = index?.kindDef(page.root.element.kind);
  const slots = childSlots(rootDef);
  // The header label is built from what the elements already carry: the root's class, and each kind's label.
  const className = typeof page.root.element.class === "string" ? index?.get(page.root.element.class)?.name : undefined;
  const labelFor = (kind: string) => (className ? `${className} ${kindLabelOf(kind)}` : kindLabelOf(kind));
  const nameOf = (id: string) => sectionById(page, id)?.element.name ?? index?.get(id)?.name;
  const unresolved = unresolvedGrants(page, (id) => index?.has(id) ?? true);

  /** Another element holding `id`, as seen by the section `uid`: the page's other sections, then the content. */
  const checkIdFor = (uid: string) => (id: string) => {
    const p = session.page;
    const s = sectionOf(p, uid);
    if (!s) return undefined;
    const onPage = [p.root, ...p.children].filter((o) => o.uid !== uid && o.element.id === id).map((o) => ({ sourceKey: p.sourceKey, sourceName, name: o.element.name }));
    return findIdCollision(id, { sourceKey: p.sourceKey, baselineId: s.baseline?.id }, (x) => [...onPage, ...holders(x)]);
  };

  const actionsFor = (uid: string, isRoot: boolean): SectionActions => {
    const now = Date.now;
    return {
      setName: (name) => session.update((p) => setField(p, uid, "name", name, taken, now())),
      setText: (text) => session.update((p) => setField(p, uid, "text", text, taken, now())),
      setLens: (lens) => session.update((p) => setLens(p, uid, lens)),
      replace: (element) => {
        const result = replaceElement(session.page, uid, element, now());
        if (result.error) return result.error;
        session.update(() => result.page);
        return undefined;
      },
      confirmIdChange: (next) => {
        const p = session.page;
        const s = sectionOf(p, uid);
        const plan = planIdChange(s?.baseline, next, isRoot ? undefined : p.root.element);
        if (!plan.confirm) return Promise.resolve(true);
        return ConfirmModal.ask(
          app,
          "Change this id?",
          `Anything that points at "${plan.from}" will stop finding it, and Dragonglass can't update those references.`,
          "Change id",
          { cancelLabel: "Keep id", list: plan.consequences, focusCancel: true },
        );
      },
      checkId: checkIdFor(uid),
      ...(isRoot
        ? {
            addChild: (kind: string, level: number) => {
              const { page: next, uid: added } = addChild(session.page, kind, level, now());
              session.update(() => next);
              setFocusUid(added);
            },
          }
        : {
            setLevel: (level: number) => session.update((p) => moveChild(p, uid, level, now())),
            remove: () => {
              const name = sectionOf(session.page, uid)?.element.name || "this unnamed section";
              void ConfirmModal.ask(app, "Delete", `Delete "${name}"? Saving removes it from its file.`, "Delete").then((ok) => {
                if (ok) session.update((p) => removeChild(p, uid, now()));
              });
            },
          }),
    };
  };

  const render = (section: DraftSection, isRoot: boolean) => {
    const def = index?.kindDef(section.element.kind);
    return (
      <Section
        key={section.uid}
        section={section}
        isRoot={isRoot}
        level={isRoot ? undefined : sectionLevel(page, section)}
        kindLabel={labelFor(section.element.kind)}
        kindLabelOf={kindLabelOf}
        slots={isRoot ? slots : undefined}
        partOrder={suggestedParts(def)}
        fields={suggestedFields(def)}
        collision={checkIdFor(section.uid)(section.element.id)}
        nameOf={nameOf}
        sourcePath={page.root.file}
        unresolved={isRoot ? unresolved : undefined}
        focusTitle={focusUid === section.uid}
        onTitleFocused={clearFocus}
        actions={actionsFor(section.uid, isRoot)}
      />
    );
  };

  return (
    <div className="dg-editor-page">
      {render(page.root, true)}
      {orderedChildren(page).map((c) => render(c, false))}
    </div>
  );
}
