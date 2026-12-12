/**
 * One location (the sources screen spec's Location detail): where it is and who can read it,
 * its version (a GitHub repo's pin and any newer release, a zip's snapshot, a URL's download,
 * or a live folder), the sources found in it with their switches, and removing it. Pushed in
 * place of the Sources screen. Locations are the vault's: at a character's scope the screen
 * reads the same, with nothing that changes the location.
 *
 * Opening it on a GitHub repo checks for a newer release there and then; an update found is
 * read at its new version, without recording anything, so the card can say what it would change.
 */

import { useEffect, useState, type ReactNode } from "react";
import { Notice } from "obsidian";
import type { LocationRef } from "../../../core/types";
import { isVersionTag } from "../../../core/source-version";
import { ConfirmModal } from "../../modals/confirm";
import { canOpenLocation, openLocation, pickZip, signInFor } from "../../source-actions";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { sinceLabel } from "./model";
import { Switch } from "./parts";
import type { SourceConfigAccess } from "./SourcesScreen";
import { LOCATION_KINDS, shortDate, updateSummary, type LocationRow, type SourcesView } from "./sources";
import { VersionPicker } from "./VersionPicker";
import { Pushed, type PushedScreen } from "./pushed";

export function LocationDetailScreen({
  row,
  view,
  access,
  character,
  backTo,
  onBack,
  onRemoved,
}: {
  row: LocationRow;
  view: SourcesView;
  access: SourceConfigAccess;
  character?: { name: string };
  backTo: string;
  onBack: () => void;
  /** After the location is removed: back to the list. */
  onRemoved: () => void;
}): ReactNode {
  const { plugin, app } = usePlugin();
  const [picking, setPicking] = useState(false);
  const location = row.view;
  const ref = row.ref;
  const vaultOwned = !character && !!ref && location.from === "vault";
  const sources = view.rows.filter((r) => r.location?.key === row.key);
  const dates = plugin.settings.locationDates?.[row.key];
  const fail = (e: unknown) => new Notice(`Couldn't do that: ${e instanceof Error ? e.message : String(e)}`);

  // Checking for updates happens when this screen opens; it never applies anything.
  useEffect(() => {
    if (ref?.type === "github" && isVersionTag(ref.pin)) void plugin.checkLocation(ref);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.key]);

  const pushed: PushedScreen[] =
    picking && ref
      ? [
          {
            key: "versions",
            title: "Versions",
            render: () => (
              <VersionPicker
                location={ref}
                {...(ref.pin ? { current: ref.pin } : {})}
                onBack={() => setPicking(false)}
                onPick={(pin) => {
                  setPicking(false);
                  if (pin !== ref.pin) void plugin.repinLocation(row.key, pin).catch(fail);
                }}
              />
            ),
          },
        ]
      : [];

  const remove = async () => {
    if (!ref) return;
    const n = sources.length;
    const ok = await ConfirmModal.ask(
      app,
      "Remove this location?",
      `This removes ${row.name} and its ${n} ${n === 1 ? "source" : "sources"} from the vault. Characters keep their notes; options from these sources show as missing.`,
      "Remove",
    );
    if (!ok) return;
    onRemoved();
    await plugin.removeVaultLocation(ref).catch(fail);
  };

  const [title, subtitle] = headings(row, ref);

  return (
    <Pushed screens={pushed} onPop={() => setPicking(false)}>
      <div className="dg-cm dg-cm-sources" data-screen="location-detail">
        <header className="dg-cm-head">
          <button className="dg-cm-back dg-cm-icon-button" aria-label={`Back to ${backTo}`} onClick={onBack}>
            <Icon name="chevron-left" />
          </button>
          <div className="dg-cm-titles">
            <h2 className="dg-cm-title dg-cm-wrap">{title}</h2>
            <p className="dg-cm-subtitle dg-cm-plain">{subtitle}</p>
          </div>
          {canOpenLocation(location) && (
            <div className="dg-cm-card-tools">
              <button className="dg-cm-icon-button" aria-label={location.type === "github" ? "Open on GitHub" : "Show in the file explorer"} onClick={() => openLocation(app, location)}>
                <Icon name="dg-open-location" />
              </button>
            </div>
          )}
        </header>

        <div className="dg-cm-edit-body dg-cm-books-body">
          <VersionArea row={row} locationRef={ref} vaultOwned={vaultOwned} since={dates?.since} onPick={() => setPicking(true)} onFail={fail} />

          <section className="dg-cm-patch-section" aria-labelledby="dg-cm-location-sources">
            <header className="dg-cm-section-head">
              <h3 className="dg-cm-section-label" id="dg-cm-location-sources">
                Sources in this {location.type === "github" ? "repo" : location.type === "zip" ? "zip" : location.type === "url" ? "file" : "folder"}
              </h3>
            </header>
            {sources.length === 0 ? (
              <p className="dg-cm-empty">{location.errors[0] ?? "No sources found here yet."}</p>
            ) : (
              <ul className="dg-cm-panel">
                {sources.map((s) => (
                  <li key={s.key} className="dg-cm-setting">
                    <span className="dg-cm-book-text">
                      <span className="dg-cm-book-name">
                        <span className="dg-cm-source-name">{s.name}</span>
                        {s.ruleset && <span className="dg-cm-tag">{s.ruleset}</span>}
                      </span>
                      <span className="dg-cm-book-meta dg-cm-mono">{manifestPath(s.dir)}</span>
                    </span>
                    <Switch on={s.enabled} label={`${s.enabled ? "Turn off" : "Turn on"} ${s.name}`} onToggle={() => access.setEnabled(s.key, !s.enabled)} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <dl className="dg-cm-panel dg-cm-details">
            <div>
              <dt>Access</dt>
              <dd>{accessLabel(ref ?? location)}</dd>
            </div>
            <div>
              <dt>Added</dt>
              <dd>{dates?.added ? shortDate(dates.added) : "—"}</dd>
            </div>
            {location.type === "github" && (
              <div>
                <dt>Last checked</dt>
                <dd>{plugin.locationChecked.has(row.key) ? sinceLabel(plugin.locationChecked.get(row.key)!, Date.now()) : "Not this session"}</dd>
              </div>
            )}
          </dl>

          {vaultOwned ? (
            <div className="dg-cm-actions">
              <button className="dg-cm-action dg-cm-tile" data-danger onClick={() => void remove()}>
                Remove this location
              </button>
              <p className="dg-cm-hint">
                Removes its {sources.length} {sources.length === 1 ? "source" : "sources"} from the vault. Characters keep their notes; options from these sources show as missing.
              </p>
            </div>
          ) : (
            <p className="dg-cm-hint">Locations are managed for the whole vault.</p>
          )}
        </div>
      </div>
    </Pushed>
  );
}

/** The title and the line under it: a repo's name over its owner, a folder's path, a file's name over where it is. */
function headings(row: LocationRow, ref: LocationRef | undefined): [string, string] {
  const kind = LOCATION_KINDS[row.type];
  const location = row.view.location;
  if (row.type === "github") {
    const [owner, repo] = location.split("/");
    return [repo ?? location, [kind, owner, ref?.auth ? "private" : "public"].join(" · ")];
  }
  if (row.type === "vault" || row.type === "path") {
    const parent = location.split("/").slice(0, -1).join("/");
    return [location, parent ? `${kind} · in ${parent}` : kind];
  }
  const where = /^https?:\/\//i.test(location) ? (location.split("/")[2] ?? location) : location.split("/").slice(0, -1).join("/") || "the vault";
  return [row.name, `${kind} · ${where}`];
}

/** Where a source's manifest is, from its location's root. */
function manifestPath(dir: string | undefined): string {
  return dir ? `/${dir}/dragonglass.json` : "/dragonglass.json";
}

function accessLabel(location: Pick<LocationRef, "type" | "location"> & { auth?: LocationRef["auth"] }): string {
  switch (location.type) {
    case "github":
      return location.auth?.type === "oauth" ? "Private, with your GitHub login" : location.auth?.type === "token" ? "Private, with an access token" : "Public, no sign-in needed";
    case "vault":
      return "A folder in this vault";
    case "path":
      return "A folder on this computer (desktop only)";
    case "zip":
      return /^https?:\/\//i.test(location.location) ? "Downloaded" : /^(\/|\\|[A-Za-z]:)/.test(location.location) ? "A file on this computer" : "A file in this vault";
    case "url":
      return "Downloaded";
  }
}

/** The location's version: a repo's pin, a zip's snapshot, a URL's download, or a live folder. */
function VersionArea({
  row,
  locationRef: ref,
  vaultOwned,
  since,
  onPick,
  onFail,
}: {
  row: LocationRow;
  locationRef?: LocationRef;
  vaultOwned: boolean;
  since?: string;
  onPick: () => void;
  onFail: (e: unknown) => void;
}): ReactNode {
  const { plugin, app } = usePlugin();
  const location = row.view;
  switch (location.type) {
    case "github":
      if (row.action === "sign-in")
        return (
          <section className="dg-cm-notice" data-state="missing">
            <h3 className="dg-cm-notice-title">This repo is private</h3>
            <p>Sign in to GitHub to load its sources and check it for updates.</p>
            <button className="dg-cm-pill dg-cm-notice-action" onClick={() => signInFor(plugin, ref)}>
              Sign in to GitHub
            </button>
          </section>
        );
      return <GithubVersion row={row} since={since} vaultOwned={vaultOwned} onPick={onPick} onFail={onFail} />;
    case "vault":
    case "path":
      return (
        <div className="dg-cm-panel dg-cm-version">
          <p>Live: changes in the folder apply straight away.</p>
        </div>
      );
    case "zip":
    case "url": {
      const remote = location.type === "url" || /^https?:\/\//i.test(location.location);
      const again = async () => {
        if (remote) return plugin.refetchLocation(row.key);
        const picked = await pickZip(app);
        if (!picked || !ref) return;
        if (picked === ref.location) await plugin.refetchLocation(row.key);
        else await plugin.repointVaultLocation(ref, { type: "zip", location: picked });
      };
      return (
        <div className="dg-cm-panel dg-cm-version">
          <p>{remote ? `Downloaded ${since ? shortDate(since) : ""}`.trim() : since ? `Snapshot from ${shortDate(since)}` : "A snapshot: it changes only when you replace it."}</p>
          {vaultOwned && (
            <button className="dg-cm-action dg-cm-tile" onClick={() => void again().catch(onFail)}>
              {remote ? "Download again" : "Replace with a newer zip…"}
            </button>
          )}
        </div>
      );
    }
  }
}

/** A repo's pin, any newer release and what it would change, and a way to another version. */
function GithubVersion({ row, since, vaultOwned, onPick, onFail }: { row: LocationRow; since?: string; vaultOwned: boolean; onPick: () => void; onFail: (e: unknown) => void }): ReactNode {
  const { plugin, app } = usePlugin();
  const location = row.view;
  const to = location.updateAvailable;
  const [summary, setSummary] = useState<string>();

  useEffect(() => {
    setSummary(undefined);
    if (!to || !row.ref) return;
    let live = true;
    const current = plugin.catalog
      .sources("vault")
      .filter((s) => location.sources.includes(s.key))
      .map((s) => ({ id: s.id, name: s.name }));
    void plugin.sources.peek({ ...row.ref, pin: to }).then((read) => {
      if (!live || read.error) return;
      setSummary(updateSummary(current, read.sources.map((d) => ({ id: d.id, name: d.manifest.name }))) || undefined);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [to, row.key]);

  return (
    <div className="dg-cm-panel dg-cm-version">
      <div className="dg-cm-version-line">
        <strong>{location.pin ? `Pinned to ${/^[0-9a-f]{40}$/i.test(location.pin) ? location.pin.slice(0, 7) : location.pin}` : "Not pinned: follows the default branch"}</strong>
        {since && <span className="dg-cm-book-meta">since {shortDate(since)}</span>}
      </div>
      {to && (
        <div className="dg-cm-update" data-state="accent">
          <strong>{to} is available</strong>
          {summary && <p>{summary}</p>}
          <div className="dg-cm-update-actions">
            {vaultOwned && (
              <button className="dg-cm-primary dg-cm-pill" onClick={() => void plugin.repinLocation(row.key, to).catch(onFail)}>
                Update to {to}
              </button>
            )}
            <button className="dg-cm-action dg-cm-tile" onClick={() => openLocation(app, location, to)}>
              Release notes
            </button>
          </div>
        </div>
      )}
      {vaultOwned && (
        <button className="dg-cm-link-row dg-cm-icon-button" onClick={onPick}>
          <span className="dg-cm-book-meta">Use a different version</span>
          <span className="dg-cm-version-more">
            Releases, branches, commits
            <Icon name="chevron-right" />
          </span>
        </button>
      )}
    </div>
  );
}
