/**
 * The settings about sources that belong to this device or to the plugin rather than to a
 * scope's configuration: the GitHub account, how often updates are looked for, and the ruleset
 * of a book that names none. Drawn with Obsidian's `Setting` into the settings tab, under the
 * way into Content Management, which is where every location, source and patch is managed.
 */

import { Setting, type App } from "obsidian";
import type DragonglassPlugin from "../main";
import { clearSessionLogin, forgetLogin, saveLogin, savedLoginExists, secretStorageAvailable, sessionLoginToken } from "./github-auth";
import { GithubLoginModal, PasswordModal, ensureLogin } from "./github-login-modal";
import { fetchGithubUser } from "./github-user";
import { RULESETS } from "./settings";

export class SourceAccountSettings {
  private stopWatching?: () => void;

  constructor(
    private readonly app: App,
    private readonly plugin: DragonglassPlugin,
    private readonly containerEl: HTMLElement,
  ) {}

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    this.renderGithubAccount(containerEl);
    this.renderUpdates(containerEl.createDiv());
    void this.renderRulesets(containerEl.createDiv());
  }

  hide(): void {
    this.stopWatching?.();
    this.stopWatching = undefined;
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
            "Checked when Obsidian starts and every few hours while it is open.",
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
}
