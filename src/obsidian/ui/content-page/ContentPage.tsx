/**
 * A content page (docs/specs/reader-editor-page-shell-spec.md): one scrolling column, the root
 * first and then its children in level order, every section the same parts in the same order.
 * What the root offers to add, and what each section lists, is its kind's template.
 *
 * Read and edit are this one component with two inputs, so the host chooses and the page never
 * asks where it is: a read tab, the browser's dock and its phone sheet pass a `ReadPage`, and only
 * the tab passes a `DraftSession` to edit.
 */

import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ReadPage } from "../../../core/browser/read-page";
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
  targetSource,
  unresolvedGrants,
  type DraftPage,
  type DraftSection,
  type Lens,
  type PageModel,
} from "../../../core/editor/draft";
import { ConfirmModal } from "../../modals/confirm";
import { usePlugin } from "../context";
import type { DraftSession } from "./draft-store";
import { Section, type SectionActions, type SectionEdit } from "./Section";

/** Each section's lens by uid: view state the host holds for a read page, never saved. */
export interface LensState {
  lenses: Readonly<Record<string, Lens>>;
  setLens(uid: string, lens: Lens): void;
}

/** A read page's lenses, held where it is called; every section starts in Text. */
export function useLensState(): LensState {
  const [lenses, setLenses] = useState<Record<string, Lens>>({});
  return useMemo(() => ({ lenses, setLens: (uid, lens) => setLenses((was) => ({ ...was, [uid]: lens })) }), [lenses]);
}

export type ContentPageProps =
  | { mode: "read"; page: ReadPage; lens: LensState; index?: ContentIndex }
  | { mode: "edit"; session: DraftSession; index?: ContentIndex };

/** Where a patch draft can't add or delete features, the foldout says why. */
const PATCH_LOCKED = "Duplicate this page to add features.";

/** Who else has an id in the index: every source that supplies it, the winner first. */
export function idHolders(index: ContentIndex | undefined): (id: string) => IdHolder[] {
  return (id) => {
    if (!index) return [];
    const name = index.get(id)?.name ?? index.unpatched(id)?.name;
    return index.suppliers(id).map((sourceKey) => ({ sourceKey, sourceName: index.sourceName(sourceKey), ...(name ? { name } : {}) }));
  };
}

export function ContentPage(props: ContentPageProps): ReactNode {
  return props.mode === "read" ? <ReadContentPage {...props} /> : <EditContentPage {...props} />;
}

/** What every section is told about its kind and the names it shows, worked out from the index once per page. */
function useLabels(page: PageModel, index: ContentIndex | undefined) {
  const kindLabelOf = (kind: string) => index?.kindLabel(kind) ?? sentenceCase(kind);
  // The header label is built from what the elements already carry: the root's class, and each kind's label.
  const className = typeof page.root.element.class === "string" ? index?.get(page.root.element.class)?.name : undefined;
  return {
    kindLabelOf,
    labelFor: (kind: string) => (className ? `${className} ${kindLabelOf(kind)}` : kindLabelOf(kind)),
    nameOf: (id: string) => sectionById(page, id)?.element.name ?? index?.get(id)?.name,
    slots: childSlots(index?.kindDef(page.root.element.kind)),
    templateOf: (kind: string) => {
      const def = index?.kindDef(kind);
      return { partOrder: suggestedParts(def), fields: suggestedFields(def) };
    },
  };
}

function ReadContentPage({ page, lens, index }: Extract<ContentPageProps, { mode: "read" }>): ReactNode {
  const labels = useLabels(page, index);
  const render = (section: DraftSection, isRoot: boolean) => (
    <Section
      key={section.uid}
      section={{ ...section, lens: lens.lenses[section.uid] ?? "text" }}
      isRoot={isRoot}
      level={isRoot ? undefined : sectionLevel(page, section)}
      kindLabel={labels.labelFor(section.element.kind)}
      kindLabelOf={labels.kindLabelOf}
      slots={isRoot ? labels.slots : undefined}
      {...labels.templateOf(section.element.kind)}
      nameOf={labels.nameOf}
      setLens={(l) => lens.setLens(section.uid, l)}
      {...(isRoot ? { meta: { ...(page.sourceName ? { sourceName: page.sourceName } : {}), patched: page.patched } } : {})}
    />
  );
  return (
    <div className="dg-content-page" data-mode="read">
      {page.deleted ? <div className="dg-browser-banner">Deleted by a patch. This is the element as its source has it.</div> : null}
      {render(page.root, true)}
      {page.children.map((c) => render(c, false))}
    </div>
  );
}

