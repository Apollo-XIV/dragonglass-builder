/**
 * The builder's sources section: the character's own locations and sources, the vault's
 * sources it can switch off, validation errors per source, the attribution every loaded
 * sourcebook requires, and — for a vault folder or a local path — browsing, editing and adding
 * entries, plus scaffolding a brand-new source from nothing.
 *
 * Deliberately plain (sources rework, phase 1): phase 2 redesigns it. Every source is shown by
 * its manifest name.
 */

import { useEffect, useState, type ReactNode } from "react";
import { Notice } from "obsidian";
import type { Diagnostic, LocationRef, SourceAuth, SourceEntry, SourceKey, SourcesFile } from "../../../../core/types";
import { describeLocation, inLocation, locationKey, parseLocationInput, parseSourceKey } from "../../../../core/sources";
import type { CharacterStore } from "../../../character-store";
import { blankSources } from "../../../character-files";
import { createSource } from "../../../content-editor";
import { nativeDialogAvailable, pickFolder } from "../../../native-dialog";
import { SECRET_STORAGE_UPDATE_MESSAGE, saveGithubToken, savedLoginExists, secretStorageAvailable, sessionLoginToken } from "../../../github-auth";
import { updateFromGithub } from "../../../github-login-modal";
import { describeLocationRef, RULESETS } from "../../../settings";
import { addLocation, removeLocation } from "../../../source-config";
import { isWritableSource, type SourceTarget } from "../../../sources";
import { usePlugin } from "../../context";
import { Diagnostics, Empty, Markdown, Pill, Section } from "../../components";
import { SourceBrowser } from "../../content-browser";

type LocationType = "github" | "vault" | "path";

