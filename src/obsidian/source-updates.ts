/**
 * Finding and applying newer releases of pinned GitHub locations. A scan only reads tags;
 * nothing changes until the user confirms in `UpdatesModal`, because a pin is what keeps an
 * upstream change from silently shifting a character's numbers. A pin belongs to a location,
 * so one update moves every source in it; applying it re-reads the location, which reconciles
 * the source list (new sources off, gone ones missing).
 */

import { Modal, Notice, Setting, type App } from "obsidian";
import type { LocationRef } from "../core/types";
import { describeLocation, locationKey } from "../core/sources";
import type { CharacterStore } from "./character-store";
import { blankSources } from "./character-files";
import type DragonglassPlugin from "../main";

/** Where a pin lives: the plugin's settings, or one character's `sources.5e`. */
export type UpdateOwner = { vault: true } | { folder: string };

export interface UpdateOffer {
  /** `locationKey` of the location. */
  location: string;
  /** For the list: owner/repo. */
  name: string;
  from: string;
  to: string;
  owner: UpdateOwner;
}

/** How often the plugin looks while Obsidian stays open. */
export const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;

export interface ScanResult {
  offers: UpdateOffer[];
  /** Location key to a short reason its releases couldn't be checked. */
  problems: Map<string, string>;
}

/** Scans the vault's locations and those of every character whose store is open. */
export async function scanForUpdates(
  plugin: DragonglassPlugin,
  stores: Iterable<[string, CharacterStore]>,
): Promise<ScanResult> {
  const problems = new Map<string, string>();
  const tags = new Map<string, Promise<string[]>>();
  const candidates: { location: LocationRef; owner: UpdateOwner }[] = plugin.settings.locations.map((location) => ({ location, owner: { vault: true } }));
  for (const [folder, store] of stores)
    for (const location of store.data.sources?.locations ?? []) candidates.push({ location, owner: { folder } });

  const found = await Promise.all(
    candidates.map(async ({ location, owner }): Promise<UpdateOffer | undefined> => {
      let to: string | undefined;
      try {
        to = await plugin.sources.latestTag(location, tags);
        plugin.locationChecked.set(locationKey(location), Date.now());
      } catch (e) {
        problems.set(locationKey(location), e instanceof Error ? e.message : String(e));
      }
      if ("vault" in owner) plugin.sources.setUpdate(location, to);
      return to && location.pin ? { location: locationKey(location), name: describeLocation({ type: location.type, location: location.location }), from: location.pin, to, owner } : undefined;
    }),
  );
  return { offers: found.filter((o): o is UpdateOffer => !!o), problems };
}

/** Moves each offer's location to its new tag, then reloads once, which re-reads and reconciles each location. */
export async function applyUpdates(
  plugin: DragonglassPlugin,
  offers: UpdateOffer[],
  storeFor: (folder: string) => CharacterStore | undefined,
): Promise<void> {
  const moved = (locations: LocationRef[], owned: UpdateOffer[]) =>
    locations.map((l) => {
      const offer = owned.find((o) => o.location === locationKey(l));
      return offer ? { ...l, pin: offer.to } : l;
    });
  const vault = offers.filter((o) => "vault" in o.owner);
  if (vault.length) plugin.settings.locations = moved(plugin.settings.locations, vault);
  for (const offer of offers) {
    plugin.sources.invalidate(offer.location);
    if (!("folder" in offer.owner)) continue;
    const store = storeFor(offer.owner.folder);
    if (!store) continue;
    const file = store.data.sources ?? blankSources();
    store.update("sources", { ...file, locations: moved(file.locations ?? [], [offer]) });
  }
  // Saving settings reloads every source; with no vault-wide change that still has to happen.
  if (vault.length) await plugin.saveSettings();
  else await plugin.reloadSources();
}

/** Lists what would change and waits for a click before changing it. */
export class UpdatesModal extends Modal {
  constructor(
    app: App,
    private readonly offers: UpdateOffer[],
    private readonly onConfirm: () => Promise<void>,
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(this.offers.length === 1 ? "Update 1 location" : `Update ${this.offers.length} locations`);
    this.contentEl.createEl("p", {
      text: "Each location's pin moves to the newer release and its sources are fetched again. Characters that use them will see the new content. A source new in the release is added switched off.",
    });
    const list = this.contentEl.createEl("ul");
    for (const o of this.offers) {
      const owner = "folder" in o.owner ? ` (character ${o.owner.folder})` : "";
      list.createEl("li", { text: `${o.name}${owner}: ${o.from} → ${o.to}` });
    }
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((button) =>
        button
          .setButtonText("Update")
          .setCta()
          .onClick(async () => {
            button.setDisabled(true);
            try {
              await this.onConfirm();
              new Notice(this.offers.length === 1 ? `Updated ${this.offers[0].name} to ${this.offers[0].to}` : `Updated ${this.offers.length} locations`);
              this.close();
            } catch (e) {
              new Notice(`Update failed: ${e instanceof Error ? e.message : String(e)}`);
              button.setDisabled(false);
            }
          }),
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
