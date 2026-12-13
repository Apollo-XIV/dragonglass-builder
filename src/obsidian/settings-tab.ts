import { PluginSettingTab, Setting, type App } from "obsidian";
import type DragonglassPlugin from "../main";
import { builtAt, commit } from "virtual:build-info";
import { ContentManagementModal } from "./content-management-modal";
import { SourceAccountSettings } from "./source-account-settings";
import type { CacheTier, NarrowSettings } from "./settings";
import { HOLD } from "./ui/narrow/constants";
import { rollMethod, ROLL_METHODS } from "./ui/builder/roll-methods";

export class DragonglassSettingTab extends PluginSettingTab {
  private account?: SourceAccountSettings;

  hide(): void {
    this.account?.hide();
    this.account = undefined;
  }

  constructor(
    app: App,
    private readonly plugin: DragonglassPlugin,
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Content sources" });
    new Setting(containerEl)
      .setName("Manage Content and Sources")
      .setDesc("Where content comes from, the patches laid over it and the sourcebooks the builder offers.")
      .addButton((button) => button.setButtonText("Manage").setCta().onClick(() => new ContentManagementModal(this.app, this.plugin).open()));
    this.account?.hide();
    this.account = new SourceAccountSettings(this.app, this.plugin, containerEl.createDiv());
    this.account.display();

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
    new Setting(containerEl)
      .setName("Experimental content editor")
      .setDesc("A throwaway prototype for editing a subclass and its features. Adds the \"Edit content (prototype)\" command.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.experimentalContentEditor).onChange(async (value) => {
          await this.plugin.setExperimentalContentEditor(value);
        }),
      );

    // So a running copy can be matched to a commit: a reload that didn't take shows here.
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: `Build ${commit}: ${new Date(builtAt).toLocaleString()}`,
    });
  }
}
