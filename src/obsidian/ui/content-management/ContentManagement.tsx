/**
 * Content Management: the read-only overview of a scope's content configuration (the main
 * screen spec). Three section cards — Sourcebooks, Patches, Sources — that share the height
 * below the title (`layout.ts`), each with an Edit button that pushes that section's own screen
 * in place, and an import/export menu in the corner.
 *
 * The screen never assumes where it is. Its host supplies the container (a modal over the
 * settings for the vault, the `sources.5e` view for a character), the scope, and what each
 * Edit screen shows; the screen fills whatever height it is given.
 */

import { Children, createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Notice } from "obsidian";
import type { CatalogScope } from "../../../core/content/catalog";
import type { ProfileScope } from "../../../core/profile";
import type { ImportedProfile, SourcesFile } from "../../../core/types";
import type DragonglassPlugin from "../../../main";
import { ConfirmModal } from "../../modals/confirm";
import { profileOf, profileStatus, saveProfile, type ProfileStatus } from "../../profile-io";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { useShell } from "../narrow/platform";
import { shareHeights } from "./layout";
import { Badge } from "./parts";
import { SourcebooksScreen, type AllowListAccess } from "./SourcebooksScreen";
import { booksInScope, seenFor, sourcebooksView } from "./sourcebooks";
import {
  attentionLabel,
  badgeCounts,
  overrides,
  overview,
  resetMessage,
  sinceLabel,
  type Attention,
  type BookRow,
  type PatchRow,
  type SectionId,
  type SourceRow,
} from "./model";

export interface ContentManagementProps {
  scope: CatalogScope;
  /** Under the title, in italics: "Vault-Wide", or the character's name. */
  subtitle: string;
  /** At a character's scope: its `sources.5e`, and how to change it or take a section's overrides out of it. */
  character?: {
    file: Partial<SourcesFile>;
    name: string;
    reset: (section: SectionId) => Promise<void>;
    /** Lays these fields over its `sources.5e`. */
    write: (next: Partial<SourcesFile>) => void;
    /** How many things the character holds from each sourcebook, by book id; absent while unknown. */
    usage?: ReadonlyMap<string, number>;
  };
  /** The scope's configuration, for exporting it as a table profile and comparing it with the imported one. */
  profileScope: () => ProfileScope;
  /** What an exported profile is called. */
  profileName: string;
  /** The profile this scope was last imported from. */
  imported?: ImportedProfile;
  /** A section's Edit screen, pushed in place of the overview; Sourcebooks draws its own. */
  renderEdit: (section: Exclude<SectionId, "sourcebooks">) => ReactNode;
}

const TITLES: Record<SectionId, string> = {
  sourcebooks: "Enabled Sourcebooks",
  patches: "Patches",
  sources: "Sources",
};

export function ContentManagement(props: ContentManagementProps): ReactNode {
  const [editing, setEditing] = useState<SectionId>();
  const shell = useShell();
  const { plugin, app } = usePlugin();
  const access = useAllowListAccess(plugin, props.scope, props.character);
  const { character } = props;

  // A pushed Edit screen is one step back, on a phone's back button as well as the arrow.
  useEffect(() => (editing ? shell.claimBack(() => setEditing(undefined)) : undefined), [editing, shell]);

  const reset = character
    ? async (section: SectionId) => {
        const ok = await ConfirmModal.ask(
          app,
          `Reset ${TITLES[section].toLowerCase()} to the vault's settings?`,
          resetMessage(character.file, section, character.name),
          "Reset",
        );
        if (ok) await character.reset(section);
      }
    : undefined;
  const canReset = (section: SectionId) => (reset && overrides(character?.file, section) ? () => void reset(section) : undefined);

  if (editing === "sourcebooks")
    return (
      <SourcebooksScreen
        scope={props.scope}
        subtitle={props.subtitle}
        access={access}
        {...(character ? { character: { name: character.name, ...(character.usage ? { usage: character.usage } : {}) } } : {})}
        onBack={() => setEditing(undefined)}
        onReset={canReset("sourcebooks")}
      />
    );

  if (editing)
    return (
      <div className="dg-cm" data-screen="edit">
        <header className="dg-cm-head">
          <button className="dg-cm-back dg-cm-icon-button" onClick={() => setEditing(undefined)}>
            <Icon name="chevron-left" />
            <span className="dg-sr-only">Back to Content Management</span>
          </button>
          <div className="dg-cm-titles">
            <h2 className="dg-cm-title">{TITLES[editing]}</h2>
            <p className="dg-cm-subtitle">{props.subtitle}</p>
          </div>
        </header>
        <div className="dg-cm-edit-body">{props.renderEdit(editing)}</div>
      </div>
    );

  return <Overview {...props} access={access} canReset={canReset} onEdit={setEditing} />;
}

