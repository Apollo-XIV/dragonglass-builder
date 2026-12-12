/**
 * The Patches screen (the patches screen spec): the Edit screen behind the main screen's
 * Patches card. Your patches, switched on and off and put in order, then the optional rules
 * your sources ship, ticked. Everything reads top wins (`patches.ts` says how that maps onto
 * the engine's apply order). Tapping one of your patches pushes its detail screen in place.
 *
 * What a scope's switches and order are stored in is `PatchConfigAccess`, which the host
 * supplies. What belongs to the patch file itself (read-only, the default for edits, its name,
 * deleting, exporting, making or importing one) is the vault's at every scope, and goes through
 * `patch-files.ts` and the plugin settings.
 */

import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Notice } from "obsidian";
import type { CatalogScope } from "../../../core/content/catalog";
import type { SourceKey } from "../../../core/types";
import { parsePatch } from "../../../core/patch";
import { ChoiceModal, PromptModal } from "../../modals/prompt";
import { createPatch, importPatch, importTarget, readLocalPatch, type LocalPatchFile } from "../../patch-files";
import { openContentBrowser } from "../browser/open-content-browser";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { useHold } from "../narrow/hold";
import { useShell } from "../narrow/platform";
import { sinceLabel } from "./model";
import { changeRows, PatchChangeList } from "./patch-changes";
import { PatchDetailScreen } from "./PatchDetailScreen";
import { Pushed, type PushedScreen } from "./pushed";
import { AnchoredMenu, Badge, CheckMark, CollapsibleGroup, OverrideDot, ReadOnlyLock, moveItem, ReorderableRow, Tag, Transient, useCatalogVersion, useDragOrder, useWiderThan } from "./parts";
import { editsLabel, fileName, moveInScreen, patchesView, type LocalFileInfo, type LocalRow, type ShippedGroup, type ShippedItem, type ShippedOption } from "./patches";

/** How the scope's switches and order are changed: the plugin settings for the vault, `sources.5e` for a character. */
export interface PatchConfigAccess {
  setEnabled(row: LocalRow, on: boolean): void;
  /** Your patches' paths in the order the screen now shows them, top wins. */
  setOrder(screenPaths: string[]): void;
  setShipped(option: ShippedOption, on: boolean): void;
  setReadOnly(row: LocalRow, readOnly: boolean): void;
}

export interface PatchesScreenProps {
  scope: CatalogScope;
  /** "Vault-Wide", or the character's name. */
  subtitle: string;
  access: PatchConfigAccess;
  /** At a character's scope. */
  character?: { name: string };
  onBack: () => void;
  /** What the back button says it goes back to; Content Management unless it was pushed from elsewhere. */
  backTo?: string;
  /** A source whose rules to open the screen at: its group unfolded and scrolled into view. */
  focus?: SourceKey;
  /** Shown when the character overrides the vault's patches. */
  onReset?: () => void;
}

/** Where the sources' groups' open and folded states are remembered, per vault. */
const FOLD_PREF = "cm-patch-groups";

/** At this width and above, a held rule's card is a popover beside it rather than a sheet. */
const POPOVER_WIDTH = 600;

