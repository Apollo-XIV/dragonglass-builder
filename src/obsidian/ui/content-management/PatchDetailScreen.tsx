/**
 * One of your patches (the patches screen spec's detail screen): its settings, its stale and
 * orphaned edits, what it changes, who wrote it and what it wins over, and what can be done
 * with the file. Pushed in place of the Patches screen.
 *
 * On/off is the scope's (`PatchConfigAccess`). Read-only, the default for edits, the name and
 * the file belong to the patch itself, so they are the vault's at every scope; at a
 * character's their hints say so.
 */

import type { ReactNode } from "react";
import { Notice } from "obsidian";
import type { CatalogScope } from "../../../core/content/catalog";
import { normaliseVaultPath } from "../../../core/sources";
import { ConfirmModal } from "../../modals/confirm";
import { PromptModal } from "../../modals/prompt";
import { deletePatch, exportPatch, renamePatch, type LocalPatchFile } from "../../patch-files";
import { openContentBrowser } from "../browser/open-content-browser";
import { openPatchReview, sendPatchAsPR } from "../browser/patch-actions";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { sinceLabel } from "./model";
import { changeRows, PatchChangeList } from "./patch-changes";
import { ReadOnlyLock, Switch } from "./parts";
import type { PatchConfigAccess } from "./PatchesScreen";
import { editsLabel, winsOver, type LocalRow, type PatchesView } from "./patches";

const VAULT_WIDE = "Applies to the whole vault";

