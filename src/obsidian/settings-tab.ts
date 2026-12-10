import { Modal, Notice, PluginSettingTab, Setting, TextComponent, type App } from "obsidian";
import type DragonglassPlugin from "../main";
import { builtAt, commit } from "virtual:build-info";
import {
  SECRET_STORAGE_UPDATE_MESSAGE,
  clearSessionLogin,
  forgetLogin,
  saveGithubToken,
  saveLogin,
  savedLoginExists,
  secretStorageAvailable,
  sessionLoginToken,
} from "./github-auth";
import { GithubLoginModal, PasswordModal, ensureLogin, updateFromGithub } from "./github-login-modal";
import { fetchGithubUser } from "./github-user";
import type { LocationRef, SourceAuth } from "../core/types";
import { describeLocation, inLocation, locationKey, normaliseVaultPath, parseLocationInput, parseSourceKey } from "../core/sources";
import type { PatchView } from "../core/content/catalog";
import { allowListFacets, patchCounts, setFilterMode, shippedBySource, toggleVaultPatch } from "./sources-ui";
import { removeLocation } from "./source-config";
import { describeLocationRef, RULESETS, type CacheTier, type NarrowSettings } from "./settings";
import { HOLD } from "./ui/narrow/constants";
import { rollMethod, ROLL_METHODS } from "./ui/builder/roll-methods";

