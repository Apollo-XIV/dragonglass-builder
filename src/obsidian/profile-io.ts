/**
 * The content manager's import/export menu, on the plugin's side: a table profile of a scope as
 * it stands (its local patches read from the vault), whether that still matches the profile
 * the scope was imported from, and handing an export to the platform to save or share.
 */

import { TFile, normalizePath, type App } from "obsidian";
import { buildProfile, profilePatchPaths, sameConfiguration, serialiseProfile, PROFILE_EXTENSION, type ProfileScope, type TableProfile } from "../core/profile";
import { parsePatch, type Patch } from "../core/patch";
import type { ImportedProfile } from "../core/types";
import { saveToPlatform } from "./save-file";

/** A profile of the scope as it stands now, every enabled local patch embedded. */
export async function profileOf(app: App, state: ProfileScope, name: string): Promise<TableProfile> {
  const patchFiles: Record<string, Patch> = {};
  for (const { path } of profilePatchPaths(state)) {
    const file = app.vault.getAbstractFileByPath(normalizePath(path));
    if (!(file instanceof TFile)) continue;
    const parsed = parsePatch(await app.vault.cachedRead(file));
    if (parsed.patch) patchFiles[path] = parsed.patch;
  }
  return buildProfile({ ...state, patchFiles }, { name });
}

export interface ProfileStatus {
  file: string;
  /** The settings no longer set up what the profile did. */
  modified: boolean;
}

/** Which profile the scope was imported from, if any, and whether it has been changed since. */
export async function profileStatus(app: App, state: ProfileScope, imported: ImportedProfile | undefined): Promise<ProfileStatus | undefined> {
  if (!imported) return undefined;
  const now = await profileOf(app, state, imported.profile.name);
  return { file: imported.file, modified: !sameConfiguration(now, imported.profile) };
}

export function profileFileName(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|#^[\]]/g, "-").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  return `${safe || "Table"}.${PROFILE_EXTENSION}`;
}

/**
 * Hands a profile to the platform: the system save dialog on desktop, the share sheet where the
 * webview has one, and otherwise a file in the vault's export folder. Resolves to where it went,
 * or undefined when the person cancelled.
 */
export async function saveProfile(app: App, profile: TableProfile, exportFolder: string): Promise<string | undefined> {
  return saveToPlatform(app, { name: profileFileName(profile.name), text: serialiseProfile(profile), extension: PROFILE_EXTENSION, label: "Table profile", title: profile.name }, exportFolder);
}
