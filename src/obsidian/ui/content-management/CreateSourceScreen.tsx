/**
 * Creating a source (the sources screen spec's create flow), pushed from the add flow: a source
 * of your own to write content into, with everything a working one needs filled in. The source's
 * name and id, its first sourcebook (optional, on by default), and where it lives; a preview of
 * the files it writes; then it is made, added to the vault at the top of the list, and opened.
 * The rules — the suggested id and abbreviation, what is refused, the files — are
 * `core/sources/new-source.ts`.
 */

import { useId, useState, type ReactNode } from "react";
import { Notice, Platform } from "obsidian";
import {
  abbreviationFromName,
  idFromName,
  idProblem,
  NEW_SOURCE_FOLDER,
  newSourceFiles,
  newSourceProblem,
  normaliseVaultPath,
  type NewSource,
} from "../../../core/sources";
import { SOURCEBOOK_CATEGORIES, type SourceKey, type SourcebookCategory } from "../../../core/types";
import { pathExists, pickLocalPath } from "../../source-actions";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { CollapsibleGroup, SettingRow } from "./parts";

const RULESETS = [
  { value: "2014", label: "2014" },
  { value: "2024", label: "2024" },
  { value: "", label: "None" },
];

const CATEGORY_LABELS: Record<SourcebookCategory, string> = {
  core: "Core",
  supplement: "Supplement",
  setting: "Setting",
  adventure: "Adventure",
  playtest: "Playtest",
  homebrew: "Homebrew",
};

/** A value that follows a suggestion until it is typed into. */
function useSuggested(suggestion: string): [string, (value: string) => void] {
  const [typed, setTyped] = useState<string>();
  return [typed ?? suggestion, setTyped];
}