/** Where Save goes, in one line above the root. */
function Destination({ page, index }: { page: DraftPage; index?: ContentIndex }): ReactNode {
  const { plugin } = usePlugin();
  let text: string;
  if (page.target.type === "source") text = `Saves to ${index?.sourceName(page.target.sourceKey) ?? page.target.sourceKey}`;
  else if (page.target.path) {
    const path = page.target.path;
    const name = plugin.catalog.patches("vault").find((p) => p.kind === "local" && p.file === path)?.name ?? path;
    text = `Saves to a local patch: ${name}`;
  } else text = "Saves to a local patch, chosen when you save";
  return <div className="dg-editor-destination">{text}</div>;
}

function EditContentPage({ session, index }: Extract<ContentPageProps, { mode: "edit" }>): ReactNode {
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
  const sourceKey = targetSource(page);
  const sourceName = sourceKey ? (index?.sourceName(sourceKey) ?? "") : "";
  const labels = useLabels(page, index);
  const unresolved = unresolvedGrants(page, (id) => index?.has(id) ?? true);
  // A patch has no id namespace or source for a new feature, and deleting one isn't a patch's to do.
  const fixedChildren = page.target.type === "patch";

  /** Another element holding `id`, as seen by the section `uid`: the page's other sections, then the content. */
  const checkIdFor = (uid: string) => (id: string) => {
    const p = session.page;
    const s = sectionOf(p, uid);
    const key = targetSource(p);
    if (!s || !key) return undefined;
    const onPage = [p.root, ...p.children].filter((o) => o.uid !== uid && o.element.id === id).map((o) => ({ sourceKey: key, sourceName, name: o.element.name }));
    return findIdCollision(id, { sourceKey: key, baselineId: s.baseline?.id }, (x) => [...onPage, ...holders(x)]);
  };

  const actionsFor = (uid: string, isRoot: boolean): SectionActions => {
    const now = Date.now;
    return {
      setName: (name) => session.update((p) => setField(p, uid, "name", name, taken, now())),
      setText: (text) => session.update((p) => setField(p, uid, "text", text, taken, now())),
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
        ? fixedChildren
          ? {}
          : {
              addChild: (kind: string, level: number) => {
                const { page: next, uid: added } = addChild(session.page, kind, level, now());
                session.update(() => next);
                setFocusUid(added);
              },
            }
        : {
            setLevel: (level: number) => session.update((p) => moveChild(p, uid, level, now())),
            ...(fixedChildren
              ? {}
              : {
                  remove: () => {
                    const name = sectionOf(session.page, uid)?.element.name || "this unnamed section";
                    void ConfirmModal.ask(app, "Delete", `Delete "${name}"? Saving removes it from its file.`, "Delete").then((ok) => {
                      if (ok) session.update((p) => removeChild(p, uid, now()));
                    });
                  },
                }),
          }),
    };
  };

  const render = (section: DraftSection, isRoot: boolean) => {
    const edit: SectionEdit = {
      actions: actionsFor(section.uid, isRoot),
      collision: checkIdFor(section.uid)(section.element.id),
      ...(isRoot ? { unresolved } : {}),
      ...(isRoot && fixedChildren ? { lockedHint: PATCH_LOCKED } : {}),
      focusTitle: focusUid === section.uid,
      onTitleFocused: clearFocus,
    };
    return (
      <Section
        key={section.uid}
        section={section}
        isRoot={isRoot}
        level={isRoot ? undefined : sectionLevel(page, section)}
        kindLabel={labels.labelFor(section.element.kind)}
        kindLabelOf={labels.kindLabelOf}
        slots={isRoot ? labels.slots : undefined}
        {...labels.templateOf(section.element.kind)}
        nameOf={labels.nameOf}
        sourcePath={page.root.file}
        setLens={(lens) => session.update((p) => setLens(p, section.uid, lens))}
        edit={edit}
      />
    );
  };

  return (
    <div className="dg-content-page" data-mode="edit">
      <Destination page={page} index={index} />
      {render(page.root, true)}
      {orderedChildren(page).map((c) => render(c, false))}
    </div>
  );
}