export function SourcesPanel({ store }: { store: CharacterStore }): ReactNode {
  const { plugin } = usePlugin();
  const index = store.index;
  const file = (): SourcesFile => store.data.sources ?? blankSources();
  const ownLocations = store.data.sources?.locations ?? [];
  const own = store.data.sources?.sources ?? [];
  const disabled = new Set(store.data.sources?.disabled ?? []);
  const [addType, setAddType] = useState<LocationType>("github");
  const [addValue, setAddValue] = useState("");
  const [addToken, setAddToken] = useState("");
  const [addUseLogin, setAddUseLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [browsing, setBrowsing] = useState<{ target: SourceTarget; startNew?: boolean } | undefined>();
  const vaultFolders = useVaultFolderOptions();

  const addOwn = async (): Promise<void> => {
    const value = addValue.trim();
    if (!value) return;
    const parsed = parseLocationInput(value, addType === "github" ? undefined : addType);
    if (!parsed || (addType === "github" && parsed.type !== "github")) {
      new Notice(addType === "github" ? "Enter owner/repo or a GitHub URL." : "Enter a location.");
      return;
    }
    let auth: SourceAuth | undefined;
    if (addType === "github" && addUseLogin) {
      auth = { type: "oauth" };
    } else if (addType === "github" && addToken.trim()) {
      try {
        auth = saveGithubToken(plugin.app, parsed.location, addToken);
      } catch (e) {
        new Notice(e instanceof Error ? e.message : String(e));
        return;
      }
    }
    const location: LocationRef = { ...parsed, ...(auth ? { auth } : {}) };
    setBusy(true);
    const read = await plugin.sources.discover(location);
    if (read.error) {
      new Notice(read.error, 10000);
      setBusy(false);
      return;
    }
    store.update("sources", addLocation(file(), location, read.sources));
    setAddValue("");
    setAddToken("");
    setAddUseLogin(false);
    await plugin.reloadSources();
    setBusy(false);
  };

  const removeOwnLocation = async (location: LocationRef): Promise<void> => {
    plugin.sources.invalidate(locationKey(location));
    store.update("sources", removeLocation(file(), location));
    await plugin.reloadSources();
  };

  const toggleOwn = async (key: SourceKey, on: boolean): Promise<void> => {
    const f = file();
    store.update("sources", { ...f, sources: (f.sources ?? []).map((s) => (s.source === key ? { ...s, enabled: on } : s)) });
    await plugin.reloadSources();
  };

  const toggleVaultSource = async (key: SourceKey, on: boolean): Promise<void> => {
    const next = on ? [...disabled].filter((d) => d !== key) : [...disabled, key];
    store.update("sources", { ...file(), disabled: next });
    await plugin.reloadSources();
  };

  // Replaces only the secret. A location that had no token yet gains `auth`, and that is the
  // only field of its entry that changes, so a pin is never touched by a token update.
  const saveToken = async (location: LocationRef, token: string): Promise<void> => {
    const auth = saveGithubToken(plugin.app, location.location, token, location.auth);
    const key = locationKey(location);
    if (location.auth?.type !== "token") {
      if (ownLocations.some((l) => locationKey(l) === key)) {
        const f = file();
        store.update("sources", { ...f, locations: (f.locations ?? []).map((l) => (locationKey(l) === key ? { ...l, auth } : l)) });
      } else {
        plugin.settings.locations = plugin.settings.locations.map((l) => (locationKey(l) === key ? { ...l, auth } : l));
        await plugin.saveSettings();
      }
    }
    plugin.sources.invalidate(key);
    await plugin.reloadSources();
    new Notice(`Token saved for ${describeLocation(location)}`);
  };

  const browse = (key: SourceKey) => {
    const target = plugin.sources.targetFor(key);
    return index && target ? () => setBrowsing({ target }) : undefined;
  };

  if (browsing && index)
    return <SourceBrowser index={index} source={browsing.target} startNew={browsing.startNew} onClose={() => setBrowsing(undefined)} />;

  return (
    <>
      <Section title="This character's sources">
        <p className="dg-muted">
          A character's own locations and sources take priority over the vault-wide list, and it can switch a vault-wide
          source off for itself only. More specific always wins.
        </p>
        <LocationField
          type={addType}
          onTypeChange={(t) => {
            setAddType(t);
            setAddValue("");
            setAddToken("");
            setAddUseLogin(false);
          }}
          value={addValue}
          onChange={setAddValue}
          token={addToken}
          onTokenChange={setAddToken}
          useLogin={addUseLogin}
          onUseLoginChange={setAddUseLogin}
          vaultFolderOptions={vaultFolders}
          allowGithub
          onEnter={() => void addOwn()}
        />
        <div className="dg-filters">
          <button className="dg-button" onClick={() => void addOwn()} disabled={!addValue.trim() || busy}>
            Add
          </button>
          <button className="dg-button is-quiet" onClick={() => setCreating((v) => !v)}>
            {creating ? "Cancel new source" : "Create a new source from scratch"}
          </button>
        </div>
        {creating ? (
          <NewSourceForm
            store={store}
            onCreated={(target) => {
              setCreating(false);
              setBrowsing({ target, startNew: true });
            }}
          />
        ) : null}
        {ownLocations.length === 0 ? (
          <Empty>No per-character locations. This character uses the vault-wide list.</Empty>
        ) : (
          <ul className="dg-source-list">
            {ownLocations.map((location) => (
              <LocationRow
                key={locationKey(location)}
                location={location}
                onRemove={() => void removeOwnLocation(location)}
                onSaveToken={(token) => saveToken(location, token)}
              >
                {own
                  .filter((e) => inLocation(e.source, location))
                  .map((entry) => (
                    <SourceRow
                      key={entry.source}
                      entry={entry}
                      enabled={entry.enabled}
                      onToggle={(on) => void toggleOwn(entry.source, on)}
                      onBrowse={browse(entry.source)}
                    />
                  ))}
              </LocationRow>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title="Vault-wide sources"
        action={
          <>
            <UpdateButtons />
            <button className="dg-button is-quiet" onClick={() => void plugin.reloadSources()}>
              Reload
            </button>
          </>
        }
      >
        {plugin.settings.sources.length === 0 ? (
          <Empty>No vault-wide sources. Add a location in the plugin settings.</Empty>
        ) : (
          <ul className="dg-source-list">
            {plugin.settings.locations.map((location) => (
              <LocationRow key={locationKey(location)} location={location} onSaveToken={(token) => saveToken(location, token)}>
                {plugin.settings.sources
                  .filter((e) => inLocation(e.source, location) && e.enabled)
                  .map((entry) => (
                    <SourceRow
                      key={entry.source}
                      entry={entry}
                      enabled={!disabled.has(entry.source)}
                      onToggle={(on) => void toggleVaultSource(entry.source, on)}
                      onBrowse={browse(entry.source)}
                    />
                  ))}
              </LocationRow>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Pinning">
        <p className="dg-muted">
          GitHub locations are pinned to a tag or commit, so a fix pushed upstream can't silently change anyone's AC.
          Updating a pin is a deliberate action, and moves every source in the location.
        </p>
        {[...plugin.settings.locations, ...ownLocations]
          .filter((location) => location.type === "github")
          .map((location) => (
            <PinEditor key={locationKey(location)} location={location} store={store} />
          ))}
      </Section>

      <Section title="Attribution">
        {index?.allSourcebooks().length ? (
          <ul className="dg-attribution">
            {index.allSourcebooks().map((book) => (
              <li key={book.id}>
                <strong>{book.name}</strong> <Pill>{book.abbreviation}</Pill>
                {book.version ? <span className="dg-muted"> v{book.version}</span> : null}
                {book.license ? <Pill tone="info">{book.license}</Pill> : null}
                {book.ruleset ? null : <RulesetSelect book={book} />}
                {book.attribution ? <Markdown source={book.attribution} /> : null}
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No sourcebooks loaded.</Empty>
        )}
      </Section>

      <Section title="Validation">
        <SourceDiagnostics store={store} />
      </Section>
    </>
  );
}

/**
 * A path, a type and an id is all a source needs to exist: this writes `dragonglass.json` and
 * an empty `content/` folder, adds the folder to this character as a location with its one
 * source on, and hands back where it is so the caller can open the wizard straight into
 * "new entry".
 */
function NewSourceForm({ store, onCreated }: { store: CharacterStore; onCreated: (target: SourceTarget) => void }): ReactNode {
  const { plugin } = usePlugin();
  const [type, setType] = useState<LocationType>("vault");
  const [location, setLocation] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const vaultFolders = useVaultFolderOptions();

  const create = async (): Promise<void> => {
    const loc = location.trim();
    if (!loc) {
      new Notice("Give the source a folder or path.");
      return;
    }
    const tail = loc.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? "source";
    const id = tail.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "source";
    setBusy(true);
    try {
      const created = await createSource(plugin.sources, {
        type: type === "github" ? "vault" : type,
        location: loc,
        id,
        name: name.trim() || undefined,
      });
      const f = store.data.sources ?? blankSources();
      store.update("sources", {
        ...f,
        locations: [...(f.locations ?? []), created.location],
        sources: [created.entry, ...(f.sources ?? [])],
      });
      await plugin.reloadSources();
      new Notice(`Created "${created.target.name}"`);
      onCreated(created.target);
    } catch (e) {
      new Notice(`Could not create the source: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dg-new-source">
      <LocationField
        type={type}
        onTypeChange={(t) => {
          setType(t);
          setLocation("");
        }}
        value={location}
        onChange={setLocation}
        vaultFolderOptions={vaultFolders}
        allowGithub={false}
      />
      <div className="dg-field">
        <span>Name</span>
        <input type="text" placeholder="My Homebrew" value={name} onChange={(e) => setName(e.currentTarget.value)} />
      </div>
      <button className="dg-button is-cta" onClick={() => void create()} disabled={busy || !location.trim()}>
        Create and add the first entry
      </button>
    </div>
  );
}

/** One location: its description, status and token or login buttons, with its sources under it. */
function LocationRow({
  location,
  onRemove,
  onSaveToken,
  children,
}: {
  location: LocationRef;
  onRemove?: () => void;
  /** Replaces this GitHub location's token (or gives it one) without touching the rest of its entry. */
  onSaveToken?: (token: string) => Promise<void>;
  children?: ReactNode;
}): ReactNode {
  const { plugin } = usePlugin();
  const [editingToken, setEditingToken] = useState(false);
  const [token, setToken] = useState("");
  const [, redraw] = useState(0);
  useEffect(() => plugin.onUpdates(() => redraw((n) => n + 1)), [plugin]);
  const status = plugin.sources.locationStatus(location);
  const updateProblem = plugin.updateProblems.get(locationKey(location));
  return (
    <li className="dg-source">
      <div className="dg-source-head">
        <strong>{describeLocationRef(location)}</strong>
        {isWritableSource(location) ? null : <Pill tone="info">read-only</Pill>}
        {location.auth ? <Pill tone="info">{location.auth.type === "oauth" ? "GitHub login" : "private"}</Pill> : null}
        {status?.error ? <Pill tone="error">{status.error}</Pill> : null}
        {status?.update ? <Pill tone="warn">{status.update} available</Pill> : null}
        {updateProblem ? <Pill tone="warn">can't check for updates: {updateProblem}</Pill> : null}
        {location.auth?.type === "oauth" ? (
          <button className="dg-button is-quiet" onClick={() => void updateFromGithub(plugin, location)}>
            {sessionLoginToken() ? "Check for updates" : savedLoginExists(plugin.app) ? "Enter password to check for updates" : "Sign in to check for updates"}
          </button>
        ) : null}
        {onSaveToken && location.type === "github" && location.auth?.type !== "oauth" ? (
          <button className="dg-button is-quiet" onClick={() => setEditingToken((v) => !v)}>
            {location.auth?.type === "token" ? "Update token" : "Add token"}
          </button>
        ) : null}
        {onRemove ? (
          <button className="dg-button is-quiet" onClick={onRemove}>
            Remove
          </button>
        ) : null}
      </div>
      {editingToken && onSaveToken ? (
        <div className="dg-field">
          <span>Token</span>
          <input
            type="password"
            className="dg-location-input"
            autoComplete="off"
            placeholder="A new fine-grained token. The pin and everything else stay as they are."
            value={token}
            onChange={(e) => setToken(e.currentTarget.value)}
          />
          <button
            className="dg-button"
            disabled={!token.trim()}
            onClick={() => {
              onSaveToken(token)
                .then(() => {
                  setToken("");
                  setEditingToken(false);
                })
                .catch((e) => new Notice(e instanceof Error ? e.message : String(e)));
            }}
          >
            Save token
          </button>
        </div>
      ) : null}
      {status?.origin ? <div className="dg-muted">{status.origin}</div> : null}
      {children ? <ul className="dg-source-list">{children}</ul> : null}
    </li>
  );
}

function SourceRow({
  entry,
  enabled,
  onToggle,
  onBrowse,
}: {
  entry: SourceEntry;
  enabled?: boolean;
  onToggle?: (on: boolean) => void;
  onBrowse?: () => void;
}): ReactNode {
  const { plugin } = usePlugin();
  const status: { state: string; elementCount: number; diagnostics: Diagnostic[]; manifest?: { name: string } } | undefined =
    plugin.sources.statusFor(entry.source);
  const name = status?.manifest?.name ?? entry.found?.name ?? parseSourceKey(entry.source)?.id ?? entry.source;
  const errors = status?.diagnostics.filter((d) => d.severity === "error").length ?? 0;
  return (
    <li className="dg-source">
      <div className="dg-source-head">
        {onToggle ? <input type="checkbox" checked={enabled ?? true} onChange={(e) => onToggle(e.currentTarget.checked)} /> : null}
        <strong>{name}</strong>
        {entry.found?.dir ? <span className="dg-muted">{entry.found.dir}/</span> : null}
        {entry.found?.isNew ? <Pill tone="info">new</Pill> : null}
        {entry.found?.missing ? <Pill tone="error">missing</Pill> : null}
        {status ? (
          <Pill tone={status.state === "error" || status.state === "missing" ? "error" : status.state === "cached" ? "warn" : undefined}>
            {status.state}
            {status.state === "loaded" || status.state === "cached" ? ` · ${status.elementCount} elements` : ""}
          </Pill>
        ) : (
          <Pill tone="info">not loaded yet</Pill>
        )}
        {errors ? <Pill tone="error">{errors} errors</Pill> : null}
        {onBrowse ? (
          <button className="dg-button is-quiet" onClick={onBrowse}>
            Browse
          </button>
        ) : null}
      </div>
      {status?.diagnostics.length ? <Diagnostics diagnostics={status.diagnostics} title="Source problems" /> : null}
    </li>
  );
}

function PinEditor({ location, store }: { location: LocationRef; store: CharacterStore }): ReactNode {
  const { plugin } = usePlugin();
  const [pin, setPin] = useState(location.pin ?? "");
  const key = locationKey(location);

  const save = async (): Promise<void> => {
    const ownLocations = store.data.sources?.locations ?? [];
    const next = (l: LocationRef) => (locationKey(l) === key ? { ...l, pin: pin.trim() || undefined } : l);
    if (ownLocations.some((l) => locationKey(l) === key)) {
      const f = store.data.sources ?? blankSources();
      store.update("sources", { ...f, locations: ownLocations.map(next) });
    } else {
      plugin.settings.locations = plugin.settings.locations.map(next);
      await plugin.saveSettings();
    }
    plugin.sources.invalidate(key);
    await plugin.reloadSources();
    new Notice(`${describeLocation(location)} pinned to ${pin.trim() || "its default branch"}`);
  };

  return (
    <label className="dg-field">
      <span>{location.location}</span>
      <input type="text" value={pin} placeholder="tag or commit SHA" onChange={(e) => setPin(e.currentTarget.value)} />
      <button className="dg-button is-quiet" onClick={() => void save()} disabled={pin === (location.pin ?? "")}>
        Update pin
      </button>
    </label>
  );
}

/** "Scan for Updates", and once a scan has found something, "{x} to Update", which asks before changing a pin. */
function UpdateButtons(): ReactNode {
  const { plugin } = usePlugin();
  const [, redraw] = useState(0);
  const [scanning, setScanning] = useState(false);
  useEffect(() => plugin.onUpdates(() => redraw((n) => n + 1)), [plugin]);
  const count = plugin.updateOffers.length;
  return (
    <>
      {count ? (
        <button className="dg-button is-cta" onClick={() => plugin.confirmUpdates()}>
          {count} to Update
        </button>
      ) : null}
      <button
        className="dg-button is-quiet"
        disabled={scanning}
        onClick={() => {
          setScanning(true);
          void plugin.checkForUpdates(true).finally(() => setScanning(false));
        }}
      >
        {scanning ? "Scanning…" : "Scan for Updates"}
      </button>
    </>
  );
}

/** For a book that does not say which ruleset it is from: the player does. Plugin-wide. */
function RulesetSelect({ book }: { book: { id: string; name: string } }): ReactNode {
  const { plugin } = usePlugin();
  const [value, setValue] = useState(plugin.settings.rulesets[book.id] ?? "");
  return (
    <label className="dg-ruleset-select">
      <span className="dg-muted">Ruleset </span>
      <select
        value={value}
        onChange={(e) => {
          const next = e.currentTarget.value;
          setValue(next);
          void plugin.setRuleset(book.id, next || undefined);
        }}
      >
        <option value="">Not specified</option>
        {RULESETS.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Every vault folder, for the "vault folder" location field's suggestions. */
function useVaultFolderOptions(): string[] {
  const { app } = usePlugin();
  return app.vault
    .getAllFolders()
    .map((f) => f.path)
    .sort();
}

/**
 * The location half of "add a source" and "create a source": an explicit type
 * picker plus a type-appropriate input, so the field never has to guess what a
 * pasted string means. A vault folder gets autocomplete from the vault's own
 * folders; a local path gets a native folder picker where Obsidian provides one.
 */
function LocationField({
  type,
  onTypeChange,
  value,
  onChange,
  vaultFolderOptions,
  allowGithub,
  token,
  onTokenChange,
  useLogin,
  onUseLoginChange,
  onEnter,
}: {
  type: LocationType;
  onTypeChange: (type: LocationType) => void;
  value: string;
  onChange: (value: string) => void;
  vaultFolderOptions: string[];
  allowGithub: boolean;
  /** A GitHub token for a private repo; omit both to hide the field. */
  token?: string;
  onTokenChange?: (token: string) => void;
  /** Offered only while signed in to GitHub. */
  useLogin?: boolean;
  onUseLoginChange?: (on: boolean) => void;
  onEnter?: () => void;
}): ReactNode {
  const [browsing, setBrowsing] = useState(false);
  const { plugin } = usePlugin();
  const canStoreToken = secretStorageAvailable(plugin.app);

  const browse = async (): Promise<void> => {
    setBrowsing(true);
    try {
      const picked = await pickFolder(value || undefined);
      if (picked) onChange(picked);
      else new Notice("No folder was picked. You can also type the path directly.");
    } finally {
      setBrowsing(false);
    }
  };

  return (
    <>
      <div className="dg-field">
        <span>Where</span>
        <select className="dg-select is-inline" value={type} onChange={(e) => onTypeChange(e.currentTarget.value as LocationType)}>
          {allowGithub ? <option value="github">A GitHub repo</option> : null}
          <option value="vault">A folder in this vault</option>
          <option value="path">An absolute path on this computer (desktop only)</option>
        </select>
      </div>
      <div className="dg-field">
        <span>{type === "github" ? "Repo" : type === "vault" ? "Folder" : "Path"}</span>
        <input
          type="text"
          className="dg-location-input"
          list={type === "vault" ? "dg-vault-folders" : undefined}
          placeholder={
            type === "github"
              ? "owner/repo or https://github.com/owner/repo"
              : type === "vault"
                ? "Sources/my-homebrew"
                : "/home/me/dnd/my-homebrew"
          }
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onEnter) onEnter();
          }}
        />
        {type === "vault" ? (
          <datalist id="dg-vault-folders">
            {vaultFolderOptions.map((folder) => (
              <option key={folder} value={folder} />
            ))}
          </datalist>
        ) : null}
        {type === "path" && nativeDialogAvailable() ? (
          <button type="button" className="dg-button is-quiet" onClick={() => void browse()} disabled={browsing}>
            Browse…
          </button>
        ) : null}
      </div>
      {type === "github" && onUseLoginChange && sessionLoginToken() ? (
        <label className="dg-field">
          <input type="checkbox" checked={useLogin ?? false} onChange={(e) => onUseLoginChange(e.currentTarget.checked)} />
          <span>Use my GitHub login (a private repo your account can read; fetched now, then cached)</span>
        </label>
      ) : null}
      {type === "github" && onTokenChange && !useLogin ? (
        <>
          <div className="dg-field">
            <span>Token</span>
            <input
              type="password"
              className="dg-location-input"
              autoComplete="off"
              placeholder="Only for a private repo: a fine-grained token with read access to Contents"
              value={token ?? ""}
              onChange={(e) => onTokenChange(e.currentTarget.value)}
            />
          </div>
          {!canStoreToken ? <p className="dg-muted">{SECRET_STORAGE_UPDATE_MESSAGE}</p> : null}
        </>
      ) : null}
      <p className="dg-muted">
        {type === "github"
          ? "Pinned to a tag or commit once added, so an upstream change can't silently shift anyone's numbers."
          : type === "vault"
            ? "A folder inside this vault, holding one or more sources, each a dragonglass.json and a content/ folder of its own JSON files."
            : "A folder anywhere on this computer, outside the vault. Desktop only — mobile has no filesystem access beyond the vault."}
      </p>
    </>
  );
}

function SourceDiagnostics({ store }: { store: CharacterStore }): ReactNode {
  const index = store.index;
  if (!index) return <Empty>No content loaded.</Empty>;
  const bySource = new Map<string, Diagnostic[]>();
  for (const d of index.diagnostics) {
    const key = d.source ?? (d.subject ? index.origin(d.subject)?.source : undefined) ?? "unknown";
    const list = bySource.get(key) ?? [];
    list.push(d);
    bySource.set(key, list);
  }
  if (!bySource.size) return <p>Every element in every loaded source validated cleanly.</p>;
  return (
    <>
      {[...bySource.entries()].map(([source, diagnostics]) => (
        <div key={source}>
          <strong>{source}</strong>
          <Diagnostics diagnostics={diagnostics} title="Problems" />
        </div>
      ))}
      <p className="dg-muted">
        Invalid elements are skipped; valid elements from the same source still load. Anything the engine doesn't
        recognise is kept and shown as text.
      </p>
    </>
  );
}