export function CreateSourceScreen({ onBack, onCreated }: { onBack: () => void; onCreated: (key: SourceKey) => void }): ReactNode {
  const { plugin, app } = usePlugin();
  const desktop = Platform.isDesktopApp;
  const [name, setName] = useState("");
  const [id, setId] = useSuggested(idFromName(name));
  const [description, setDescription] = useState("");
  const [withBook, setWithBook] = useState(true);
  const [bookName, setBookName] = useSuggested(name);
  const [abbreviation, setAbbreviation] = useSuggested(abbreviationFromName(bookName));
  const [ruleset, setRuleset] = useState("");
  const [category, setCategory] = useState<SourcebookCategory>("homebrew");
  const [more, setMore] = useState({ version: "", license: "", url: "", attribution: "" });
  const [moreOpen, setMoreOpen] = useState(false);
  const [where, setWhere] = useState<"vault" | "path">("vault");
  const [folder, setFolder] = useSuggested(`${NEW_SOURCE_FOLDER}/${id.trim() || "my-source"}`);
  const [parent, setParent] = useState<string>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  const taken = new Set(plugin.catalog.sources("vault").flatMap((s) => [s.id, ...s.sourcebooks]));
  const source: NewSource = {
    id: id.trim(),
    name,
    ...(description.trim() ? { description } : {}),
    ...(withBook ? { book: { name: bookName, abbreviation, ...(ruleset ? { ruleset } : {}), category, ...more } } : {}),
  };
  const location = where === "vault" ? normaliseVaultPath(folder.trim()) : parent ? `${parent.replace(/[\\/]+$/, "")}/${source.id}` : "";
  // Not while creating: the folder exists from the moment it is written, before the reload ends.
  const exists = !creating && !!location && pathExists(app, { type: where, location });
  const problem =
    newSourceProblem(source, taken) ??
    (where === "vault" && !location ? "Choose a folder" : where === "path" && !parent ? "Choose where on this computer" : exists ? "That folder already exists" : undefined);
  const files = newSourceFiles(source);

  const create = async () => {
    if (problem) return;
    setCreating(true);
    try {
      const created = await plugin.createVaultSource({ type: where, location, ...source });
      new Notice(`Created ${created.target.name}`);
      onCreated(created.entry.source);
    } catch (e) {
      new Notice(`Couldn't create it: ${e instanceof Error ? e.message : String(e)}`);
      setCreating(false);
    }
  };

  const idError = name || id ? idProblem(id, taken) : undefined;

  return (
    <div className="dg-cm dg-cm-sources" data-screen="create-source">
      <header className="dg-cm-head">
        <button className="dg-cm-back dg-cm-icon-button" aria-label="Back to Add a source" onClick={onBack}>
          <Icon name="chevron-left" />
        </button>
        <div className="dg-cm-titles">
          <h2 className="dg-cm-title">Create a source</h2>
        </div>
      </header>

      <div className="dg-cm-edit-body dg-cm-books-body">
        <p className="dg-cm-explainer">A source of your own, to write content into. You can change any of this later in its files.</p>

        <section className="dg-cm-create-group" aria-labelledby="dg-cm-create-source">
          <h3 className="dg-cm-section-label" id="dg-cm-create-source">
            The source
          </h3>
          <Field label="Name" hint="Shown everywhere the source is listed.">
            {(fieldId, hintId) => <TextInput id={fieldId} hintId={hintId} value={name} placeholder="My Homebrew" onChange={setName} />}
          </Field>
          <Field label="Id" hint="How content and characters refer to this source. Hard to change later." error={idError}>
            {(fieldId, hintId) => <TextInput id={fieldId} hintId={hintId} value={id} placeholder="my-homebrew" mono invalid={!!idError} onChange={setId} />}
          </Field>
          <Field label="Description" hint="Optional. One line on what it holds.">
            {(fieldId, hintId) => <TextInput id={fieldId} hintId={hintId} value={description} placeholder="Our table's house rules and homebrew" onChange={setDescription} />}
          </Field>
        </section>

        <section className="dg-cm-create-group" aria-labelledby="dg-cm-create-book">
          <h3 className="dg-cm-section-label" id="dg-cm-create-book">
            Its sourcebook
          </h3>
          <ul className="dg-cm-panel">
            <SettingRow label="Include a sourcebook" hint="Every entry names the book it's from. Most sources have one." on={withBook} onToggle={() => setWithBook(!withBook)} />
          </ul>
          {withBook && (
            <>
              <Field label="Book name">{(fieldId, hintId) => <TextInput id={fieldId} hintId={hintId} value={bookName} placeholder="My Homebrew" onChange={setBookName} />}</Field>
              <Field label="Abbreviation" hint="The badge on everything from this book.">
                {(fieldId, hintId) => <TextInput id={fieldId} hintId={hintId} value={abbreviation} placeholder="MH" onChange={(v) => setAbbreviation(v.toUpperCase())} />}
              </Field>
              <div className="dg-cm-field">
                <span className="dg-cm-field-label" id="dg-cm-create-ruleset">
                  Ruleset
                </span>
                <div className="dg-cm-tabs" role="radiogroup" aria-labelledby="dg-cm-create-ruleset">
                  {RULESETS.map((r) => (
                    <button key={r.label} className="dg-cm-tab dg-cm-icon-button" role="radio" aria-checked={ruleset === r.value} onClick={() => setRuleset(r.value)}>
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
              <Field label="Category" hint={category === "setting" || category === "playtest" ? "Flagged as “ask your DM” in pickers." : undefined}>
                {(fieldId, hintId) => (
                  <div className="dg-cm-input">
                    <select id={fieldId} aria-describedby={hintId} className="dg-cm-select dropdown" value={category} onChange={(e) => setCategory(e.currentTarget.value as SourcebookCategory)}>
                      {SOURCEBOOK_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {CATEGORY_LABELS[c]}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </Field>
              <CollapsibleGroup label="More details" count="Optional" open={moreOpen} onOpenChange={setMoreOpen}>
                <div className="dg-cm-create-more">
                  <Field label="Version">{(fieldId, hintId) => <TextInput id={fieldId} hintId={hintId} value={more.version} placeholder="1.0" onChange={(version) => setMore({ ...more, version })} />}</Field>
                  <Field label="License">{(fieldId, hintId) => <TextInput id={fieldId} hintId={hintId} value={more.license} placeholder="CC-BY-4.0" onChange={(license) => setMore({ ...more, license })} />}</Field>
                  <Field label="Link">{(fieldId, hintId) => <TextInput id={fieldId} hintId={hintId} value={more.url} placeholder="https://" onChange={(url) => setMore({ ...more, url })} />}</Field>
                  <Field label="Attribution" hint="Credit the license asks for, shown with the book.">
                    {(fieldId, hintId) => (
                      <div className="dg-cm-input">
                        <textarea id={fieldId} aria-describedby={hintId} rows={3} value={more.attribution} onChange={(e) => setMore({ ...more, attribution: e.currentTarget.value })} />
                      </div>
                    )}
                  </Field>
                </div>
              </CollapsibleGroup>
            </>
          )}
        </section>

        <section className="dg-cm-create-group" aria-labelledby="dg-cm-create-where">
          <h3 className="dg-cm-section-label" id="dg-cm-create-where">
            Where it lives
          </h3>
          {desktop && (
            <div className="dg-cm-choices" role="radiogroup" aria-labelledby="dg-cm-create-where">
              <button className="dg-cm-choice dg-cm-tile" role="radio" aria-checked={where === "vault"} aria-pressed={where === "vault"} onClick={() => setWhere("vault")}>
                <Icon name="dg-location-vault" />
                In this vault
              </button>
              <button className="dg-cm-choice dg-cm-tile" role="radio" aria-checked={where === "path"} aria-pressed={where === "path"} onClick={() => setWhere("path")}>
                <Icon name="dg-location-path" />
                On this computer
              </button>
            </div>
          )}
          {where === "vault" ? (
            <Field label="Folder" hint={exists ? undefined : "A new folder in your vault."} error={exists ? "That folder already exists" : undefined}>
              {(fieldId, hintId) => <TextInput id={fieldId} hintId={hintId} value={folder} mono invalid={exists} onChange={setFolder} />}
            </Field>
          ) : (
            <div className="dg-cm-field">
              <button
                className="dg-cm-link-row dg-cm-tile dg-cm-icon-button"
                onClick={() => void pickLocalPath(parent).then((chosen) => chosen && setParent(chosen))}
              >
                <span className="dg-cm-book-text">
                  <span className="dg-cm-book-meta">Folder</span>
                  <span className="dg-cm-mono">{location || "Choose a folder…"}</span>
                </span>
                <Icon name="folder-open" />
              </button>
              <p className="dg-cm-field-hint" data-state={exists ? "error" : undefined}>
                {exists ? "That folder already exists" : "The source gets a folder of its own, named by its id, inside the one you choose."}
              </p>
            </div>
          )}
        </section>

        <CollapsibleGroup label="What it writes" count={`${Object.keys(files).length} files`} open={previewOpen} onOpenChange={setPreviewOpen}>
          <div className="dg-cm-create-preview">
            {Object.entries(files).map(([file, text]) => (
              <figure key={file}>
                <figcaption className="dg-cm-mono">{file}</figcaption>
                <pre className="dg-cm-mono">{text}</pre>
              </figure>
            ))}
            <p className="dg-cm-field-hint">
              And an empty <code>content/</code> folder for what you write next.
            </p>
          </div>
        </CollapsibleGroup>

        <p className="dg-cm-explainer">New sources go to the top of the list, so they win over the ones you already have.</p>

        <button className="dg-cm-primary dg-cm-pill dg-cm-add-button" disabled={!!problem || creating} onClick={() => void create()}>
          {creating ? "Creating…" : (problem ?? "Create source")}
        </button>
      </div>
    </div>
  );
}

/** A labelled field: its control, then a hint or, when there is one, the error in its place. */
function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (id: string, hintId: string) => ReactNode }): ReactNode {
  const id = useId();
  const shown = error ?? hint;
  return (
    <div className="dg-cm-field">
      <label className="dg-cm-field-label" htmlFor={id}>
        {label}
      </label>
      {children(id, `${id}-hint`)}
      {shown && (
        <p className="dg-cm-field-hint" id={`${id}-hint`} data-state={error ? "error" : undefined}>
          {shown}
        </p>
      )}
    </div>
  );
}

function TextInput({
  id,
  hintId,
  value,
  placeholder,
  mono,
  invalid,
  onChange,
}: {
  id: string;
  hintId: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  invalid?: boolean;
  onChange: (value: string) => void;
}): ReactNode {
  return (
    <div className="dg-cm-input" data-invalid={invalid || undefined}>
      <input
        id={id}
        type="text"
        className={mono ? "dg-cm-mono" : undefined}
        spellCheck={false}
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        aria-invalid={invalid || undefined}
        aria-describedby={hintId}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
    </div>
  );
}
