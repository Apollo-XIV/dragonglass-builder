/**
 * The Sources screen (the sources screen spec): the Edit screen behind the main screen's
 * Sources card. Two jobs, kept apart: the sources, switched on and off and put in order (what
 * is loaded, and which wins), then the locations they come from (adding, versions, sign-in,
 * removal). Tapping a source pushes its detail, a location its own, and + the add flow (and from
 * it the create flow), each in place or in the sidebar (`pushed.tsx`); this screen owns that
 * stack, so back steps out of one at a time.
 *
 * What a scope's switches and order are stored in is `SourceConfigAccess`, which the host
 * supplies. Everything about locations belongs to the vault and goes through the plugin; at a
 * character's scope the locations are shown read-only.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Platform } from "obsidian";
import type { CatalogScope } from "../../../core/content/catalog";
import { locationKey } from "../../../core/sources";
import type { LocationRef, SourceKey } from "../../../core/types";
import { sessionLoginToken } from "../../github-auth";
import { signInFor } from "../../source-actions";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { AddSourceScreen } from "./AddSourceScreen";
import { CreateSourceScreen } from "./CreateSourceScreen";
import { LocationDetailScreen } from "./LocationDetailScreen";
import { Badge, moveItem, OverrideDot, ReorderableRow, Tag, useCatalogVersion, useDragOrder } from "./parts";
import { PatchesScreen, type PatchConfigAccess } from "./PatchesScreen";
import { Pushed, type PushedScreen } from "./pushed";
import { SourceDetailScreen } from "./SourceDetailScreen";
import { moveKey, sourcesView, type LocationRow, type SourceRow, type SourcesView } from "./sources";

/** How the scope's switches and order are changed: the plugin settings for the vault, `sources.5e` for a character. */
export interface SourceConfigAccess {
  /** The scope's locations, the character's first: their pins and auth. */
  locations: readonly LocationRef[];
  setEnabled(key: SourceKey, on: boolean): void;
  /** Every source's key in the order the screen now shows, the top loaded first. */
  setOrder(keys: SourceKey[]): void;
}

export interface SourcesScreenProps {
  scope: CatalogScope;
  /** "Vault-Wide", or the character's name. */
  subtitle: string;
  access: SourceConfigAccess;
  /** For a source's optional rules, which push the Patches screen. */
  patchAccess: PatchConfigAccess;
  /** At a character's scope. */
  character?: { name: string };
  onBack: () => void;
  /** Shown when the character overrides the vault's sources. */
  onReset?: () => void;
}

/** A screen pushed over the list. */
type Entry = { screen: "source"; key: SourceKey } | { screen: "location"; key: string } | { screen: "add" } | { screen: "create" } | { screen: "patches"; source: SourceKey };

export function SourcesScreen(props: SourcesScreenProps): ReactNode {
  const { scope, character } = props;
  const { plugin } = usePlugin();
  useCatalogVersion();
  const [stack, setStack] = useState<Entry[]>([]);
  const [, rebuilt] = useState(0);

  // Who shares which entries needs the scope's index; the vault's is built on demand.
  useEffect(() => {
    if (scope === "vault" && !plugin.vaultIndex) void plugin.indexFor().then(() => rebuilt((n) => n + 1));
  }, [plugin, scope]);

  const push = (next: Entry) => setStack((s) => [...s, next]);
  const pop = () => setStack((s) => s.slice(0, -1));
  const view = useSourcesView(scope, props.access, !!character);
  const backTo = (i: number) => {
    const under = stack[i - 1];
    if (!under) return "Sources";
    if (under.screen === "source") return view.rows.find((r) => r.key === under.key)?.name ?? "the source";
    if (under.screen === "location") return view.locations.find((l) => l.key === under.key)?.name ?? "the location";
    return "Sources";
  };

  /** What a pushed entry draws; nothing for a source or location that has since gone. */
  const screenFor = (entry: Entry, i: number): PushedScreen | undefined => {
    switch (entry.screen) {
      case "source": {
        const row = view.rows.find((r) => r.key === entry.key);
        if (!row) return undefined;
        return {
          key: `source:${entry.key}`,
          title: row.name,
          render: () => (
            <SourceDetailScreen
              scope={scope}
              row={row}
              view={view}
              access={props.access}
              character={character}
              backTo={backTo(i)}
              onBack={pop}
              onLocation={(key) => push({ screen: "location", key })}
              onPatches={() => push({ screen: "patches", source: row.key })}
            />
          ),
        };
      }
      case "location": {
        const row = view.locations.find((l) => l.key === entry.key);
        if (!row) return undefined;
        return {
          key: `location:${entry.key}`,
          title: row.name,
          render: () => (
            <LocationDetailScreen row={row} view={view} access={props.access} character={character} backTo={backTo(i)} onBack={pop} onRemoved={() => setStack([])} />
          ),
        };
      }
      case "add":
        return { key: "add", title: "Add a source", render: () => <AddSourceScreen onBack={pop} onAdded={() => setStack([])} onCreate={() => push({ screen: "create" })} /> };
      case "create":
        // A source just made replaces the add flow with its own detail, so back comes out on the list.
        return { key: "create", title: "Create a source", render: () => <CreateSourceScreen onBack={pop} onCreated={(key) => setStack([{ screen: "source", key }])} /> };
      case "patches":
        return {
          key: `patches:${entry.source}`,
          title: "Optional rules",
          render: () => (
            <PatchesScreen
              scope={scope}
              subtitle={props.subtitle}
              access={props.patchAccess}
              {...(character ? { character } : {})}
              backTo={backTo(i)}
              focus={entry.source}
              onBack={pop}
            />
          ),
        };
    }
  };
  const screens: PushedScreen[] = [];
  for (const [i, entry] of stack.entries()) {
    const screen = screenFor(entry, i);
    if (!screen) break;
    screens.push(screen);
  }

  return (
    <Pushed screens={screens} onPop={(depth) => setStack((s) => s.slice(0, depth))}>
      <SourcesList {...props} view={view} onOpenSource={(key) => push({ screen: "source", key })} onOpenLocation={(key) => push({ screen: "location", key })} onAdd={() => push({ screen: "add" })} />
    </Pushed>
  );
}

