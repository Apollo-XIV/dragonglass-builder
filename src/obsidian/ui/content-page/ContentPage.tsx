/**
 * A content page (docs/specs/reader-editor-page-shell-spec.md): one scrolling column, the root
 * first and then its children in level order, every section the same parts in the same order.
 * What the root offers to add, and what each section lists, is its kind's template.
 *
 * Read and edit are this one component with two inputs, so the host chooses and the page never
 * asks where it is: a read tab, the browser's dock and its phone sheet pass a `ReadPage`, and only
 * the tab passes a `DraftSession` to edit.
 */

import { useCallback, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { readPage, type ReadPage } from "../../../core/browser/read-page";
import type { ContentIndex } from "../../../core/content";
import { addTableColumn, hasClassTable, removeTable } from "../../../core/content/class-table";
import { childSlots, findIdCollision, planIdChange, sentenceCase, suggestedFields, type IdHolder } from "../../../core/content/kind-template";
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
  targetSource,
  unresolvedGrants,
  type DraftPage,
  type DraftSection,
  type PageModel,
} from "../../../core/editor/draft";
import { recipeCtx } from "../../../core/editor/recipes/ctx";
import { levelBasis } from "../../../core/editor/recipes/levels";
import type { LevelBasis } from "../../../core/types";
import { ConfirmModal } from "../../modals/confirm";
import { ClassTable } from "./ClassTable";
import { PluginContext, usePlugin } from "../context";
import { useSheet } from "../narrow/sheet";
import type { DraftSession } from "./draft-store";
import type { MechanicsEdit, MechanicsHost } from "./mechanics/host";
import { LensToggle, Section, type Lens, type SectionActions, type SectionEdit } from "./Section";

export type ContentPageProps =
  | { mode: "read"; page: ReadPage; index?: ContentIndex }
  | { mode: "edit"; session: DraftSession; index?: ContentIndex };

/** The page's one lens, switched from its top-right corner for the root and every child at once: view state, never saved. */
interface LensProps {
  lens: Lens;
  setLens(lens: Lens): void;
}

/** Who else has an id in the index: every source that supplies it, the winner first. */
export function idHolders(index: ContentIndex | undefined): (id: string) => IdHolder[] {
  return (id) => {
    if (!index) return [];
    const name = index.get(id)?.name ?? index.unpatched(id)?.name;
    return index.suppliers(id).map((sourceKey) => ({ sourceKey, sourceName: index.sourceName(sourceKey), ...(name ? { name } : {}) }));
  };
}

export function ContentPage(props: ContentPageProps): ReactNode {
  const [lens, setLens] = useState<Lens>("text");
  return props.mode === "read" ? <ReadContentPage {...props} lens={lens} setLens={setLens} /> : <EditContentPage {...props} lens={lens} setLens={setLens} />;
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
    templateOf: (kind: string) => ({ fields: suggestedFields(index?.kindDef(kind)) }),
  };
}

/** Whether a root can have a class table: a class or a subclass. */
const takesTable = (kind: string) => kind === "class" || kind === "subclass";

/** An id only a patch supplies: no source has it. */
function patchOnly(index: ContentIndex | undefined, id: string): boolean {
  return !!index?.has(id) && index.suppliers(id).length === 0;
}

/**
 * What a section's foldout reads: names and kinds through the index, the page's own sections as
 * its features, and a grant read as a sheet layer. `edit` makes it editable.
 */
function useMechanicsHost(page: PageModel, index: ContentIndex | undefined, badgeFor: (id: string) => string | undefined) {
  const plugin = useContext(PluginContext)?.plugin;
  const sheet = useSheet();
  const children = new Set(page.children.map((c) => c.element.id).filter(Boolean));
  const nameOf = (id: string) => sectionById(page, id)?.element.name;
  const openReading = (id: string) => {
    const read = plugin ? readPage(plugin.catalog, id) : undefined;
    if (!read) return;
    // Tall and headless: the page heads itself, and the panel's trail names it.
    sheet.open({ title: read.root.element.name, tall: true, headless: true, body: () => <ContentPage mode="read" page={read} index={index} /> });
  };
  return (section: DraftSection, edit?: (basis: LevelBasis) => MechanicsEdit): MechanicsHost => {
    const { basis, header } = levelBasis(section.element, page.root.element, (id) => index?.get(id)?.name);
    return {
      ctx: recipeCtx(section.element, index, { isChild: (id) => children.has(id), nameOf }),
      ...(index ? { index } : {}),
      sectionName: section.element.name,
      basis,
      levelHeader: header,
      ...(edit ? { edit: edit(basis) } : {}),
      openReading,
      badgeFor,
    };
  };
}

