/**
 * One source (the sources screen spec's Source detail): its switch, whatever it needs saying
 * about it (entries that failed, why it is missing, that it is new, which entries it shares
 * and with whom), its sourcebooks, its optional rules, and its details. Pushed in place of the
 * Sources screen; its location and its rules push their own screens on top.
 */

import { useId, useRef, useState, type ReactNode } from "react";
import { Notice } from "obsidian";
import type { CatalogScope, SharedEntries } from "../../../core/content/catalog";
import { matchesFilter } from "../../../core/content/source-filter";
import { locationKey } from "../../../core/sources";
import type { Diagnostic } from "../../../core/types";
import { pickLocalPath, pickVaultFolder, pickZip, signInFor } from "../../source-actions";
import { openContentBrowser } from "../browser/open-content-browser";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { SourcebookCard } from "../sourcebook-card";
import { SettingRow, StatusCard, Transient, useWiderThan } from "./parts";
import type { SourceConfigAccess } from "./SourcesScreen";
import { entriesLabel, ordinal, type SourceRow, type SourcesView } from "./sources";

/** How many of a card's entries or errors show before "+N more" or "Show all". */
const SHOWN_ENTRIES = 4;
const SHOWN_ERRORS = 5;

/** At this width and above, a sourcebook's card is a popover beside its row rather than a sheet. */
const POPOVER_WIDTH = 600;

