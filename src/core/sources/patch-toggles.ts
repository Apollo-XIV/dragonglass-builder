/**
 * Which of a source's shipped patches are on (spec §4.1, §4.3).
 *
 * The manifest gives each patch a default. Over it lie override layers, most specific first:
 * a character's `patchToggles`, then the vault's `SourceEntry.patches`. A layer only says
 * something about a file it names. Then two rules from the manifest:
 *
 * - `locked` is always on. No layer, default or group touches it.
 * - `group`: at most one of a group is on, and none is allowed. When layers disagree (the
 *   vault enabled one, a character another), the most specific layer's choice wins, then the
 *   earlier patch in the manifest.
 *
 * The group rule lives here, not in the UI: `setPatchEnabled` writes the switch-off of a
 * group's other members into the same layer as the switch-on.
 */

import type { SourceKey } from "../types";
import type { ManifestPatch } from "./manifest";

/** Override maps by manifest `file`, most specific first. A missing layer says nothing. */
export type ToggleLayers = readonly (Readonly<Record<string, boolean>> | undefined)[];

export interface PatchState extends ManifestPatch {
  enabled: boolean;
  /** What decided it: a layer's index in the `ToggleLayers` given, the manifest's default, or the lock. */
  decidedBy: number | "default" | "locked";
}

/** Every shipped patch with whether it is on, in manifest order, which is apply order. */
export function effectivePatches(patches: readonly ManifestPatch[], layers: ToggleLayers = []): PatchState[] {
  const states = patches.map((patch): PatchState => {
    if (patch.locked) return { ...patch, enabled: true, decidedBy: "locked" };
    const at = layers.findIndex((layer) => layer?.[patch.file] !== undefined);
    return at >= 0 ? { ...patch, enabled: layers[at]![patch.file], decidedBy: at } : { ...patch, enabled: patch.default, decidedBy: "default" };
  });

  const rank = (s: PatchState) => (typeof s.decidedBy === "number" ? s.decidedBy : layers.length);
  const winners = new Map<string, PatchState>();
  for (const s of states) {
    if (!s.group || s.locked || !s.enabled) continue;
    const best = winners.get(s.group);
    if (!best || rank(s) < rank(best)) winners.set(s.group, s);
  }
  for (const s of states) if (s.group && !s.locked && s.enabled && winners.get(s.group) !== s) s.enabled = false;
  return states;
}

/** The enabled patches' files, in apply order. */
export function enabledPatchFiles(patches: readonly ManifestPatch[], layers: ToggleLayers = []): string[] {
  return effectivePatches(patches, layers)
    .filter((s) => s.enabled)
    .map((s) => s.file);
}

/**
 * The new override map for `layers[0]` after the user turns `file` on or off at that layer.
 * Turning on a grouped patch turns its group's others off in the same layer. A file is only
 * written where its value differs from what the layers below (and the default) give, so the
 * vault layer holds just the differences from the manifest, as `SourceEntry.patches` says,
 * and a character layer holds just its differences from the vault. A locked or unknown file
 * changes nothing.
 */
export function setPatchEnabled(
  patches: readonly ManifestPatch[],
  layers: ToggleLayers,
  file: string,
  enabled: boolean,
): Record<string, boolean> {
  const target = patches.find((p) => p.file === file);
  const out = { ...(layers[0] ?? {}) };
  if (!target || target.locked) return out;

  const below = layers.slice(1);
  const current = effectivePatches(patches, layers);
  const want = new Map<string, boolean>([[file, enabled]]);
  if (target.group)
    for (const s of current) if (s.group === target.group && !s.locked && s.file !== file) want.set(s.file, enabled ? false : s.enabled);

  for (const [f, value] of want) {
    const patch = patches.find((p) => p.file === f)!;
    const at = below.find((layer) => layer?.[f] !== undefined);
    const underneath = at ? at[f] : patch.default;
    if (value === underneath) delete out[f];
    else out[f] = value;
  }
  return out;
}

/** A character's `patchToggles` key for a shipped patch. */
export function patchToggleKey(source: SourceKey, file: string): string {
  return `${source}/${file}`;
}

/** The part of a character's `patchToggles` that is about one source, by manifest `file`. */
export function togglesForSource(source: SourceKey, patchToggles: Readonly<Record<string, boolean>> | undefined): Record<string, boolean> {
  const prefix = `${source}/`;
  return Object.fromEntries(
    Object.entries(patchToggles ?? {})
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, on]) => [key.slice(prefix.length), on]),
  );
}

/** `patchToggles` with one source's part replaced by `toggles` (by manifest `file`), the rest untouched. */
export function withSourceToggles(
  patchToggles: Readonly<Record<string, boolean>> | undefined,
  source: SourceKey,
  toggles: Readonly<Record<string, boolean>>,
): Record<string, boolean> {
  const prefix = `${source}/`;
  const rest = Object.entries(patchToggles ?? {}).filter(([key]) => !key.startsWith(prefix));
  return Object.fromEntries([...rest, ...Object.entries(toggles).map(([file, on]) => [patchToggleKey(source, file), on] as const)]);
}