function ReadContentPage({ page, index, lens, setLens }: Extract<ContentPageProps, { mode: "read" }> & LensProps): ReactNode {
  const labels = useLabels(page, index);
  const badgeFor = (id: string) => (patchOnly(index, id) ? "New in patch" : undefined);
  const mechanicsFor = useMechanicsHost(page, index, badgeFor);
  const render = (section: DraftSection, isRoot: boolean) => (
    <Section
      key={section.uid}
      section={section}
      isRoot={isRoot}
      level={isRoot ? undefined : sectionLevel(page, section)}
      kindLabel={labels.labelFor(section.element.kind)}
      {...(isRoot ? {} : { badge: badgeFor(section.element.id) })}
      mechanics={mechanicsFor(section)}
      {...labels.templateOf(section.element.kind)}
      nameOf={labels.nameOf}
      lens={lens}
      setLens={setLens}
      corner={isRoot ? <LensToggle lens={lens} setLens={setLens} /> : undefined}
      {...(isRoot ? { meta: { ...(page.sourceName ? { sourceName: page.sourceName } : {}), patched: page.patched } } : {})}
      {...(isRoot && hasClassTable(section.element) ? { table: <ClassTable element={section.element} nameOf={labels.nameOf} /> } : {})}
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

function EditContentPage({ session, index, lens, setLens }: Extract<ContentPageProps, { mode: "edit" }> & LensProps): ReactNode {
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
  const inPatch = page.target.type === "patch";
  // A section added in this draft and not yet saved is New; one only a patch supplies, New in patch.
  const badgeFor = (id: string) => {
    const s = sectionById(page, id);
    if (s && !s.baseline) return "New";
    return patchOnly(index, id) ? "New in patch" : undefined;
  };
  const mechanicsFor = useMechanicsHost(page, index, badgeFor);

  /** Another element holding `id`, as seen by the section `uid`: the page's other sections, then the content. */
  const checkIdFor = (uid: string) => (id: string) => {
    const p = session.page;
    const s = sectionOf(p, uid);
    const key = targetSource(p);
    if (!s) return undefined;
    if (!key) {
      // In a patch, a saved section's id is the element it patches; a new one's must be free everywhere.
      if (s.baseline) return undefined;
      const onPage = [p.root, ...p.children].filter((o) => o.uid !== uid && o.element.id === id).map((o) => ({ sourceKey: "", sourceName: "this page", name: o.element.name }));
      return findIdCollision(id, { patch: true }, (x) => [...onPage, ...holders(x)]);
    }
    const onPage = [p.root, ...p.children].filter((o) => o.uid !== uid && o.element.id === id).map((o) => ({ sourceKey: key, sourceName, name: o.element.name }));
    return findIdCollision(id, { sourceKey: key, baselineId: s.baseline?.id }, (x) => [...onPage, ...holders(x)]);
  };

  const now = Date.now;
  const replace = (uid: string, element: DraftSection["element"]): string | undefined => {
    const result = replaceElement(session.page, uid, element, now());
    if (result.error) return result.error;
    session.update(() => result.page);
    return undefined;
  };

  const removeFeature = (uid: string) => {
    const name = sectionOf(session.page, uid)?.element.name || "this unnamed section";
    const what = inPatch ? "Saving writes its removal to the patch." : "Saving removes it from its file.";
    void ConfirmModal.ask(app, "Delete", `Delete "${name}"? ${what}`, "Delete").then((ok) => {
      if (ok) session.update((p) => removeChild(p, uid, now()));
    });
  };

  const actionsFor = (uid: string, isRoot: boolean): SectionActions => ({
    setName: (name) => session.update((p) => setField(p, uid, "name", name, taken, now())),
    setText: (text) => session.update((p) => setField(p, uid, "text", text, taken, now())),
    replace: (element) => replace(uid, element),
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
    setLevelsBy: (basis) => {
      const s = sectionOf(session.page, uid);
      if (s) replace(uid, { ...s.element, levelsBy: basis });
    },
    ...(isRoot
      ? {}
      : {
          setLevel: (level: number) => session.update((p) => moveChild(p, uid, level, now())),
          remove: () => removeFeature(uid),
        }),
  });

  /** The foldout's edits: one `session.update` each, and Undo puts the page back as it was. */
  const mechanicsEdit = (section: DraftSection, isRoot: boolean) => (basis: LevelBasis): MechanicsEdit => ({
    element: section.element,
    ...(section.baseline ? { baseline: section.baseline } : {}),
    commit: (next) => {
      replace(section.uid, next);
    },
    checkpoint: () => {
      const before = session.page;
      return () => session.update(() => ({ ...before, updatedAt: now() }));
    },
    basis,
    ...(isRoot && labels.slots.length
      ? {
          slots: labels.slots,
          addFeature: (kind: string, name: string, level: number) => {
            const added = addChild(session.page, kind || labels.slots[0]!.kind, level, now());
            session.update(() => (name ? setField(added.page, added.uid, "name", name, taken, now()) : added.page));
            setFocusUid(added.uid);
          },
          removeFeature: (id: string) => {
            const child = session.page.children.find((c) => c.element.id === id);
            if (child) removeFeature(child.uid);
          },
        }
      : {}),
    ...(isRoot && takesTable(section.element.kind)
      ? {
          addTableColumn: (name: string) => {
            const now = sectionOf(session.page, section.uid)?.element;
            if (!now) return;
            replace(section.uid, addTableColumn(now, name));
            window.setTimeout(() => document.querySelector(".dg-content-page .dg-class-table")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
          },
          removeTable: () => {
            const now = sectionOf(session.page, section.uid)?.element;
            if (now) replace(section.uid, removeTable(now));
          },
        }
      : {}),
  });

  const render = (section: DraftSection, isRoot: boolean) => {
    const edit: SectionEdit = {
      actions: actionsFor(section.uid, isRoot),
      collision: checkIdFor(section.uid)(section.element.id),
      ...(isRoot ? { unresolved } : {}),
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
        {...(isRoot ? {} : { badge: section.baseline ? badgeFor(section.element.id) : "New" })}
        mechanics={mechanicsFor(section, mechanicsEdit(section, isRoot))}
        {...labels.templateOf(section.element.kind)}
        nameOf={labels.nameOf}
        sourcePath={page.root.file}
        lens={lens}
        setLens={setLens}
        corner={isRoot ? <LensToggle lens={lens} setLens={setLens} /> : undefined}
        edit={edit}
        {...(isRoot && takesTable(section.element.kind)
          ? {
              table: (
                <ClassTable
                  element={section.element}
                  nameOf={labels.nameOf}
                  sourcePath={page.root.file}
                  setTables={(tables) => {
                    const now = sectionOf(session.page, section.uid)?.element;
                    if (now) replace(section.uid, { ...now, tables });
                  }}
                />
              ),
            }
          : {})}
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