export function SourceDetailScreen({
  scope,
  row,
  view,
  access,
  character,
  backTo,
  onBack,
  onLocation,
  onPatches,
}: {
  scope: CatalogScope;
  row: SourceRow;
  view: SourcesView;
  access: SourceConfigAccess;
  character?: { name: string };
  backTo: string;
  onBack: () => void;
  onLocation: (key: string) => void;
  onPatches: () => void;
}): ReactNode {
  const { plugin, app } = usePlugin();
  const catalog = plugin.catalog;
  const source = catalog.sources(scope).find((s) => s.key === row.key);
  const shared = catalog.shared(row.key, scope);
  const rules = catalog.patches(scope).filter((p) => p.kind === "shipped" && p.source === row.key);
  const place = view.rows.findIndex((r) => r.key === row.key) + 1;
  const ruleset = row.ruleset ? `${row.ruleset} rules · ` : "";
  const filter = catalog.filter(scope).filter;
  const books = (source?.sourcebooks ?? []).map((id) => {
    const book = catalog.sourcebook(id, scope);
    const allowed = matchesFilter(filter, { id, label: book?.abbreviation ?? id, name: book?.name ?? id, ...(book?.ruleset ? { ruleset: book.ruleset } : {}) });
    return { id, book, allowed };
  });
  const licence = books.map((b) => b.book?.license).find(Boolean);
  const [held, setHeld] = useState<{ id: string; anchor?: DOMRect }>();
  const root = useRef<HTMLDivElement>(null);
  const wide = useWiderThan(root, POPOVER_WIDTH);
  const heldBook = held && books.find((b) => b.id === held.id);

  return (
    <div className="dg-cm dg-cm-sources" data-screen="source-detail" ref={root}>
      <header className="dg-cm-head">
        <button className="dg-cm-back dg-cm-icon-button" aria-label={`Back to ${backTo}`} onClick={onBack}>
          <Icon name="chevron-left" />
        </button>
        <div className="dg-cm-titles">
          <h2 className="dg-cm-title">{row.name}</h2>
          <p className="dg-cm-subtitle dg-cm-plain">
            {ruleset}
            {ordinal(place)} of {view.rows.length} in load order
          </p>
        </div>
      </header>

      <div className="dg-cm-edit-body dg-cm-books-body">
        <ul className="dg-cm-panel dg-cm-settings">
          <SettingRow
            label="On"
            hint={
              row.enabled
                ? `Its content is loaded ${character ? `for ${character.name}` : "in this vault"}`
                : "Kept, but none of its content is loaded"
            }
            on={row.enabled}
            onToggle={() => access.setEnabled(row.key, !row.enabled)}
          />
        </ul>

        {row.errors > 0 && <ErrorCard errors={source?.errors ?? []} />}
        {row.missing && <MissingCard row={row} atCharacter={!!character} />}
        {row.isNew && (
          <StatusCard state="new" icon="dg-status-new" title={arrival(row)}>
            <p>New sources arrive turned off, so nothing changes until you turn this one on.</p>
          </StatusCard>
        )}
        {shared.map((s) => (
          <SharedCard key={`${s.with.key}:${s.wins}`} shared={s} />
        ))}

        {books.length > 0 && (
          <section className="dg-cm-patch-section" aria-labelledby="dg-cm-source-books">
            <header className="dg-cm-section-head">
              <h3 className="dg-cm-section-label" id="dg-cm-source-books">
                Sourcebooks
              </h3>
            </header>
            <ul className="dg-cm-panel">
              {books.map(({ id, book, allowed }) => (
                <li key={id}>
                  <BookRowButton
                    abbreviation={book?.abbreviation ?? id}
                    name={book?.name ?? id}
                    meta={[book?.category, allowed ? "allowed" : "hidden"].filter(Boolean).join(" · ")}
                    onOpen={(anchor) => setHeld({ id, ...(anchor ? { anchor } : {}) })}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}

        {rules.length > 0 && (
          <div className="dg-cm-panel">
            <button className="dg-cm-link-row dg-cm-icon-button" onClick={onPatches}>
              <span className="dg-cm-book-text">
                <span className="dg-cm-book-name">Optional rules</span>
                <span className="dg-cm-book-meta">
                  {rules.length} come with this source · {rules.filter((p) => p.enabled).length} on · set in Patches
                </span>
              </span>
              <Icon name="chevron-right" />
            </button>
          </div>
        )}

        <dl className="dg-cm-panel dg-cm-details">
          <div>
            <dt>Manifest id</dt>
            <dd className="dg-cm-mono">{source?.id ?? row.key}</dd>
          </div>
          <div>
            <dt>Version</dt>
            <dd>{source?.version ? shortVersion(source.version) : "—"}</dd>
          </div>
          <div>
            <dt>Entries</dt>
            <dd>{source?.elementCount ? source.elementCount.toLocaleString() : "—"}</dd>
          </div>
          <div>
            <dt>Licence</dt>
            <dd>{licence ?? "—"}</dd>
          </div>
          {row.location && (
            <div>
              <dt>Location</dt>
              <dd>
                <button className="dg-cm-inline-link dg-cm-icon-button" onClick={() => onLocation(row.location!.key)}>
                  <span className="dg-cm-source-where">{row.where}</span>
                  <Icon name="chevron-right" />
                </button>
              </dd>
            </div>
          )}
        </dl>

        <p className="dg-cm-hint">Sources can be turned off, but they're removed with their location.</p>
      </div>

      {heldBook && (
        <Transient mode={wide ? "popover" : "sheet"} anchor={held?.anchor} doc={root.current?.ownerDocument ?? document} labelledBy="dg-cm-held-book" onClose={() => setHeld(undefined)}>
          <SourcebookCard
            book={{
              id: heldBook.id,
              name: heldBook.book?.name ?? heldBook.id,
              ...(heldBook.book?.abbreviation ? { abbreviation: heldBook.book.abbreviation } : {}),
              ...(heldBook.book?.category ? { category: heldBook.book.category } : {}),
              ...(heldBook.book?.ruleset ? { ruleset: heldBook.book.ruleset } : {}),
              ...(heldBook.book?.description ? { description: heldBook.book.description } : {}),
              ...(heldBook.book?.license ? { license: heldBook.book.license } : {}),
            }}
            status={heldBook.allowed ? "allowed" : "hidden"}
            suppliers={catalog.entity(heldBook.id, scope)?.suppliers.map((s) => s.name) ?? [row.name]}
            onBrowse={() => {
              setHeld(undefined);
              openContentBrowser(app, { sourcebook: heldBook.id });
            }}
            headingId="dg-cm-held-book"
          />
        </Transient>
      )}
    </div>
  );
}

/** Where a new source came from: "Arrived with 5.2.2", "Found in this folder". */
function arrival(row: SourceRow): string {
  const location = row.location;
  if (location?.type === "github" && location.pin) return `Arrived with ${location.pin}`;
  if (location?.type === "vault" || location?.type === "path") return "Found in this folder";
  return "New since its location was added";
}

/** A pinned commit reads as its first seven characters, a content hash as its first eight; a tag as it is. */
function shortVersion(version: string): string {
  if (/^[0-9a-f]{40}$/i.test(version)) return version.slice(0, 7);
  const hash = /^sha256:([0-9a-f]{8})/i.exec(version);
  return hash ? `content ${hash[1]}` : version;
}

function BookRowButton({ abbreviation, name, meta, onOpen }: { abbreviation: string; name: string; meta: string; onOpen: (anchor?: DOMRect) => void }): ReactNode {
  const ref = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <button className="dg-cm-link-row dg-cm-icon-button" ref={ref} aria-describedby={id} onClick={() => onOpen(ref.current?.getBoundingClientRect())}>
      <span className="dg-cm-abbr-tile" aria-hidden="true">
        {abbreviation}
      </span>
      <span className="dg-cm-book-text">
        <span className="dg-cm-book-name">{name}</span>
        <span className="dg-cm-book-meta" id={id}>
          {meta}
        </span>
      </span>
      <Icon name="chevron-right" />
    </button>
  );
}

/** Entries that failed to load, from the source's diagnostics: the first few, then all of them. */
function ErrorCard({ errors }: { errors: readonly Diagnostic[] }): ReactNode {
  const [all, setAll] = useState(false);
  const shown = all ? errors : errors.slice(0, SHOWN_ERRORS);
  return (
    <StatusCard state="error" icon="dg-status-error" title={`${entriesLabel(errors.length)} failed to load`}>
      <p>The rest of the source loaded. These entries are left out until the source fixes them.</p>
      <ul className="dg-cm-diagnostics">
        {shown.map((d, i) => (
          <li key={i}>
            {d.subject && <span className="dg-cm-mono">{d.subject}</span>}
            <span>{d.message}</span>
          </li>
        ))}
      </ul>
      {errors.length > SHOWN_ERRORS && (
        <button className="dg-cm-pill dg-cm-notice-action" onClick={() => setAll((a) => !a)}>
          {all ? "Show fewer" : `Show all ${errors.length}`}
        </button>
      )}
    </StatusCard>
  );
}

/** Why a source can't be loaded, with the one thing that would fix it. */
function MissingCard({ row, atCharacter }: { row: SourceRow; atCharacter: boolean }): ReactNode {
  const { plugin } = usePlugin();
  const location = row.location;
  const ref = location ? plugin.settings.locations.find((l) => locationKey(l) === location.key) : undefined;
  const vaultOwned = !!ref && !atCharacter;
  const fail = (e: unknown) => new Notice(`Couldn't do that: ${e instanceof Error ? e.message : String(e)}`);

  const locate = async () => {
    if (!ref) return;
    const picked = ref.type === "path" ? await pickLocalPath(ref.location) : await pickVaultFolder(plugin.app);
    if (picked) await plugin.repointVaultLocation(ref, { type: ref.type, location: picked }).catch(fail);
  };
  const chooseFile = async () => {
    if (!ref) return;
    if (ref.type === "url" || /^https?:\/\//i.test(ref.location)) {
      await plugin.refetchLocation(location!.key).catch(fail);
      return;
    }
    const picked = await pickZip(plugin.app);
    if (!picked) return;
    if (picked === ref.location) await plugin.refetchLocation(location!.key).catch(fail);
    else await plugin.repointVaultLocation(ref, { type: "zip", location: picked }).catch(fail);
  };

  let body: ReactNode;
  switch (row.missing) {
    case "sign-in":
      body = (
        <>
          <p>It's in a private repo, and this device isn't signed in to GitHub. Its settings are kept and it comes back once you are.</p>
          <button className="dg-cm-pill dg-cm-notice-action" onClick={() => signInFor(plugin, ref ?? undefined)}>
            Sign in to GitHub
          </button>
        </>
      );
      break;
    case "folder":
      body = (
        <>
          <p>Its folder isn't where it was. Its settings are kept and it comes back as it was once the folder is found.</p>
          {vaultOwned && (
            <button className="dg-cm-pill dg-cm-notice-action" onClick={() => void locate()}>
              Locate folder…
            </button>
          )}
        </>
      );
      break;
    case "file":
      body = (
        <>
          <p>Its file couldn't be read. Its settings are kept and it comes back as it was once it can be.</p>
          {vaultOwned && (
            <button className="dg-cm-pill dg-cm-notice-action" onClick={() => void chooseFile()}>
              {ref?.type === "url" ? "Download again" : "Choose the file again"}
            </button>
          )}
        </>
      );
      break;
    case "desktop":
      body = <p>Only available on desktop: it's a folder on another device's disk. It loads there as usual.</p>;
      break;
    default:
      body = (
        <>
          <p>{row.location?.errors[0] ?? "It couldn't be loaded."} Its settings are kept and it comes back as it was once it can be read.</p>
          {vaultOwned && (
            <button className="dg-cm-pill dg-cm-notice-action" onClick={() => void plugin.refetchLocation(location!.key).catch(fail)}>
              Try again
            </button>
          )}
        </>
      );
  }
  return (
    <StatusCard state="missing" icon="dg-status-missing" title="Missing">
      {body}
      {!vaultOwned && row.missing !== "sign-in" && row.missing !== "desktop" && <p>Locations are managed for the whole vault.</p>}
    </StatusCard>
  );
}

/** The entries this source shares with one other, and which of the two wins them. */
function SharedCard({ shared }: { shared: SharedEntries }): ReactNode {
  const { app } = usePlugin();
  const [all, setAll] = useState(false);
  const shown = all ? shared.entries : shared.entries.slice(0, SHOWN_ENTRIES);
  const more = shared.entries.length - shown.length;
  return (
    <StatusCard state="shared" icon="dg-status-shared" title={`${entriesLabel(shared.entries.length)} ${shared.entries.length === 1 ? "is" : "are"} also in ${shared.with.name}`}>
      <p>
        {shared.wins
          ? "This source is higher up, so its versions are used."
          : `${shared.with.name} is higher up, so its versions are used. Move this source above it to swap.`}
      </p>
      <div className="dg-cm-entry-chips">
        {shown.map((e) => (
          <button key={e.id} className="dg-cm-entry-chip dg-cm-icon-button" onClick={() => openContentBrowser(app, { entity: e.id })}>
            {e.name}
          </button>
        ))}
        {more > 0 && (
          <button className="dg-cm-entry-chip dg-cm-icon-button" data-more onClick={() => setAll(true)}>
            +{more} more
          </button>
        )}
      </div>
    </StatusCard>
  );
}
