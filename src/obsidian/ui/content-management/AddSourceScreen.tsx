/**
 * Adding a source (the sources screen spec's add flow): one screen built up in stages. Paste a
 * link, or choose a vault folder, a zip or (on a desktop) a folder on this computer; the place
 * is read as soon as it makes sense, without adding anything, and what it holds is listed to
 * pick from. A GitHub repo starts at its latest release. The picked sources arrive on, at the
 * top of the list, so they win over the ones already there. A source of your own starts here
 * too: Start a new source pushes the create flow.
 */

import { useEffect, useId, useState, type ReactNode } from "react";
import { Notice, Platform } from "obsidian";
import { parseLocationInput, sourceKey, type DiscoveredSource } from "../../../core/sources";
import type { LocationRef } from "../../../core/types";
import { pickLocalPath, pickVaultFolder, pickZip, signInFor } from "../../source-actions";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { CheckMark } from "./parts";
import { addLabel, checkLink, LOCATION_KINDS } from "./sources";
import { VersionPicker } from "./VersionPicker";
import { Pushed, type PushedScreen } from "./pushed";

/** How long typing pauses before the link is read. */
const READ_AFTER_MS = 400;

type Discovery =
  | { state: "loading" }
  | { state: "found"; sources: DiscoveredSource[] }
  | { state: "private" }
  | { state: "nothing" }
  | { state: "error"; message: string };

