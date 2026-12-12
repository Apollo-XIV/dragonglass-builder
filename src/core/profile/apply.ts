/**
 * Carrying out a `ProfilePlan`. Thin on purpose: every decision is in the plan, and the plugin
 * supplies the few things only it can do through `ProfileIO`. Nothing calls this yet (no
 * command, no UI); the tests drive it with an in-memory io.
 *
 * Order: the patch files, then the settings or `sources.5e`. Written that way round, a failure
 * part-way leaves new files nobody lists (discovery appends them off) rather than settings
 * naming files that aren't there. The plugin should save the plan's settings as given, over
 * anything discovery appended meanwhile, so the imported patches end up on.
 */

import type { SourcesConfig } from "../types";
import type { ProfilePlan } from "./plan";
import type { SourcesFile } from "./types";

export interface ProfileIO {
  exists(path: string): boolean | Promise<boolean>;
  /** Writes a new file, making its folders as needed. */
  writeFile(path: string, text: string): void | Promise<void>;
  saveSettings(config: SourcesConfig): void | Promise<void>;
  saveSourcesFile(folder: string, file: SourcesFile): void | Promise<void>;
}

export interface ProfileApplyResult {
  ok: boolean;
  /** Files written, in order. */
  written: string[];
  /** Paths the plan meant to write that something else took since it was made. Nothing is done when there are any. */
  conflicts: string[];
}

export async function applyProfilePlan(plan: ProfilePlan, io: ProfileIO): Promise<ProfileApplyResult> {
  const conflicts: string[] = [];
  for (const w of plan.writes) if (await io.exists(w.path)) conflicts.push(w.path);
  if (conflicts.length) return { ok: false, written: [], conflicts };

  const written: string[] = [];
  for (const w of plan.writes) {
    await io.writeFile(w.path, w.text);
    written.push(w.path);
  }
  if (plan.scope === "vault") await io.saveSettings(plan.config);
  else await io.saveSourcesFile(plan.folder, plan.file);
  return { ok: true, written, conflicts };
}