/**
 * The scope's allow-list and seen books, and how to change them: the plugin settings for the
 * vault, saved and every index looked up again; the character's `sources.5e` for a character.
 */
function useAllowListAccess(plugin: DragonglassPlugin, scope: CatalogScope, character: ContentManagementProps["character"]): AllowListAccess {
  const [, redraw] = useState(0);
  return {
    filter: plugin.catalog.filter(scope).filter,
    ...(character ? { vaultFilter: plugin.catalog.filter("vault").filter } : {}),
    seen: seenFor(plugin.settings, character?.file),
    write: ({ filter, seen }) => {
      // A character with no allow-list of its own shares the vault's seen books, so marking
      // them seen there marks them for the vault; its first tick gives it a list of each.
      if (character && (filter || character.file.sourcebookFilter)) {
        character.write({ ...(filter ? { sourcebookFilter: filter } : {}), ...(seen ? { seenSourcebooks: seen } : {}) });
        return;
      }
      if (filter) plugin.settings.sourcebookFilter = filter;
      if (seen) plugin.settings.seenSourcebooks = seen;
      redraw((n) => n + 1);
      // Only the allow-list changes what a character is offered; a seen list is just remembered.
      void (filter ? plugin.saveSettingsAndRefresh() : plugin.persistSettings());
    },
  };
}

function Overview({
  scope,
  subtitle,
  profileScope,
  profileName,
  imported,
  access,
  canReset,
  onEdit,
}: ContentManagementProps & { access: AllowListAccess; canReset: (section: SectionId) => (() => void) | undefined; onEdit: (section: SectionId) => void }): ReactNode {
  const { plugin, app } = usePlugin();
  useCatalogVersion();
  // The vault's index is built on demand; the overview's counts and books need it.
  const [, rebuilt] = useState(0);
  useEffect(() => {
    if (scope === "vault" && !plugin.vaultIndex) void plugin.indexFor().then(() => rebuilt((n) => n + 1));
  }, [plugin, scope]);

  const modified = (path: string): number | undefined => {
    const file = app.vault.getAbstractFileByPath(path) as { stat?: { mtime: number } } | null;
    return file?.stat?.mtime;
  };
  const view = overview(plugin.catalog, scope, { modified });
  const now = Date.now();
  const fresh = sourcebooksView(booksInScope(plugin.catalog, scope), { filter: access.filter, seen: access.seen }).fresh.length;

  return (
    <div className="dg-cm" data-screen="overview">
      <header className="dg-cm-head">
        <div className="dg-cm-titles">
          <h2 className="dg-cm-title">Content Management</h2>
          <p className="dg-cm-subtitle">{subtitle}</p>
        </div>
        <ImportExportMenu profileScope={profileScope} profileName={profileName} imported={imported} />
      </header>
      <SectionStack>
        <SectionCard<BookRow>
          title={TITLES.sourcebooks}
          rows={view.sourcebooks}
          rowKey={(b) => b.id}
          renderRow={(b) => <BookRowView book={b} />}
          badges={fresh ? [{ state: "new", count: fresh }] : []}
          empty="No sourcebooks are enabled."
          onReset={canReset("sourcebooks")}
          onEdit={() => onEdit("sourcebooks")}
        />
        <SectionCard<PatchRow>
          title={TITLES.patches}
          description="Files containing edits and additions to entities added by sources."
          rows={view.patches}
          rowKey={(p) => p.id}
          renderRow={(p) => <PatchRowView patch={p} now={now} />}
          badges={badgeCounts(view.patches)}
          empty="No patches. A .5epatch file in the vault shows up here."
          onReset={canReset("patches")}
          onEdit={() => onEdit("patches")}
        />
        <SectionCard<SourceRow>
          title={TITLES.sources}
          rows={view.sources}
          rowKey={(s) => s.key}
          renderRow={(s) => <SourceRowView source={s} />}
          badges={badgeCounts(view.sources)}
          empty="No sources yet. Tap Edit to add a GitHub repo, a vault folder or a file."
          onReset={canReset("sources")}
          onEdit={() => onEdit("sources")}
        />
      </SectionStack>
    </div>
  );
}