export function PatchDetailScreen({
  scope,
  row,
  file,
  view,
  access,
  character,
  onChanged,
  onBack,
}: {
  scope: CatalogScope;
  row: LocalRow;
  /** The file as read from the vault; undefined until it has been. */
  file?: LocalPatchFile;
  view: PatchesView;
  access: PatchConfigAccess;
  character?: { name: string };
  /** After a change to the plugin settings alone, which nothing else redraws for. */
  onChanged: () => void;
  onBack: () => void;
}): ReactNode {
  const { plugin, app } = usePlugin();
  const patch = file?.patch;
  const rows = patch ? changeRows(plugin.catalog, scope, patch, plugin.catalog.patchReport(row.id, scope)) : [];
  const wins = winsOver(view.local, row.id, view.anyShippedOn);
  const authors = patch?.authors?.map((a) => a.name) ?? row.authors;

  const setDefault = (on: boolean) => {
    if (on) plugin.settings.defaultPatch = normaliseVaultPath(row.path);
    else delete plugin.settings.defaultPatch;
    void plugin.persistSettings();
    onChanged();
  };
  const rename = async () => {
    const values = await PromptModal.ask(app, "Rename patch", [{ key: "name", label: "Name", value: row.name, required: true }], "Rename");
    if (!values) return;
    try {
      await renamePatch(plugin, row.path, values.name);
    } catch (e) {
      new Notice(`Couldn't rename it: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const exportFile = async () => {
    try {
      const where = await exportPatch(plugin, row.path);
      if (where) new Notice(`Exported to ${where}`);
    } catch (e) {
      new Notice(`Couldn't export: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const remove = async () => {
    const ok = await ConfirmModal.ask(
      app,
      "Delete this patch?",
      `This moves ${row.path} to the trash. Its edits stop applying everywhere, for the vault and every character.`,
      "Delete",
    );
    if (!ok) return;
    onBack();
    try {
      await deletePatch(plugin, row.path);
    } catch (e) {
      new Notice(`Couldn't delete it: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="dg-cm dg-cm-patches" data-screen="patch-detail">
      <header className="dg-cm-head">
        <button className="dg-cm-back dg-cm-icon-button" aria-label="Back to Patches" onClick={onBack}>
          <Icon name="chevron-left" />
        </button>
        <div className="dg-cm-titles">
          <h2 className="dg-cm-title">
            {row.name}
            {row.readOnly && <ReadOnlyLock />}
          </h2>
          <p className="dg-cm-subtitle dg-cm-path">{row.path}</p>
        </div>
        <div className="dg-cm-card-tools">
          <button className="dg-cm-icon-button" aria-label="Rename" onClick={() => void rename()}>
            <Icon name="pencil" />
          </button>
        </div>
      </header>

      <div className="dg-cm-edit-body dg-cm-books-body">
        <ul className="dg-cm-panel dg-cm-settings">
          <SettingRow
            label="On"
            hint={
              character
                ? row.enabled
                  ? `Applied to ${character.name}`
                  : `Kept, but not applied to ${character.name}`
                : row.enabled
                  ? "Applied to this vault"
                  : "Kept, but not applied"
            }
            on={row.enabled}
            onToggle={() => access.setEnabled(row, !row.enabled)}
          />
          <SettingRow
            label="Read-only"
            hint={character ? VAULT_WIDE : row.readOnly ? "Locked against edits" : "Edits are allowed"}
            on={row.readOnly}
            onToggle={() => access.setReadOnly(row, !row.readOnly)}
          />
          <SettingRow
            label="Default patch for new edits"
            hint={row.readOnly ? "Unavailable while read-only" : character ? VAULT_WIDE : "Edits to read-only sources save here. You can pick another when editing."}
            on={row.isDefault && !row.readOnly}
            disabled={row.readOnly}
            onToggle={() => setDefault(!row.isDefault)}
          />
        </ul>

        {row.stale > 0 && (
          <section className="dg-cm-notice" data-state="stale">
            <h3 className="dg-cm-notice-title">
              <Icon name="dg-status-stale" />
              {row.stale === 1 ? "1 edit is out of date" : `${row.stale} edits are out of date`}
            </h3>
            <p>Their source changed these fields after you edited them. Your versions still apply until you decide.</p>
            <button className="dg-cm-pill dg-cm-notice-action" onClick={() => openPatchReview(app, row.id)}>
              Review changes
            </button>
          </section>
        )}

        {row.orphan > 0 && (
          <section className="dg-cm-notice" data-state="orphan">
            <h3 className="dg-cm-notice-title">
              <Icon name="dg-status-orphan" />
              {row.orphan === 1 ? "1 edit points at something that no longer exists" : `${row.orphan} edits point at things that no longer exist`}
            </h3>
            <p>They're kept, and apply again if those entries come back.</p>
          </section>
        )}

        <section className="dg-cm-patch-section">
          <header className="dg-cm-section-head">
            <h3 className="dg-cm-section-label">What it changes</h3>
            {patch && (
              <span className="dg-cm-section-count">
                {editsLabel(patch.ops.length)} · {rows.length} {rows.length === 1 ? "entry" : "entries"}
              </span>
            )}
          </header>
          {file && !patch ? (
            <p className="dg-cm-empty">{file.diagnostics[0]?.message ?? "This file couldn't be read."}</p>
          ) : (
            <PatchChangeList rows={rows} onOpen={(id) => openContentBrowser(app, { entity: id })} />
          )}
        </section>

        <dl className="dg-cm-panel dg-cm-details">
          <div>
            <dt>Authors</dt>
            <dd>{authors.length ? authors.join(", ") : "—"}</dd>
          </div>
          <div>
            <dt>Last edited</dt>
            <dd>{row.modified !== undefined ? sinceLabel(row.modified, Date.now()) : "—"}</dd>
          </div>
          <div>
            <dt>Wins over</dt>
            <dd>{wins.length ? wins.join(", ") : "Nothing below it"}</dd>
          </div>
        </dl>

        <div className="dg-cm-actions">
          <button className="dg-cm-action dg-cm-pill" onClick={() => sendPatchAsPR(app, row.id)}>
            <Icon name="git-pull-request" />
            Send to a source as a pull request
          </button>
          <button className="dg-cm-action dg-cm-tile" onClick={() => void exportFile()}>
            <Icon name="upload" />
            Export file
          </button>
          <button className="dg-cm-action dg-cm-tile" data-danger onClick={() => void remove()}>
            <Icon name="trash-2" />
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}

function SettingRow({ label, hint, on, disabled, onToggle }: { label: string; hint: string; on: boolean; disabled?: boolean; onToggle: () => void }): ReactNode {
  return (
    <li className="dg-cm-setting" data-disabled={disabled || undefined}>
      <span className="dg-cm-book-text">
        <span className="dg-cm-book-name">{label}</span>
        <span className="dg-cm-book-meta">{hint}</span>
      </span>
      <Switch on={on} label={label} disabled={disabled} onToggle={onToggle} />
    </li>
  );
}