export class DragonglassSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: DragonglassPlugin,
  ) {
    super(app, plugin);
  }

  private stopWatching?: () => void;
  private stopContent?: () => void;

  hide(): void {
    this.stopWatching?.();
    this.stopWatching = undefined;
    this.stopContent?.();
    this.stopContent = undefined;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Content sources" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text:
        "A location is where content comes from: a GitHub repo, a vault folder, a path, a zip or a URL. Each holds one or " +
        "more sources, found by their dragonglass.json. Sources load in order, highest priority first. A character can add " +
        "its own locations and switch these off in its sources file. The plugin's own core definitions always load last, " +
        "so any source can replace them.",
    });

    this.renderGithubAccount(containerEl);
    this.renderSourceAdder(containerEl);
    this.renderUpdates(containerEl.createDiv());
    this.renderSourcesArea(containerEl.createDiv());
    void this.renderRulesets(containerEl.createDiv());

    containerEl.createEl("h2", { text: "Content" });

    new Setting(containerEl)
      .setName("Caching")
      .setDesc(
        "None: nothing is kept on disk, so sources are fetched each time. Smart: a source is cached once a " +
          "character uses it. All: every source is cached for speed. A phone need not download everything.",
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ none: "None", smart: "Smart", all: "All" })
          .setValue(this.plugin.settings.caching)
          .onChange(async (value) => {
            this.plugin.settings.caching = value as CacheTier;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Enforce prerequisites")
      .setDesc(
        "On: options whose prerequisites aren't met are hidden. Off: every option stays selectable and unmet " +
          "prerequisites show as a warning.",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.enforceRequirements).onChange(async (value) => {
          this.plugin.settings.enforceRequirements = value;
          await this.plugin.saveSettings();
        }),
      );

    containerEl.createEl("h2", { text: "Characters" });

    new Setting(containerEl)
      .setName("Characters folder")
      .setDesc("Where New character creates folders.")
      .addText((text) =>
        text.setValue(this.plugin.settings.charactersFolder).onChange(async (value) => {
          this.plugin.settings.charactersFolder = value || "Characters";
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Export folder")
      .setDesc("Where Export character writes its JSON file, named after the character.")
      .addText((text) =>
        text.setValue(this.plugin.settings.exportFolder).onChange(async (value) => {
          this.plugin.settings.exportFolder = value.trim() || "Exports";
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Hit points for new levels")
      .setDesc("The default when a level is added. Each level's choice is recorded separately and can be changed.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ max: "Maximum", average: "Average", roll: "Rolled (enter the number)" })
          .setValue(this.plugin.settings.defaultHp)
          .onChange(async (value) => {
            this.plugin.settings.defaultHp = value as typeof this.plugin.settings.defaultHp;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Rolled ability scores")
      .setDesc("How a character's first pool of rolled ability scores is rolled. Pools added later roll the same way as the pools before them.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(Object.fromEntries(ROLL_METHODS.map((m) => [m.id, m.label])))
          .setValue(rollMethod(this.plugin.settings.defaultRollMethod).id)
          .onChange(async (value) => {
            this.plugin.settings.defaultRollMethod = value;
            await this.plugin.saveSettings();
          }),
      );

    containerEl.createEl("h2", { text: "Sheet layout" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text:
        "Layout lives in plugin settings rather than in a character, so a character file stays portable. " +
        "All colours come from your theme unless you set an accent here.",
    });

    new Setting(containerEl)
      .setName("Accent colour")
      .setDesc("A CSS colour. Leave empty to follow the theme.")
      .addText((text) =>
        text
          .setPlaceholder("#b4472e")
          .setValue(this.plugin.settings.layout.accent)
          .onChange(async (value) => {
            this.plugin.settings.layout.accent = value.trim();
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Compact")
      .setDesc("Tighter spacing. Phones always use the compact layout.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.layout.compact).onChange(async (value) => {
          this.plugin.settings.layout.compact = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Show stat breakdowns")
      .setDesc("Stat tooltips list every contribution and where it came from.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.layout.showBreakdowns).onChange(async (value) => {
          this.plugin.settings.layout.showBreakdowns = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Hide unverified markers")
      .setDesc(
        "In the builder, content the converter derived from Foundry's data or read from a feature's text carries a small marker until someone reviews it. " +
          "The marker is only a note; hiding it changes nothing else.",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.layout.hideUnverifiedMarkers).onChange(async (value) => {
          this.plugin.settings.layout.hideUnverifiedMarkers = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Hit point tracker")
      .setDesc(
        "The register keeps a running log of every change and takes typed entries (type ? in it for help). " +
          "The conventional tracker is fields and buttons. Both record the same history, so you can switch at any time.",
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption("register", "Register")
          .addOption("conventional", "Conventional")
          .setValue(this.plugin.settings.layout.hpTracker)
          .onChange(async (value) => {
            this.plugin.settings.layout.hpTracker = value === "conventional" ? "conventional" : "register";
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Spell level numerals")
      .setDesc("Show spell levels as roman numerals (I, II, III) or as numbers (1, 2, 3). Cantrips are a ◆ either way.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("roman", "Roman")
          .addOption("arabic", "Numbers")
          .setValue(this.plugin.settings.layout.numerals)
          .onChange(async (value) => {
            this.plugin.settings.layout.numerals = value === "arabic" ? "arabic" : "roman";
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Start in play mode")
      .setDesc("Hides builder controls when a sheet opens. Useful at the table.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.layout.playMode).onChange(async (value) => {
          this.plugin.settings.layout.playMode = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Pinned resources")
      .setDesc(
        "Resources the desktop sheet keeps in its stat cluster, most wanted first, comma separated. " +
          "A resource id, a pool key, or a slot target (\"slots.3\", \"pact\"). A character's own layout.5e " +
          "pins come first, and anything left over is chosen from the content's own pin weights.",
      )
      .addText((text) =>
        text
          .setPlaceholder("srd:barbarian:rage:rages, slots.1")
          .setValue(this.plugin.settings.layout.pins.join(", "))
          .onChange(async (value) => {
            this.plugin.settings.layout.pins = value
              .split(",")
              .map((pin) => pin.trim())
              .filter(Boolean);
            await this.plugin.saveSettings();
          }),
      );

    containerEl.createEl("h2", { text: "Narrow layout" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text:
        "The narrow layout is used on phones, on vertically held tablets and in any pane under about 900px wide. " +
        "It replaces the tabs with one scroll and a navigation rail. A character can override any of these for " +
        "itself in its layout.5e file, which also carries its accent colour.",
    });

    const narrow = <K extends keyof NarrowSettings>(key: K, value: NarrowSettings[K]): Promise<void> => {
      this.plugin.settings.narrow[key] = value;
      return this.plugin.saveSettings();
    };

    new Setting(containerEl)
      .setName("Layout")
      .setDesc("Auto follows the width of the pane the character is open in.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ auto: "Auto", narrow: "Narrow", desktop: "Desktop" })
          .setValue(this.plugin.settings.narrow.layout)
          .onChange(async (value) => narrow("layout", value as NarrowSettings["layout"])),
      );

    new Setting(containerEl)
      .setName("Desktop layout needs landscape")
      .setDesc("Keeps a large tablet held vertically on the narrow layout, even though it is wide enough.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.narrow.desktopNeedsLandscape)
          .onChange(async (value) => narrow("desktopNeedsLandscape", value)),
      );

    new Setting(containerEl)
      .setName("Rail side")
      .setDesc("Which thumb the navigation rail sits under.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ right: "Right", left: "Left" })
          .setValue(this.plugin.settings.narrow.railSide)
          .onChange(async (value) => narrow("railSide", value as NarrowSettings["railSide"])),
      );

    new Setting(containerEl)
      .setName("Rail height")
      .setDesc("Middle is vertically centred. Low sits just above Obsidian's floating toolbar.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ middle: "Middle", low: "Low" })
          .setValue(this.plugin.settings.narrow.railHeight)
          .onChange(async (value) => narrow("railHeight", value as NarrowSettings["railHeight"])),
      );

    new Setting(containerEl)
      .setName("Tapping a rail icon")
      .setDesc("Glide scrolls to the section; jump goes there at once.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ glide: "Glide", jump: "Jump" })
          .setValue(this.plugin.settings.narrow.railTap)
          .onChange(async (value) => narrow("railTap", value as NarrowSettings["railTap"])),
      );

    new Setting(containerEl)
      .setName("Scroll ticks")
      .setDesc("A short buzz when a section header reaches the top.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.narrow.scrollTicks).onChange(async (value) => narrow("scrollTicks", value)),
      );

    new Setting(containerEl)
      .setName("Hold time")
      .setDesc("How long to hold a number or a row before its details open.")
      .addSlider((slider) =>
        slider
          .setLimits(HOLD.minMs, HOLD.maxMs, 10)
          .setDynamicTooltip()
          .setValue(this.plugin.settings.narrow.holdMs)
          .onChange(async (value) => narrow("holdMs", value)),
      );

    new Setting(containerEl)
      .setName("Haptics")
      .setDesc("Short vibrations for rolls, holds and section ticks. Android only; everything has a visual counterpart.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.narrow.haptics).onChange(async (value) => narrow("haptics", value)),
      );

    new Setting(containerEl)
      .setName("Show info buttons")
      .setDesc("Adds a visible button to every holdable row, for when long-pressing is awkward.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.narrow.infoButtons).onChange(async (value) => narrow("infoButtons", value)),
      );

    new Setting(containerEl)
      .setName('"Hold to read" hint')
      .setDesc("Teaches the hold gesture the first couple of times a read-only row is tapped.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.narrow.holdHint).onChange(async (value) => narrow("holdHint", value)),
      );

    containerEl.createEl("h2", { text: "Advanced" });

    new Setting(containerEl)
      .setName("Write delay")
      .setDesc("Milliseconds to wait before writing after a change, so tapping HP in combat doesn't thrash the file.")
      .addText((text) =>
        text.setValue(String(this.plugin.settings.writeDebounceMs)).onChange(async (value) => {
          const parsed = Number(value);
          if (!Number.isFinite(parsed) || parsed < 0) return;
          this.plugin.settings.writeDebounceMs = Math.min(5000, parsed);
          await this.plugin.saveSettings();
        }),
      );
    // So a running copy can be matched to a commit: a reload that didn't take shows here.
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: `Build ${commit}: ${new Date(builtAt).toLocaleString()}`,
    });
  }

  private renderGithubAccount(containerEl: HTMLElement): void {
    const token = sessionLoginToken();
    const saved = savedLoginExists(this.app);
    const setting = new Setting(containerEl).setName("GitHub account");
    const again = (): void => this.display();
    if (token) {
      const note = saved
        ? "Unlocked until Obsidian closes."
        : "Signed in until Obsidian closes; nothing is saved on this device.";
      setting.setDesc(note);
      void fetchGithubUser(token).then((login) => {
        if (login) setting.setDesc(`Signed in as ${login}. ${note}`);
      });
      setting.addButton((button) =>
        button.setButtonText(saved ? "Lock" : "Sign out").onClick(() => {
          clearSessionLogin();
          again();
        }),
      );
      if (!saved && secretStorageAvailable(this.app))
        setting.addButton((button) =>
          button.setButtonText("Save with a password").onClick(() =>
            new PasswordModal(this.app, "set", (password) => saveLogin(this.app, token, password), again).open(),
          ),
        );
    } else if (saved) {
      setting
        .setDesc("A GitHub login is saved on this device, sealed with your password. Enter it to check private sources for updates.")
        .addButton((button) => button.setButtonText("Enter password").setCta().onClick(() => ensureLogin(this.app, again)));
    } else {
      setting
        .setDesc(
          "Sign in to add a private repo you can read, including ones you don't own, or to update one. " +
            "Fetched sources are cached in the vault, so you only need the login again to check for updates.",
        )
        .addButton((button) =>
          button
            .setButtonText("Sign in")
            .setCta()
            .onClick(() => new GithubLoginModal(this.app, again).open()),
        );
    }
    if (saved)
      setting.addExtraButton((button) =>
        button
          .setIcon("trash")
          .setTooltip("Forget the saved login")
          .onClick(() => {
            forgetLogin(this.app);
            again();
          }),
      );
  }

  /** Redraws itself when a scan finishes or an update lands, so the "to Update" button goes as soon as it has been used. */
  private renderUpdates(host: HTMLElement): void {
    this.stopWatching?.();
    const draw = (): void => {
      host.empty();
      const setting = new Setting(host)
        .setName("Source updates")
        .setDesc(
          "Looks for newer releases of GitHub sources pinned to a version. Nothing changes until you confirm. " +
            "Checked every few hours while Obsidian is open.",
        );
      const offers = this.plugin.updateOffers;
      if (offers.length)
        setting.addButton((button) =>
          button.setButtonText(`${offers.length} to Update`).setCta().onClick(() => this.plugin.confirmUpdates()),
        );
      setting.addButton((button) =>
        button.setButtonText("Scan for Updates").onClick(async () => {
          button.setDisabled(true);
          await this.plugin.checkForUpdates(true);
          // The source list below shows any "can't check" warnings the scan found.
          this.display();
        }),
      );
      new Setting(host).setName("Scan automatically").addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoCheckUpdates).onChange(async (value) => {
          this.plugin.settings.autoCheckUpdates = value;
          await this.plugin.saveSettings();
        }),
      );
    };
    draw();
    this.stopWatching = this.plugin.onUpdates(() => (host.isConnected ? draw() : undefined));
  }

  private renderSourceAdder(containerEl: HTMLElement): void {
    let input = "";
    let token = "";
    let useLogin = false;
    new Setting(containerEl)
      .setName("Add a location")
      .setDesc(
        "A GitHub repo (owner/repo, owner/repo@tag or a URL), a folder in this vault, an absolute path (desktop only), " +
          "a .zip file, or a URL to one bundle file. Every source in it is found; with one, it is switched on, with " +
          "several, you pick. GitHub locations should be pinned to a tag or commit.",
      )
      .addText((text) =>
        text.setPlaceholder("owner/repo, Sources/my-homebrew, or /home/me/dnd/my-homebrew").onChange((value) => {
          input = value;
        }),
      );
    if (sessionLoginToken())
      new Setting(containerEl)
        .setName("Use my GitHub login")
        .setDesc("For a private repo your account can read. It is fetched now and cached in the vault. Overrides the token below.")
        .addToggle((toggle) => toggle.onChange((value) => (useLogin = value)));
    const tokenSetting = new Setting(containerEl)
      .setName("Access token (private repos)")
      .setDesc(
        secretStorageAvailable(this.app)
          ? "Optional. A fine-grained personal access token with read-only access to the repo's Contents. Stored in Obsidian's secret storage, not in the vault."
          : SECRET_STORAGE_UPDATE_MESSAGE,
      )
      .addText((text) => {
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
        text.onChange((value) => {
          token = value;
        });
      });
    if (!secretStorageAvailable(this.app)) tokenSetting.setDisabled(true);
    new Setting(containerEl).addButton((button) =>
      button
        .setButtonText("Add")
        .setCta()
        .onClick(async () => {
          const parsed = parseLocationInput(input);
          if (!parsed) {
            new Notice("Enter a repo, URL, folder, path or zip.");
            return;
          }
          let auth: SourceAuth | undefined;
          if (useLogin) {
            if (parsed.type !== "github") {
              new Notice("A GitHub login is only for a GitHub repo.");
              return;
            }
            auth = { type: "oauth" };
          } else if (token.trim()) {
            if (parsed.type !== "github") {
              new Notice("A token is only for a private GitHub repo.");
              return;
            }
            try {
              auth = saveGithubToken(this.app, parsed.location, token);
            } catch (e) {
              new Notice(e instanceof Error ? e.message : String(e));
              return;
            }
          }
          button.setDisabled(true);
          const location: LocationRef = { ...parsed, ...(auth ? { auth } : {}) };
          const read = await this.plugin.addLocation(location);
          button.setDisabled(false);
          if (read.error) new Notice(read.error, 10000);
          else
            new Notice(
              read.sources.length === 1
                ? `Added ${describeLocation(location)}: ${read.sources[0].manifest.name}`
                : `Added ${describeLocation(location)}: ${read.sources.length} sources found, all off. Switch on the ones you want.`,
            );
          this.display();
        }),
    );
  }

  /**
   * Books that don't say which ruleset they are from, so the player can. Picker filters
   * group by ruleset; a book with none is shown whatever the filter says.
   */
  private async renderRulesets(host: HTMLElement): Promise<void> {
    const index = await this.plugin.indexFor();
    if (!host.isConnected) return;
    const undeclared = index.allSourcebooks().filter((book) => !book.ruleset && book.id !== "core");
    if (!undeclared.length) return;
    new Setting(host).setName("Rulesets").setHeading();
    for (const book of undeclared)
      new Setting(host)
        .setName(book.name)
        .setDesc("This book doesn't say which ruleset it is from.")
        .addDropdown((dropdown) =>
          dropdown
            .addOption("", "Not specified")
            .addOptions(Object.fromEntries(RULESETS.map((r) => [r, r])))
            .setValue(this.plugin.settings.rulesets[book.id] ?? "")
            .onChange((value) => this.plugin.setRuleset(book.id, value || undefined)),
        );
  }

  /**
   * The locations with their sources, the local patches and the allow-list: everything that
   * reads the catalog. Drawn into a host of its own and redrawn when content reloads, so the
   * counts follow the index without the fields above losing what is being typed.
   */
  private renderSourcesArea(host: HTMLElement): void {
    this.stopContent?.();
    const draw = (): void => {
      host.empty();
      this.renderLocationList(host);
      this.renderLocalPatches(host);
      this.renderAllowList(host);
    };
    draw();
    this.stopContent = this.plugin.onContentReloaded(() => (host.isConnected ? draw() : undefined));
    // Counts and manifests need the vault's index; build it once, then draw again.
    if (!this.plugin.vaultIndex)
      void this.plugin.indexFor().then(() => (host.isConnected ? draw() : undefined));
  }

  /**
   * The locations, each with the sources found in it as toggles. Order is load order across the
   * whole list, so raising a source moves it above the source before it wherever that is.
   */
  private renderLocationList(containerEl: HTMLElement): void {
    const { settings } = this.plugin;
    if (!settings.locations.length) {
      containerEl.createEl("p", {
        cls: "setting-item-description",
        text: "No locations yet. Without one, the builder has no species, classes or items to offer.",
      });
    }
    const catalog = this.plugin.catalog;
    const views = new Map(catalog.locations("vault").map((l) => [l.key, l]));

    for (const location of settings.locations) {
      const status = this.plugin.sources.locationStatus(location);
      const lKey = locationKey(location);
      const view = views.get(lKey);
      const detail = [
        status ? status.state : "not read yet",
        view?.updateAvailable ? `${view.updateAvailable} available` : "",
        ...(view?.errors ?? []).map((e) => `⚠ ${e}`),
      ]
        .filter(Boolean)
        .join(" · ");
      const setting = new Setting(containerEl).setName(describeLocationRef(location)).setDesc(detail).setHeading();
      setting.settingEl.addClass("dg-source-setting");

      if (location.type === "github") {
        const fields = setting.settingEl.createDiv({ cls: "dg-source-fields" });
        new TextComponent(fields)
          .setPlaceholder("pin")
          .setValue(location.pin ?? "")
          .onChange(async (value) => {
            this.updateLocation(lKey, { pin: value.trim() || undefined });
            this.plugin.sources.invalidate(lKey);
            await this.plugin.saveSettings();
          });
      }

      if (location.auth?.type === "oauth")
        setting.addExtraButton((button) =>
          button
            .setIcon("refresh-cw")
            .setTooltip("Update from GitHub")
            .onClick(() => void updateFromGithub(this.plugin, location)),
        );

      if (location.type === "github" && location.auth?.type !== "oauth")
        setting.addExtraButton((button) =>
          button
            .setIcon("key-round")
            .setTooltip(location.auth?.type === "token" ? "Update token" : "Add token")
            .onClick(() =>
              new TokenModal(this.app, location, async (token) => {
                // Only the secret changes; a location that had no token gains `auth` and nothing else.
                const auth = saveGithubToken(this.app, location.location, token, location.auth);
                if (location.auth?.type !== "token") {
                  this.updateLocation(lKey, { auth });
                  await this.plugin.saveSettings();
                }
                this.plugin.sources.invalidate(lKey);
                await this.plugin.reloadSources();
                new Notice(`Token saved for ${describeLocation(location)}`);
                this.display();
              }).open(),
            ),
        );

      setting.addExtraButton((button) =>
        button
          .setIcon("trash")
          .setTooltip("Remove this location and its sources")
          .onClick(async () => {
            const next = removeLocation(settings, location);
            settings.locations = next.locations;
            settings.sources = next.sources;
            this.plugin.sources.invalidate(lKey);
            await this.plugin.saveSettings();
            this.display();
          }),
      );

      const entries = settings.sources.filter((e) => inLocation(e.source, location));
      if (!entries.length && status?.state !== "loading")
        containerEl.createEl("p", { cls: "setting-item-description", text: status?.error ?? "No sources found here yet." });
      for (const entry of entries) this.renderSourceEntry(containerEl, entry.source);
    }

    // Sources whose location is gone (a hand-edited settings file): listed so they can be removed.
    const orphans = settings.sources.filter((e) => {
      const parsed = parseSourceKey(e.source);
      return !parsed || !settings.locations.some((l) => locationKey(l) === locationKey(parsed));
    });
    if (orphans.length) {
      new Setting(containerEl).setName("Sources without a location").setHeading();
      for (const entry of orphans) this.renderSourceEntry(containerEl, entry.source);
    }
  }

  private updateLocation(key: string, change: Partial<LocationRef>): void {
    this.plugin.settings.locations = this.plugin.settings.locations.map((l) => (locationKey(l) === key ? { ...l, ...change } : l));
  }

  private renderSourceEntry(containerEl: HTMLElement, key: string): void {
    const { settings } = this.plugin;
    const i = settings.sources.findIndex((e) => e.source === key);
    const entry = settings.sources[i];
    const view = this.plugin.catalog.sources("vault").find((s) => s.key === key);
    const name = view?.name ?? entry.found?.name ?? parseSourceKey(key)?.id ?? key;
    const detail = [
      view?.isNew ? "new" : "",
      view?.missing ? "missing" : "",
      view?.rulesetBadge ?? "",
      entry.enabled ? (view && view.state !== "disabled" ? `${view.state}${view.elementCount ? `, ${view.elementCount} elements` : ""}` : "not loaded yet") : "off",
      view?.error ? `⚠ ${view.error}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const setting = new Setting(containerEl).setName(name).setDesc(detail);
    setting.settingEl.addClass("dg-source-entry");
    setting.addToggle((toggle) =>
      toggle
        .setTooltip("Enabled")
        .setValue(entry.enabled)
        .onChange(async (value) => {
          // Seeing and choosing is what makes a new source no longer new.
          const found = entry.found ? { ...entry.found } : undefined;
          if (found) delete found.isNew;
          settings.sources = settings.sources.map((e) => (e.source === key ? { ...e, enabled: value, ...(found ? { found } : {}) } : e));
          await this.plugin.saveSettings();
          this.display();
        }),
    );
    if (i > 0)
      setting.addExtraButton((button) =>
        button
          .setIcon("arrow-up")
          .setTooltip("Raise priority")
          .onClick(async () => {
            const next = [...settings.sources];
            [next[i - 1], next[i]] = [next[i], next[i - 1]];
            settings.sources = next;
            await this.plugin.saveSettings();
            this.display();
          }),
      );
    if (view?.missing || !parseSourceKey(key))
      setting.addExtraButton((button) =>
        button
          .setIcon("trash")
          .setTooltip("Forget this source")
          .onClick(async () => {
            settings.sources = settings.sources.filter((e) => e.source !== key);
            await this.plugin.saveSettings();
            this.display();
          }),
      );

    const patches = shippedBySource(this.plugin.catalog, "vault").get(key) ?? [];
    if (patches.length) this.renderShippedPatches(containerEl, key, patches);
  }

  /**
   * A source's shipped patches: a checkbox each, a group as radio buttons with "None", and a
   * locked patch on and disabled. The group rule is `setPatchEnabled`'s, in core.
   */
  private renderShippedPatches(containerEl: HTMLElement, key: string, patches: PatchView[]): void {
    const list = containerEl.createDiv({ cls: "dg-patch-list" });
    const save = async (file: string, on: boolean): Promise<void> => {
      this.plugin.settings.sources = toggleVaultPatch(this.plugin.settings.sources, key, patches, file, on);
      await this.plugin.saveSettingsAndRefresh();
      this.display();
    };
    const line = (p: PatchView): string =>
      [p.description ?? "", p.locked ? "always on" : "", patchCounts(p)].filter(Boolean).join(" · ");
    const groups = new Set<string>();
    for (const p of patches) {
      if (p.group && !p.locked) {
        if (groups.has(p.group)) continue;
        groups.add(p.group);
        const members = patches.filter((m) => m.group === p.group && !m.locked);
        const row = list.createDiv({ cls: "dg-patch-row" });
        row.createSpan({ cls: "dg-patch-group", text: `${p.group}:` });
        const name = `dg-group-${key}-${p.group}`;
        const radio = (label: string, checked: boolean, onPick: () => void, title?: string): void => {
          const el = row.createEl("label", { cls: "dg-patch-option" });
          const input = el.createEl("input", { type: "radio", attr: { name } });
          input.checked = checked;
          input.addEventListener("change", () => (input.checked ? onPick() : undefined));
          el.appendText(` ${label}`);
          if (title) el.createSpan({ cls: "setting-item-description", text: ` (${title})` });
        };
        const on = members.find((m) => m.enabled);
        radio("None", !on, () => void (on ? save(on.file, false) : undefined));
        for (const m of members) radio(m.name, m.enabled, () => void save(m.file, true), line(m) || undefined);
        continue;
      }
      const el = list.createEl("label", { cls: "dg-patch-row dg-patch-option" });
      const input = el.createEl("input", { type: "checkbox" });
      input.checked = p.enabled;
      input.disabled = p.locked;
      input.addEventListener("change", () => void save(p.file, input.checked));
      el.appendText(` ${p.name}`);
      const desc = line(p);
      if (desc) el.createSpan({ cls: "setting-item-description", text: ` (${desc})` });
    }
  }

  /** Local `.5epatch` files: found anywhere in the vault, off until switched on, applied in this order. */
  private renderLocalPatches(containerEl: HTMLElement): void {
    const { settings } = this.plugin;
    new Setting(containerEl)
      .setName("Local patches")
      .setDesc("Patch files in this vault, applied after every source in this order, the last on top. A new file starts off.")
      .setHeading();
    if (!settings.localPatches.length) {
      containerEl.createEl("p", { cls: "setting-item-description", text: "No .5epatch files in this vault." });
      return;
    }
    const views = new Map(
      this.plugin.catalog
        .patches("vault")
        .filter((p) => p.kind === "local")
        .map((p) => [p.file, p]),
    );
    const move = async (i: number, j: number): Promise<void> => {
      const next = [...settings.localPatches];
      [next[i], next[j]] = [next[j], next[i]];
      settings.localPatches = next;
      await this.plugin.saveSettingsAndRefresh();
      this.display();
    };
    settings.localPatches.forEach((entry, i) => {
      const present = !!this.app.vault.getAbstractFileByPath(entry.path);
      const view = views.get(normaliseVaultPath(entry.path));
      const desc = [
        view && view.name !== entry.path ? entry.path : "",
        present ? "" : "not found in the vault",
        view ? patchCounts(view) : "",
        view?.diagnostics.some((d) => d.severity === "error") ? `⚠ ${view.diagnostics.find((d) => d.severity === "error")!.message}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const setting = new Setting(containerEl).setName(view?.name ?? entry.path).setDesc(desc);
      setting.addToggle((toggle) =>
        toggle.setValue(entry.enabled).onChange(async (value) => {
          settings.localPatches = settings.localPatches.map((e, j) => (j === i ? { ...e, enabled: value } : e));
          await this.plugin.saveSettingsAndRefresh();
        }),
      );
      if (i > 0)
        setting.addExtraButton((button) => button.setIcon("arrow-up").setTooltip("Apply earlier").onClick(() => void move(i, i - 1)));
      if (i < settings.localPatches.length - 1)
        setting.addExtraButton((button) => button.setIcon("arrow-down").setTooltip("Apply later").onClick(() => void move(i, i + 1)));
      if (!present)
        setting.addExtraButton((button) =>
          button
            .setIcon("trash")
            .setTooltip("Forget this patch")
            .onClick(async () => {
              settings.localPatches = settings.localPatches.filter((_, j) => j !== i);
              await this.plugin.saveSettings();
              this.display();
            }),
        );
    });
  }

  /**
   * The sourcebook allow-list (spec §5): each ruleset and sourcebook the vault's content has,
   * off, include or exclude. A character can replace it with its own in the builder.
   */
  private renderAllowList(containerEl: HTMLElement): void {
    const { settings } = this.plugin;
    new Setting(containerEl)
      .setName("Sourcebook allow-list")
      .setDesc(
        "Which rulesets and books the builder offers. Within rulesets or within books, included ones are alternatives and an excluded one is out; " +
          "the two are then combined. Nothing set offers everything. A character that already has something left out keeps it, with a note.",
      )
      .setHeading();
    const facets = allowListFacets(this.plugin.catalog, "vault");
    // A remembered entry for a book no longer loaded is still listed, so it can be cleared.
    const known = new Set([...facets.rulesets, ...facets.sources].map((f) => f.key));
    const stray = Object.keys(settings.sourcebookFilter)
      .filter((k) => !known.has(k))
      .map((key) => ({ key, label: key }));
    const all = [...facets.rulesets.map((f) => ({ ...f, label: `Ruleset ${f.label}` })), ...facets.sources, ...stray];
    if (!all.length) {
      containerEl.createEl("p", { cls: "setting-item-description", text: "No sourcebooks loaded yet." });
      return;
    }
    for (const facet of all)
      new Setting(containerEl)
        .setName(facet.label)
        .setDesc("title" in facet && typeof facet.title === "string" ? facet.title : "")
        .addDropdown((dropdown) =>
          dropdown
            .addOptions({ "": "Off", include: "Include", exclude: "Exclude" })
            .setValue(settings.sourcebookFilter[facet.key] ?? "")
            .onChange(async (value) => {
              settings.sourcebookFilter = setFilterMode(settings.sourcebookFilter, facet.key, value);
              await this.plugin.saveSettingsAndRefresh();
            }),
        );
  }
}

/** Asks for a replacement token, so changing it never means editing the source's entry. */
class TokenModal extends Modal {
  constructor(
    app: App,
    private readonly ref: LocationRef,
    private readonly onSave: (token: string) => Promise<void>,
  ) {
    super(app);
  }

  onOpen(): void {
    let token = "";
    this.setTitle(this.ref.auth?.type === "token" ? "Update token" : "Add token");
    this.contentEl.createEl("p", {
      text: `A fine-grained token with read-only Contents access to ${this.ref.location}. The pin and the rest of the source stay as they are.`,
    });
    if (!secretStorageAvailable(this.app)) {
      this.contentEl.createEl("p", { text: SECRET_STORAGE_UPDATE_MESSAGE });
      return;
    }
    new Setting(this.contentEl)
      .addText((text) => {
        text.inputEl.type = "password";
        text.inputEl.autocomplete = "off";
        text.onChange((value) => {
          token = value;
        });
      })
      .addButton((button) =>
        button
          .setButtonText("Save")
          .setCta()
          .onClick(async () => {
            if (!token.trim()) return;
            try {
              await this.onSave(token);
              this.close();
            } catch (e) {
              new Notice(e instanceof Error ? e.message : String(e));
            }
          }),
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