export function AddSourceScreen({ onBack, onAdded, onCreate }: { onBack: () => void; onAdded: () => void; onCreate: () => void }): ReactNode {
  const { plugin, app } = usePlugin();
  const [text, setText] = useState("");
  const [typed, setTyped] = useState("");
  const [chosen, setChosen] = useState<LocationRef>();
  const [pin, setPin] = useState<{ value?: string; latest: boolean }>();
  const [signedIn, setSignedIn] = useState(false);
  const [discovery, setDiscovery] = useState<Discovery>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const inputId = useId();

  useEffect(() => {
    const timer = window.setTimeout(() => setTyped(text), READ_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [text]);

  const check = chosen ? undefined : checkLink(parseLocationInput(typed), typed);
  const base = chosen ?? (check && "location" in check ? check.location : undefined);
  const location: LocationRef | undefined = base && {
    ...base,
    ...(base.type === "github" && (pin?.value ?? base.pin) ? { pin: pin?.value ?? base.pin } : {}),
    ...(signedIn && base.type === "github" ? { auth: { type: "oauth" as const } } : {}),
  };
  const locationId = location ? JSON.stringify(location) : "";
  const baseId = base ? `${base.type}:${base.location}:${base.pin ?? ""}` : "";

  // A new place starts again: at its latest release, if it is a repo pinned to nothing.
  useEffect(() => {
    setPin(undefined);
    setDiscovery(undefined);
    setSignedIn(false);
  }, [baseId]);

  useEffect(() => {
    if (!location) return;
    let live = true;
    setDiscovery({ state: "loading" });
    void (async () => {
      if (location.type === "github" && !location.pin && !pin) {
        const latest = await plugin.sources.latestRelease(location).catch(() => undefined);
        if (live) setPin({ ...(latest ? { value: latest } : {}), latest: true });
        // With no release to start from, the repo is read as it is.
        if (latest) return;
      }
      const read = await plugin.sources.peek(location);
      if (!live) return;
      if (read.error) {
        if (location.type === "github" && !location.auth && /404|401|not found|no access/i.test(read.error)) setDiscovery({ state: "private" });
        else if (/no Dragonglass sources found/i.test(read.error)) setDiscovery({ state: "nothing" });
        else setDiscovery({ state: "error", message: read.error });
        return;
      }
      if (!read.sources.length) {
        setDiscovery({ state: "nothing" });
        return;
      }
      setDiscovery({ state: "found", sources: read.sources });
      setPicked(new Set(read.sources.filter((d) => !have(d)).map((d) => d.id)));
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId]);

  const have = (d: DiscoveredSource) => !!location && plugin.settings.sources.some((e) => e.source === sourceKey(location, d.id));

  const pushed: PushedScreen[] =
    picking && location
      ? [
          {
            key: "versions",
            title: "Versions",
            render: () => (
              <VersionPicker
                location={location}
                {...(location.pin ? { current: location.pin } : {})}
                onBack={() => setPicking(false)}
                onPick={(value) => {
                  setPicking(false);
                  setPin({ value, latest: false });
                }}
              />
            ),
          },
        ]
      : [];

  const choose = async (type: "vault" | "zip" | "path") => {
    const path = type === "vault" ? await pickVaultFolder(app) : type === "zip" ? await pickZip(app) : await pickLocalPath();
    if (!path) return;
    setText("");
    setTyped("");
    setChosen({ type, location: path });
  };

  const found = discovery?.state === "found" ? discovery.sources : [];
  const addable = found.filter((d) => !have(d));
  const count = addable.filter((d) => picked.has(d.id)).length;
  const add = async () => {
    if (!location || !count) return;
    setAdding(true);
    try {
      await plugin.addPickedLocation(location, found, picked);
      new Notice(count === 1 ? `Added ${found.find((d) => picked.has(d.id))?.manifest.name}` : `Added ${count} sources`);
      onAdded();
    } catch (e) {
      new Notice(`Couldn't add it: ${e instanceof Error ? e.message : String(e)}`);
      setAdding(false);
    }
  };

  const desktop = Platform.isDesktopApp;
  const versionRow = location?.type === "github" && (
    <button className="dg-cm-link-row dg-cm-icon-button" onClick={() => setPicking(true)}>
      <span className="dg-cm-book-meta">Version</span>
      <span className="dg-cm-version-more">
        {location.pin ? (pin?.latest ? `Latest release · ${location.pin}` : location.pin) : "Default branch"}
        <Icon name="chevron-down" />
      </span>
    </button>
  );
  const linkError = check && "error" in check ? check.error : undefined;

  return (
    <Pushed screens={pushed} onPop={() => setPicking(false)}>
      <div className="dg-cm dg-cm-sources" data-screen="add-source">
        <header className="dg-cm-head">
          <button className="dg-cm-back dg-cm-icon-button" aria-label="Cancel and go back to Sources" onClick={onBack}>
            <Icon name="chevron-left" />
          </button>
          <div className="dg-cm-titles">
            <h2 className="dg-cm-title">Add a source</h2>
          </div>
        </header>

        <div className="dg-cm-edit-body dg-cm-books-body">
          <div className="dg-cm-field">
            <label className="dg-cm-section-label" htmlFor={inputId}>
              Paste a link
            </label>
            <div className="dg-cm-input" data-valid={(!chosen && !!base) || undefined} data-invalid={!!linkError || undefined}>
              <input
                id={inputId}
                type="text"
                spellCheck={false}
                autoComplete="off"
                placeholder="github.com/owner/repo"
                value={text}
                aria-invalid={!!linkError || undefined}
                aria-describedby={`${inputId}-hint`}
                onChange={(e) => {
                  setChosen(undefined);
                  setText(e.currentTarget.value);
                }}
              />
              {!chosen && base && <Icon name="check" className="dg-cm-input-ok" tooltip="Found" />}
            </div>
            <p className="dg-cm-field-hint" id={`${inputId}-hint`} data-state={linkError ? "error" : undefined}>
              {linkError ?? "A GitHub repo, or a direct link to a .zip"}
            </p>
          </div>

          <div className="dg-cm-field">
            <span className="dg-cm-section-label">Or choose</span>
            <div className="dg-cm-choices" data-columns={desktop ? 3 : 2}>
              <button className="dg-cm-choice dg-cm-tile" aria-pressed={chosen?.type === "vault"} onClick={() => void choose("vault")}>
                <Icon name="dg-location-vault" />
                Vault folder
              </button>
              <button className="dg-cm-choice dg-cm-tile" aria-pressed={chosen?.type === "zip"} onClick={() => void choose("zip")}>
                <Icon name="dg-location-zip" />
                Zip file
              </button>
              {desktop && (
                <button className="dg-cm-choice dg-cm-tile" aria-pressed={chosen?.type === "path"} onClick={() => void choose("path")}>
                  <Icon name="dg-location-path" />
                  Local path
                </button>
              )}
            </div>
            {chosen && (
              <p className="dg-cm-field-hint">
                {LOCATION_KINDS[chosen.type]}: <span className="dg-cm-mono">{chosen.location}</span>
              </p>
            )}
            <button className="dg-cm-link-row dg-cm-tile dg-cm-icon-button dg-cm-start-new" onClick={onCreate}>
              <Icon name="dg-source-new" />
              <span className="dg-cm-book-text">
                <span className="dg-cm-book-name">Start a new source</span>
                <span className="dg-cm-book-meta">An empty source of your own, to write content into</span>
              </span>
              <Icon name="chevron-right" />
            </button>
          </div>

          {location && discovery && (
            <section className="dg-cm-panel dg-cm-found" aria-live="polite">
              {discovery.state === "loading" && (
                <p className="dg-cm-found-head dg-cm-loading">
                  <span className="dg-cm-spinner" aria-hidden="true" />
                  Looking for sources…
                </p>
              )}
              {discovery.state === "private" && (
                <div className="dg-cm-found-head">
                  <strong>This repo is private</strong>
                  <p>Or it doesn't exist. Sign in to GitHub with an account that can read it, and it's looked at again.</p>
                  <button className="dg-cm-primary dg-cm-pill" onClick={() => signInFor(plugin, undefined, () => setSignedIn(true))}>
                    Sign in to GitHub
                  </button>
                </div>
              )}
              {discovery.state === "nothing" && (
                <div className="dg-cm-found-head">
                  <strong>
                    No <code>dragonglass.json</code> found here.
                  </strong>
                  <p>
                    Each source is a folder with a <code>dragonglass.json</code> beside its <code>content/</code> folder, at the top of the{" "}
                    {location.type === "github" ? "repo" : location.type === "zip" ? "zip" : "folder"} or in a folder inside it (up to six deep).
                    {location.type === "github" && " Another version of the repo may have one."}
                  </p>
                </div>
              )}
              {discovery.state === "nothing" && versionRow}
              {discovery.state === "error" && (
                <div className="dg-cm-found-head">
                  <strong>Couldn't read it</strong>
                  <p>{discovery.message}</p>
                </div>
              )}
              {discovery.state === "found" && (
                <>
                  <div className="dg-cm-found-head">
                    <strong>
                      Found {found.length} {found.length === 1 ? "source" : "sources"}
                    </strong>
                    <p>Pick the ones you want. You can turn them off later.</p>
                  </div>
                  {versionRow}
                  <ul className="dg-cm-found-list">
                    {found.map((d) => {
                      const added = have(d);
                      const on = !added && picked.has(d.id);
                      return (
                        <li key={d.id}>
                          <button
                            className="dg-cm-link-row dg-cm-icon-button"
                            role="checkbox"
                            aria-checked={on}
                            aria-disabled={added || undefined}
                            data-inert={added || undefined}
                            onClick={() => {
                              if (added) return;
                              const next = new Set(picked);
                              if (on) next.delete(d.id);
                              else next.add(d.id);
                              setPicked(next);
                            }}
                          >
                            <span className="dg-cm-book-text">
                              <span className="dg-cm-book-name">
                                <span className="dg-cm-source-name">{d.manifest.name}</span>
                              </span>
                              <span className="dg-cm-book-meta">{added ? "Already added" : d.manifest.sourcebooks.map((id) => plugin.catalog.sourcebook(id)?.name ?? id).join(", ") || d.dir || "At the top"}</span>
                            </span>
                            <CheckMark state={on ? "checked" : "unchecked"} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </section>
          )}

          <p className="dg-cm-explainer">New sources go to the top of the list, so they win over the ones you already have.</p>

          <button className="dg-cm-primary dg-cm-pill dg-cm-add-button" disabled={!count || adding} onClick={() => void add()}>
            {discovery?.state === "found" ? addLabel(count, addable.length) : "Add sources"}
          </button>
        </div>
      </div>
    </Pushed>
  );
}