export function PatchesScreen({ scope, subtitle, access, character, onBack, backTo = "Content Management", focus, onReset }: PatchesScreenProps): ReactNode {
  const { plugin, app } = usePlugin();
  const shell = useShell();
  const version = useCatalogVersion();
  const [, redraw] = useState(0);
  const [reordering, setReordering] = useState(false);
  const [menu, setMenu] = useState(false);
  const [detail, setDetail] = useState<string>();
  const [held, setHeld] = useState<{ option: ShippedOption; anchor?: DOMRect }>();
  const [folds, setFolds] = useState<Record<string, boolean>>(() => {
    const stored: Record<string, boolean> = shell.prefs.get(FOLD_PREF) ?? {};
    return focus ? { ...stored, [focus]: true } : stored;
  });
  const root = useRef<HTMLDivElement>(null);
  const wide = useWiderThan(root, POPOVER_WIDTH);

  useEffect(() => {
    if (!focus) return;
    const group = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-anchor]") ?? []).find((el) => el.dataset.anchor === focus);
    group?.scrollIntoView({ block: "start" });
    // Only where the screen opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patches = plugin.catalog.patches(scope);
  const paths = patches.filter((p) => p.kind === "local").map((p) => p.file);
  const files = useLocalPatchFiles(paths, version);
  const view = patchesView({
    patches,
    sources: plugin.catalog.sources(scope),
    ...(character ? { vaultPatches: plugin.catalog.patches("vault") } : {}),
    files: infoOf(files),
    ...(plugin.settings.defaultPatch ? { defaultPatch: plugin.settings.defaultPatch } : {}),
  });

  const detailRow = detail ? view.local.find((r) => r.id === detail) : undefined;
  const pushed: PushedScreen[] = detailRow
    ? [
        {
          key: detailRow.id,
          title: detailRow.name,
          render: () => (
            <PatchDetailScreen
              scope={scope}
              row={detailRow}
              file={files.get(detailRow.path)}
              view={view}
              access={access}
              character={character}
              onChanged={() => redraw((n) => n + 1)}
              onBack={() => setDetail(undefined)}
            />
          ),
        },
      ]
    : [];

  const newPatch = async () => {
    setMenu(false);
    const values = await PromptModal.ask(
      app,
      "New patch",
      [
        { key: "name", label: "Name", placeholder: "My Fixes", required: true },
        ...(plugin.settings.patchAuthor ? [] : [{ key: "author", label: "Your name, as its author", placeholder: "Optional" }]),
      ],
      "Create",
    );
    if (!values) return;
    if (values.author) plugin.settings.patchAuthor = values.author;
    try {
      await createPatch(plugin, values.name, plugin.settings.patchAuthor);
    } catch (e) {
      new Notice(`Couldn't make the patch: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const importFile = () => {
    setMenu(false);
    const doc = root.current?.ownerDocument ?? document;
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = ".5epatch,application/json";
    input.addEventListener("change", () => {
      const picked = input.files?.[0];
      if (picked) void importPicked(picked);
    });
    input.click();
  };
  const importPicked = async (picked: File) => {
    const text = await picked.text();
    if (!parsePatch(text).patch) {
      new Notice(`${picked.name} isn't a patch file.`);
      return;
    }
    const target = importTarget(picked.name);
    let mode: "replace" | "keep-both" = "replace";
    if (await app.vault.adapter.exists(target)) {
      const choice = await ChoiceModal.ask(app, "That patch is already here", `${target} is already in the vault. Replace it with the one you picked, or keep both?`, [
        { key: "keep-both", label: "Keep both" },
        { key: "replace", label: "Replace it", cta: true },
      ]);
      if (!choice) return;
      mode = choice;
    }
    try {
      const path = await importPatch(plugin, picked.name, text, mode);
      new Notice(`Imported ${path}`);
    } catch (e) {
      new Notice(`Couldn't import ${picked.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const move = (index: number, delta: -1 | 1) => access.setOrder(moveInScreen(view.local.map((r) => r.path), index, delta));
  const onGripDown = useDragOrder((from, to) => access.setOrder(moveItem(view.local.map((r) => r.path), from, to)));
  const setOpen = (group: ShippedGroup, open: boolean) => {
    const next = { ...folds, [group.source]: open };
    setFolds(next);
    shell.prefs.set(FOLD_PREF, next);
  };

  return (
    <Pushed screens={pushed} onPop={() => setDetail(undefined)}>
      <div className="dg-cm dg-cm-patches" data-screen="patches" ref={root}>
        <header className="dg-cm-head">
          <button className="dg-cm-back dg-cm-icon-button" aria-label={`Back to ${backTo}`} onClick={onBack}>
            <Icon name="chevron-left" />
          </button>
          <div className="dg-cm-titles">
            <h2 className="dg-cm-title">Patches</h2>
            <p className="dg-cm-subtitle dg-cm-books-sub">
              <em>{subtitle}</em> · {view.yoursOn} of {view.local.length} of yours on
            </p>
          </div>
          <div className="dg-cm-card-tools">
            {view.stale > 0 && <Badge state="stale" icon="dg-status-stale" count={view.stale} label={`${editsLabel(view.stale)} out of date`} />}
            {view.orphan > 0 && <Badge state="orphan" icon="dg-status-orphan" count={view.orphan} label={`${editsLabel(view.orphan)} pointing at nothing`} />}
            {onReset && (
              <button className="dg-cm-reset dg-cm-icon-button" aria-label="Reset patches to the vault's settings" onClick={onReset}>
                <Icon name="dg-reset-to-vault" />
              </button>
            )}
            <AnchoredMenu
              open={menu}
              onOpenChange={setMenu}
              button={
                <button className="dg-cm-add dg-cm-icon-button" aria-label="Add a patch" aria-expanded={menu} onClick={() => setMenu((o) => !o)}>
                  <Icon name="plus" />
                </button>
              }
            >
              <button className="dg-cm-menu-item dg-cm-icon-button" role="menuitem" onClick={() => void newPatch()}>
                <Icon name="file-plus" />
                New empty patch
              </button>
              <button className="dg-cm-menu-item dg-cm-icon-button" role="menuitem" onClick={importFile}>
                <Icon name="download" />
                Import a .5epatch file
              </button>
            </AnchoredMenu>
          </div>
        </header>

        <div className="dg-cm-edit-body dg-cm-books-body">
          <p className="dg-cm-explainer">
            {character && (
              <>
                Changes here apply to {character.name} only. Rows marked <span className="dg-cm-dot" aria-hidden="true" />
                <span className="dg-sr-only">with a dot</span> differ from the vault.{" "}
              </>
            )}
            Patches change content from your sources. When two patches change the same thing, the one higher on this screen wins.
          </p>

          <section className="dg-cm-patch-section" aria-labelledby="dg-cm-yours">
            <header className="dg-cm-section-head">
              <h3 className="dg-cm-section-label" id="dg-cm-yours">
                Your patches
              </h3>
              {view.local.length > 1 && (
                <button className="dg-cm-reorder dg-cm-pill" aria-pressed={reordering} onClick={() => setReordering((r) => !r)}>
                  {reordering ? "Done" : "Reorder"}
                </button>
              )}
            </header>
            {view.local.length === 0 ? (
              <p className="dg-cm-empty">No patches yet. Edits you make to read-only content are saved into a patch, or tap + to start one.</p>
            ) : (
              <ul className="dg-cm-panel dg-cm-patch-list">
                {view.local.map((row, i) => (
                  <li key={row.id}>
                    <LocalPatchRow
                      row={row}
                      marked={!!character && row.differs}
                      reordering={reordering}
                      canUp={i > 0}
                      canDown={i < view.local.length - 1}
                      onToggle={() => access.setEnabled(row, !row.enabled)}
                      onOpen={() => setDetail(row.id)}
                      onMove={(delta) => move(i, delta)}
                      onGripDown={onGripDown}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>

          {view.shipped.length > 0 && (
            <section className="dg-cm-patch-section" aria-labelledby="dg-cm-shipped">
              <header className="dg-cm-section-head">
                <h3 className="dg-cm-section-label" id="dg-cm-shipped">
                  From your sources
                </h3>
              </header>
              <p className="dg-cm-explainer">Optional rules your sources come with. Turn them on or off here; to change one, make your own patch. Yours always win over these.</p>
              {view.shipped.map((group) => (
                <CollapsibleGroup
                  key={group.source}
                  label={group.name}
                  count={`${group.on} on`}
                  icons={group.ruleset ? <span className="dg-cm-tag">{group.ruleset}</span> : undefined}
                  anchor={group.source}
                  open={folds[group.source] ?? true}
                  onOpenChange={(open) => setOpen(group, open)}
                >
                  <ul className="dg-cm-panel dg-cm-rule-list">
                    {group.items.map((item) => (
                      <li key={item.type === "radio" ? `group:${item.group}` : item.option.id}>
                        <ShippedPatchItem
                          item={item}
                          character={!!character}
                          onSet={(option, on) => access.setShipped(option, on)}
                          onHold={(option, anchor) => setHeld({ option, ...(anchor ? { anchor } : {}) })}
                        />
                      </li>
                    ))}
                  </ul>
                </CollapsibleGroup>
              ))}
            </section>
          )}

          <p className="dg-cm-hint">Tap a patch for details · hold a source's rule to see what it changes</p>
        </div>

        {held && (
          <RuleCard
            scope={scope}
            option={held.option}
            mode={wide ? "popover" : "sheet"}
            anchor={held.anchor}
            doc={root.current?.ownerDocument ?? document}
            onClose={() => setHeld(undefined)}
          />
        )}
      </div>
    </Pushed>
  );
}

/** Every local patch file read from the vault, read again whenever the catalog moves (a file's change reloads it). */
function useLocalPatchFiles(paths: readonly string[], version: number): ReadonlyMap<string, LocalPatchFile> {
  const { app } = usePlugin();
  const [files, setFiles] = useState<ReadonlyMap<string, LocalPatchFile>>(new Map());
  const key = paths.join("\n");
  useEffect(() => {
    let live = true;
    void Promise.all(paths.map(async (p) => [p, await readLocalPatch(app, p)] as const)).then((read) => live && setFiles(new Map(read)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, key, version]);
  return files;
}

function infoOf(files: ReadonlyMap<string, LocalPatchFile>): Map<string, LocalFileInfo> {
  return new Map(
    [...files].map(([path, f]) => [
      path,
      {
        ...(f.patch ? { opCount: f.patch.ops.length } : {}),
        ...(f.patch?.authors ? { authors: f.patch.authors.map((a) => a.name) } : {}),
        ...(f.modified !== undefined ? { modified: f.modified } : {}),
      },
    ]),
  );
}

function LocalPatchRow({
  row,
  marked,
  reordering,
  canUp,
  canDown,
  onToggle,
  onOpen,
  onMove,
  onGripDown,
}: {
  row: LocalRow;
  marked: boolean;
  reordering: boolean;
  canUp: boolean;
  canDown: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onMove: (delta: -1 | 1) => void;
  onGripDown: (e: ReactPointerEvent<HTMLElement>) => void;
}): ReactNode {
  const meta = [row.edits !== undefined ? editsLabel(row.edits) : "", row.authors.join(", "), row.modified !== undefined ? sinceLabel(row.modified, Date.now()) : "", fileName(row.path)]
    .filter(Boolean)
    .join(" · ");
  const text = (
    <span className="dg-cm-book-text">
      <span className="dg-cm-book-name">
        {marked && <OverrideDot />}
        {row.name}
        {row.readOnly && <ReadOnlyLock />}
      </span>
      <span className="dg-cm-book-meta">{meta}</span>
      {(row.isDefault || row.stale > 0 || row.orphan > 0) && (
        <span className="dg-cm-book-meta">
          {row.isDefault && <Tag state="accent">Default for edits</Tag>}
          {row.stale > 0 && <Tag state="stale">{row.stale} stale</Tag>}
          {row.orphan > 0 && <Tag state="orphan">{row.orphan} orphaned</Tag>}
        </span>
      )}
    </span>
  );
  return (
    <ReorderableRow name={row.name} enabled={row.enabled} reordering={reordering} canUp={canUp} canDown={canDown} onToggle={onToggle} onOpen={onOpen} onMove={onMove} onGripDown={onGripDown}>
      {text}
    </ReorderableRow>
  );
}

/** One of a source's rules: a checkbox, a locked checkbox, or a group of radios. Tapped it switches; held it shows what it changes. */
function ShippedPatchItem({
  item,
  character,
  onSet,
  onHold,
}: {
  item: ShippedItem;
  character: boolean;
  onSet: (option: ShippedOption, on: boolean) => void;
  onHold: (option: ShippedOption, anchor?: DOMRect) => void;
}): ReactNode {
  if (item.type === "check")
    return (
      <RuleButton
        option={item.option}
        role="checkbox"
        marked={character && item.option.differs}
        onTap={() => (item.option.locked ? undefined : onSet(item.option, !item.option.enabled))}
        onHold={onHold}
      />
    );
  return (
    <div className="dg-cm-radio-group" role="radiogroup" aria-label={item.group}>
      <span className="dg-cm-radio-label">
        {character && item.differs && <OverrideDot />}
        {item.group}
      </span>
      {item.options.map((option) => (
        <RuleButton key={option.id} option={option} role="radio" marked={false} onTap={() => (option.enabled ? undefined : onSet(option, true))} onHold={onHold} />
      ))}
    </div>
  );
}

function RuleButton({
  option,
  role,
  marked,
  onTap,
  onHold,
}: {
  option: ShippedOption;
  role: "checkbox" | "radio";
  marked: boolean;
  onTap: () => void;
  onHold: (option: ShippedOption, anchor?: DOMRect) => void;
}): ReactNode {
  const ref = useRef<HTMLButtonElement>(null);
  const open = () => onHold(option, ref.current?.getBoundingClientRect());
  const { handlers } = useHold({ onHold: open, onTap, className: "dg-cm-rule dg-cm-icon-button" });
  return (
    <button
      {...handlers}
      ref={ref}
      role={role}
      aria-checked={option.enabled}
      aria-disabled={option.locked || undefined}
      data-inert={option.locked || undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        open();
      }}
    >
      <span className="dg-cm-book-text">
        <span className="dg-cm-book-name">
          {marked && <OverrideDot />}
          {option.name}
        </span>
        {option.locked ? (
          <span className="dg-cm-book-meta">Always on: required by this source</span>
        ) : (
          option.description && <span className="dg-cm-rule-desc">{option.description}</span>
        )}
      </span>
      {role === "radio" ? <span className="dg-cm-radio" data-on={option.enabled} aria-hidden="true" /> : <CheckMark state={option.enabled ? "checked" : "unchecked"} />}
    </button>
  );
}

/** A held rule: its name, what it says it does, and what it changes, read from the source's patch file. */
function RuleCard({ scope, option, mode, anchor, doc, onClose }: { scope: CatalogScope; option: ShippedOption; mode: "sheet" | "popover"; anchor?: DOMRect; doc: Document; onClose: () => void }): ReactNode {
  const { plugin, app } = usePlugin();
  const headingId = useId();
  const text = plugin.sources?.shippedPatchText(option.source, option.file);
  const patch = text !== undefined ? parsePatch(text).patch : undefined;
  const rows = patch ? changeRows(plugin.catalog, scope, patch, plugin.catalog.patchReport(option.id, scope)) : undefined;
  return (
    <Transient mode={mode} anchor={anchor} doc={doc} labelledBy={headingId} onClose={onClose}>
      <div className="dg-cm-rule-card">
        <h3 className="dg-cm-card-title" id={headingId}>
          {option.name}
        </h3>
        <p className="dg-cm-explainer">{option.description ?? "No description provided by this source."}</p>
        <header className="dg-cm-section-head">
          <h4 className="dg-cm-section-label">What it changes</h4>
          {patch && rows && (
            <span className="dg-cm-section-count">
              {editsLabel(patch.ops.length)} · {rows.length} {rows.length === 1 ? "entry" : "entries"}
            </span>
          )}
        </header>
        {rows ? (
          <PatchChangeList
            rows={rows}
            onOpen={(id) => {
              onClose();
              openContentBrowser(app, { entity: id });
            }}
          />
        ) : (
          <p className="dg-cm-empty">This source's patch file hasn't been read yet.</p>
        )}
      </div>
    </Transient>
  );
}
