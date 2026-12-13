import { Modal, Setting, type App } from "obsidian";

export interface ConfirmOptions {
  /** Default "Cancel". */
  cancelLabel?: string;
  /** Lines listed under the body. */
  list?: string[];
  /** Focus the cancel button on open, so Enter takes the safe answer. */
  focusCancel?: boolean;
}

/**
 * A yes/no modal, for the one confirmation the sources panel needs: saving an
 * element the validator flagged. Resolves `false` on Escape or the backdrop too,
 * since a dropped confirmation should never be read as consent.
 */
export class ConfirmModal extends Modal {
  private resolve!: (ok: boolean) => void;
  private resolved = false;

  private constructor(
    app: App,
    private readonly title: string,
    private readonly body: string,
    private readonly confirmLabel: string,
    private readonly options: ConfirmOptions,
  ) {
    super(app);
  }

  static ask(app: App, title: string, body: string, confirmLabel = "Save anyway", options: ConfirmOptions = {}): Promise<boolean> {
    return new Promise((resolve) => {
      const modal = new ConfirmModal(app, title, body, confirmLabel, options);
      modal.resolve = resolve;
      modal.open();
    });
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h2", { text: this.title });
    contentEl.createEl("p", { text: this.body });
    if (this.options.list?.length) {
      const ul = contentEl.createEl("ul");
      for (const line of this.options.list) ul.createEl("li", { text: line });
    }

    let cancel: HTMLButtonElement | undefined;
    new Setting(contentEl)
      .addButton((button) => {
        cancel = button.buttonEl;
        button.setButtonText(this.options.cancelLabel ?? "Cancel").onClick(() => this.finish(false));
      })
      .addButton((button) =>
        button
          .setButtonText(this.confirmLabel)
          .setWarning()
          .onClick(() => this.finish(true)),
      );
    if (this.options.focusCancel) window.setTimeout(() => cancel?.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
    this.finish(false);
  }

  private finish(ok: boolean): void {
    if (this.resolved) return;
    this.resolved = true;
    this.resolve(ok);
    this.close();
  }
}