/** Re-renders when anything the catalog reads changes: a reload, a source's progress, an update check. */
function useCatalogVersion(): number {
  const { plugin } = usePlugin();
  const version = useRef(0);
  return useSyncExternalStore(
    (onChange) => {
      const bump = () => {
        version.current++;
        onChange();
      };
      const stops = [plugin.onContentReloaded(bump), plugin.onUpdates(bump), plugin.sources?.onProgress(bump)];
      return () => stops.forEach((stop) => stop?.());
    },
    () => version.current,
    () => version.current,
  );
}

// -- the section cards ----------------------------------------------------------

/**
 * Lays its cards out by `shareHeights`: measures each card's natural height (header plus every
 * row) and its floor (header plus the first row) and gives each the height the rule allows.
 * Before the first measurement — and in a static render — every card takes its natural height.
 */
function SectionStack({ children }: { children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const [heights, setHeights] = useState<number[]>();

  useLayoutEffect(() => {
    const stack = ref.current;
    if (!stack) return;
    const measure = () => {
      const cards = Array.from(stack.querySelectorAll(":scope > .dg-cm-card")) as HTMLElement[];
      const needs = cards.map((card) => {
        const body = card.querySelector(".dg-cm-card-body") as HTMLElement;
        const list = body.firstElementChild as HTMLElement | null;
        const style = getComputedStyle(body);
        const pad = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
        const chrome = card.offsetHeight - body.offsetHeight + pad;
        const content = list?.offsetHeight ?? 0;
        const first = (list?.firstElementChild as HTMLElement | null)?.offsetHeight ?? content;
        return { natural: chrome + content, min: chrome + Math.min(first, content) };
      });
      const gap = parseFloat(getComputedStyle(stack).rowGap) || 0;
      const next = shareHeights(stack.clientHeight - gap * Math.max(0, cards.length - 1), needs).map(Math.floor);
      setHeights((prev) => (prev && prev.length === next.length && prev.every((h, i) => h === next[i]) ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    const watchLists = () => Array.from(stack.querySelectorAll(".dg-cm-card-body > *")).forEach((list) => observer.observe(list));
    observer.observe(stack);
    watchLists();
    // A row added or an empty message swapped for a list is a new element to watch.
    const mutations = new MutationObserver(() => {
      watchLists();
      measure();
    });
    mutations.observe(stack, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      mutations.disconnect();
    };
  }, []);

  return (
    <div className="dg-cm-sections" ref={ref}>
      {Children.toArray(children).map((child, i) => (
        <HeightContext.Provider key={i} value={heights?.[i]}>
          {child}
        </HeightContext.Provider>
      ))}
    </div>
  );
}

/** The height the stack gave the card inside it; undefined until measured. */
const HeightContext = createContext<number | undefined>(undefined);

interface SectionCardProps<T> {
  title: string;
  /** One line in italics under the title. */
  description?: string;
  rows: readonly T[];
  rowKey: (row: T) => string;
  /** The section's own row renderer: the card knows nothing about what a row holds. */
  renderRow: (row: T) => ReactNode;
  badges?: { state: Attention; count: number }[];
  /** The one-line message when there are no rows. */
  empty: string;
  /** Shown only at a character's scope, and only when the character overrides this section. */
  onReset?: () => void;
  onEdit: () => void;
}

export function SectionCard<T>({ title, description, rows, rowKey, renderRow, badges = [], empty, onReset, onEdit }: SectionCardProps<T>): ReactNode {
  const height = useContext(HeightContext);
  return (
    <section className="dg-cm-card" style={height !== undefined ? { height } : undefined}>
      <header className="dg-cm-card-head">
        <div className="dg-cm-card-titles">
          <h3 className="dg-cm-card-title">{title}</h3>
          {description && <p className="dg-cm-card-desc">{description}</p>}
        </div>
        <div className="dg-cm-card-tools">
          {badges.map(({ state, count }) => (
            <Badge key={state} state={state} icon={`dg-status-${state}`} count={count} label={attentionLabel(state, count)} />
          ))}
          {onReset && (
            <button className="dg-cm-reset dg-cm-icon-button" onClick={onReset}>
              <Icon name="dg-reset-to-vault" />
              <span className="dg-sr-only">Reset {title.toLowerCase()} to the vault's settings</span>
            </button>
          )}
          <button className="dg-cm-edit dg-cm-pill" onClick={onEdit}>
            <Icon name="pencil" />
            Edit
          </button>
        </div>
      </header>
      <div className="dg-cm-card-body">
        {rows.length ? (
          <ul className="dg-cm-rows">
            {rows.map((row) => (
              <li key={rowKey(row)} className="dg-cm-row">
                {renderRow(row)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="dg-cm-empty">{empty}</p>
        )}
      </div>
    </section>
  );
}

// -- the rows ---------------------------------------------------------------------

function RowBadges({ attention }: { attention: readonly Attention[] }): ReactNode {
  return attention.map((state) => (
    <span key={state} className="dg-cm-row-badge" data-state={state}>
      <Icon name={`dg-status-${state}`} tooltip={attentionLabel(state)} />
      <span className="dg-sr-only">{attentionLabel(state)}</span>
    </span>
  ));
}

function BookRowView({ book }: { book: BookRow }): ReactNode {
  const meta = [book.abbreviation, book.category].filter(Boolean).join(" • ");
  return (
    <div className="dg-cm-line">
      <span className="dg-cm-name">{book.name}</span>
      {meta && <span className="dg-cm-meta">{meta}</span>}
    </div>
  );
}

/** The lock on a row that can't be edited in place: it came from elsewhere. */
function ReadOnlyMark({ readOnly }: { readOnly: boolean }): ReactNode {
  if (!readOnly) return null;
  return (
    <span className="dg-cm-lock">
      <Icon name="dg-read-only" tooltip="Read-only" />
      <span className="dg-sr-only">Read-only</span>
    </span>
  );
}

function PatchRowView({ patch, now }: { patch: PatchRow; now: number }): ReactNode {
  return (
    <div className="dg-cm-item" data-enabled={patch.enabled}>
      <div className="dg-cm-line">
        <span className="dg-cm-name">
          <ReadOnlyMark readOnly={patch.readOnly} />
          {patch.name}
          <RowBadges attention={patch.attention} />
        </span>
        {patch.opCount !== undefined && <span className="dg-cm-meta">{patch.opCount === 1 ? "1 edit" : `${patch.opCount} edits`}</span>}
      </div>
      <div className="dg-cm-line dg-cm-secondary">
        <span className="dg-cm-path">{patch.file}</span>
        {patch.modified !== undefined && <span className="dg-cm-meta">{sinceLabel(patch.modified, now)}</span>}
      </div>
    </div>
  );
}

function SourceRowView({ source }: { source: SourceRow }): ReactNode {
  const books = source.bookCount ? `${source.bookCount} ${source.bookCount === 1 ? "book" : "books"}` : "";
  const right = [books, source.rulesetBadge].filter(Boolean).join(" · ");
  return (
    <div className="dg-cm-item" data-enabled={source.enabled}>
      <div className="dg-cm-line">
        <span className="dg-cm-name">
          <ReadOnlyMark readOnly={source.readOnly} />
          {source.name}
          <RowBadges attention={source.attention} />
        </span>
        {right && <span className="dg-cm-meta">{right}</span>}
      </div>
      <div className="dg-cm-line dg-cm-secondary">
        <span className="dg-cm-path">{source.where}</span>
      </div>
    </div>
  );
}

// -- import and export ---------------------------------------------------------

function ImportExportMenu({ profileScope, profileName, imported }: Pick<ContentManagementProps, "profileScope" | "profileName" | "imported">): ReactNode {
  const { plugin, app } = usePlugin();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<ProfileStatus>();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void profileStatus(app, profileScope(), imported).then((s) => live && setStatus(s));
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    // The screen's own document: the settings, and this with them, may be in a window of their own.
    const doc = ref.current?.ownerDocument ?? document;
    doc.addEventListener("pointerdown", away, true);
    doc.addEventListener("keydown", escape, true);
    return () => {
      live = false;
      doc.removeEventListener("pointerdown", away, true);
      doc.removeEventListener("keydown", escape, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const exportNow = async () => {
    setOpen(false);
    try {
      const where = await saveProfile(app, await profileOf(app, profileScope(), profileName), plugin.settings.exportFolder);
      if (where) new Notice(`Exported to ${where}`);
    } catch (e) {
      new Notice(`Couldn't export: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="dg-cm-menu-anchor" ref={ref}>
      <button className="dg-cm-io dg-cm-icon-button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="dg-import-export" />
        <span className="dg-sr-only">Import or export</span>
      </button>
      {open && (
        <div className="dg-cm-menu" role="menu">
          {status && (
            <p className="dg-cm-menu-note">
              Currently using: <code>{status.file}</code>
              {status.modified && " · modified"}
            </p>
          )}
          <button
            className="dg-cm-menu-item dg-cm-icon-button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              new Notice("Importing a table profile isn't built yet.");
            }}
          >
            <Icon name="download" />
            Import from file
          </button>
          <button className="dg-cm-menu-item dg-cm-icon-button" role="menuitem" onClick={() => void exportNow()}>
            <Icon name="upload" />
            Export current settings
          </button>
        </div>
      )}
    </div>
  );
}