/** The scope's sources and locations as the screens show them, from the catalog. */
function useSourcesView(scope: CatalogScope, access: SourceConfigAccess, atCharacter: boolean): SourcesView {
  const { plugin } = usePlugin();
  const catalog = plugin.catalog;
  const refs = new Map<string, LocationRef>();
  for (const l of access.locations) if (!refs.has(locationKey(l))) refs.set(locationKey(l), l);
  return sourcesView({
    sources: catalog.sources(scope),
    locations: catalog.locations(scope),
    refs,
    ...(atCharacter ? { vaultSources: catalog.sources("vault") } : {}),
    abbreviation: (id) => catalog.sourcebook(id, scope)?.abbreviation ?? catalog.sourcebook(id)?.abbreviation,
    shared: (key) => catalog.shared(key, scope),
    signedIn: !!sessionLoginToken(),
    desktop: Platform.isDesktopApp,
    since: (key) => plugin.settings.locationDates?.[key]?.since,
  });
}

function SourcesList({
  subtitle,
  access,
  character,
  onBack,
  onReset,
  view,
  onOpenSource,
  onOpenLocation,
  onAdd,
}: SourcesScreenProps & { view: SourcesView; onOpenSource: (key: SourceKey) => void; onOpenLocation: (key: string) => void; onAdd: () => void }): ReactNode {
  const { plugin } = usePlugin();
  const [reordering, setReordering] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const keys = view.rows.map((r) => r.key);
  const empty = view.locations.length === 0 && view.rows.length === 0;
  const onGripDown = useDragOrder((from, to) => access.setOrder(moveItem(keys, from, to)));

  return (
    <div className="dg-cm dg-cm-sources" data-screen="sources" ref={root}>
      <header className="dg-cm-head">
        <button className="dg-cm-back dg-cm-icon-button" aria-label="Back to Content Management" onClick={onBack}>
          <Icon name="chevron-left" />
        </button>
        <div className="dg-cm-titles">
          <h2 className="dg-cm-title">Sources</h2>
          <p className="dg-cm-subtitle dg-cm-books-sub">
            <em>{subtitle}</em> · {view.on} of {view.rows.length} on
          </p>
        </div>
        <div className="dg-cm-card-tools">
          {view.errors > 0 && <Badge state="error" icon="dg-status-error" count={view.errors} label={`${view.errors} with entries that failed to load`} />}
          {view.fresh > 0 && <Badge state="new" icon="dg-status-new" count={view.fresh} label={`${view.fresh} new`} />}
          {view.missing > 0 && <Badge state="missing" icon="dg-status-missing" count={view.missing} label={`${view.missing} missing`} />}
          {onReset && (
            <button className="dg-cm-reset dg-cm-icon-button" aria-label="Reset sources to the vault's settings" onClick={onReset}>
              <Icon name="dg-reset-to-vault" />
            </button>
          )}
          {!character && (
            <button className="dg-cm-add dg-cm-icon-button" aria-label="Add a source" onClick={onAdd}>
              <Icon name="plus" />
            </button>
          )}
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
          Sources supply your content. When two supply the same thing, the one higher up wins.
        </p>

        {empty ? (
          <section className="dg-cm-panel dg-cm-sources-empty">
            <p>No sources yet. Add a GitHub repo, a folder in your vault or a zip to get content.</p>
            {!character && (
              <button className="dg-cm-primary dg-cm-pill" onClick={onAdd}>
                Add a source
              </button>
            )}
          </section>
        ) : (
          <>
            <section className="dg-cm-patch-section" aria-labelledby="dg-cm-source-list">
              <header className="dg-cm-section-head">
                <h3 className="dg-cm-section-label" id="dg-cm-source-list">
                  Sources
                </h3>
                {view.rows.length > 1 && (
                  <button className="dg-cm-reorder dg-cm-pill" aria-pressed={reordering} onClick={() => setReordering((r) => !r)}>
                    {reordering ? "Done" : "Reorder"}
                  </button>
                )}
              </header>
              {view.rows.length === 0 ? (
                <p className="dg-cm-empty">None of your locations holds a source yet.</p>
              ) : (
                <ul className="dg-cm-panel dg-cm-patch-list">
                  {view.rows.map((row, i) => (
                    <li key={row.key}>
                      <ReorderableRow
                        name={row.name}
                        enabled={row.enabled}
                        reordering={reordering}
                        canUp={i > 0}
                        canDown={i < view.rows.length - 1}
                        onToggle={() => access.setEnabled(row.key, !row.enabled)}
                        onOpen={() => onOpenSource(row.key)}
                        onMove={(delta) => access.setOrder(moveKey(keys, i, delta))}
                        onGripDown={onGripDown}
                      >
                        <SourceRowText row={row} marked={!!character && row.differs} />
                      </ReorderableRow>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="dg-cm-patch-section" aria-labelledby="dg-cm-locations">
              <header className="dg-cm-section-head">
                <h3 className="dg-cm-section-label" id="dg-cm-locations">
                  Where they come from
                </h3>
              </header>
              {character && <p className="dg-cm-explainer">Locations are managed for the whole vault.</p>}
              <ul className="dg-cm-panel dg-cm-location-list">
                {view.locations.map((location) => (
                  <li key={location.key}>
                    <LocationRowView
                      row={location}
                      readOnly={!!character}
                      onOpen={() => onOpenLocation(location.key)}
                      onUpdate={() => location.view.updateAvailable && void plugin.repinLocation(location.key, location.view.updateAvailable)}
                      onSignIn={() => signInFor(plugin, location.ref)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}

        <p className="dg-cm-hint">Tap a source for its books and details · tap a location for versions and access</p>
      </div>
    </div>
  );
}

function SourceRowText({ row, marked }: { row: SourceRow; marked: boolean }): ReactNode {
  return (
    <span className="dg-cm-book-text">
      <span className="dg-cm-book-name">
        {marked && <OverrideDot />}
        <span className="dg-cm-source-name">{row.name}</span>
        {row.ruleset && <span className="dg-cm-tag">{row.ruleset}</span>}
      </span>
      <span className="dg-cm-book-meta dg-cm-source-meta">
        <span className="dg-cm-source-where">{row.where}</span>
        {row.books.length > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="dg-cm-source-where">{row.books.join(", ")}</span>
          </>
        )}
      </span>
      {row.tag && (
        <span className="dg-cm-book-meta">
          <Tag state={row.tag.state}>{row.tag.text}</Tag>
        </span>
      )}
    </span>
  );
}

/** A location's kind as its tile's icon. */
export function LocationIcon({ type }: { type: LocationRow["type"] }): ReactNode {
  return (
    <span className="dg-cm-kind-tile" aria-hidden="true">
      <Icon name={`dg-location-${type}`} />
    </span>
  );
}

function LocationRowView({ row, readOnly, onOpen, onUpdate, onSignIn }: { row: LocationRow; readOnly: boolean; onOpen: () => void; onUpdate: () => void; onSignIn: () => void }): ReactNode {
  return (
    <div className="dg-cm-location">
      <button className="dg-cm-location-open dg-cm-icon-button" onClick={onOpen}>
        <LocationIcon type={row.type} />
        <span className="dg-cm-book-text">
          <span className="dg-cm-book-name">
            <span className="dg-cm-source-name">{row.name}</span>
          </span>
          <span className="dg-cm-book-meta">{row.meta}</span>
        </span>
      </button>
      {!readOnly && row.action === "update" && (
        <button className="dg-cm-location-action dg-cm-pill" data-state="accent" onClick={onUpdate}>
          Update
        </button>
      )}
      {!readOnly && row.action === "sign-in" && (
        <button className="dg-cm-location-action dg-cm-pill" data-state="missing" onClick={onSignIn}>
          Sign in
        </button>
      )}
    </div>
  );
}
