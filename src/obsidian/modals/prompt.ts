import { Modal, Setting, type App } from "obsidian";

export interface PromptField {
  key: string;
  label: string;
  value?: string;
  placeholder?: string;
  /** Must not be left empty for the confirm button to work. */
  required?: boolean;
}

/**
 * A small dialog of text fields, for naming a new patch or renaming one. Resolves to the
 * values by key, trimmed, or `undefined` when it is cancelled, escaped or dismissed.
 */
export class PromptModal extends Modal {
  private resolve!: (values: Record<string, string> | undefined) => void;
  private resolved = false;
  private readonly values: Record<string, string> = {};

  private constructor(
    app: App,
    private readonly heading: string,
    private readonly fields: readonly PromptField[],
    private readonly confirmLabel: string,
  ) {
    super(app);
    for (const f of fields) this.values[f.key] = f.value ?? "";
  }

  static ask(app: App, heading: string, fields: readonly PromptField[], confirmLabel = "Save"): Promise<Record<string, string> | undefined> {
    return new Promise((resolve) => {
      const modal = new PromptModal(app, heading, fields, confirmLabel);
      modal.resolve = resolve;
      modal.open();
    });
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h2", { text: this.heading });
    const form = contentEl.createEl("form");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      this.submit();
    });
    this.fields.forEach((field, i) =>
      new Setting(form).setName(field.label).addText((text) => {
        text.setValue(this.values[field.key]).onChange((v) => (this.values[field.key] = v));
        if (field.placeholder) text.setPlaceholder(field.placeholder);
        if (i === 0) window.setTimeout(() => text.inputEl.select(), 0);
      }),
    );
    new Setting(form)
      .addButton((button) => button.setButtonText("Cancel").onClick(() => this.finish(undefined)))
      .addButton((button) =>
        button
          .setButtonText(this.confirmLabel)
          .setCta()
          .onClick(() => this.submit()),
      );
  }

  onClose(): void {
    this.contentEl.empty();
    this.finish(undefined);
  }

  private submit(): void {
    const values = Object.fromEntries(Object.entries(this.values).map(([k, v]) => [k, v.trim()]));
    if (this.fields.some((f) => f.required && !values[f.key])) return;
    this.finish(values);
  }

  private finish(values: Record<string, string> | undefined): void {
    if (this.resolved) return;
    this.resolved = true;
    this.resolve(values);
    this.close();
  }
}

/**
 * A question with a few answers, each a button: "Replace it" or "Keep both". Resolves to the
 * chosen answer's key, or `undefined` when it is cancelled, escaped or dismissed.
 */
export class ChoiceModal<K extends string> extends Modal {
  private resolve!: (key: K | undefined) => void;
  private resolved = false;

  private constructor(
    app: App,
    private readonly heading: string,
    private readonly body: string,
    private readonly choices: readonly { key: K; label: string; cta?: boolean }[],
  ) {
    super(app);
  }

  static ask<K extends string>(app: App, heading: string, body: string, choices: readonly { key: K; label: string; cta?: boolean }[]): Promise<K | undefined> {
    return new Promise((resolve) => {
      const modal = new ChoiceModal(app, heading, body, choices);
      modal.resolve = resolve;
      modal.open();
    });
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h2", { text: this.heading });
    contentEl.createEl("p", { text: this.body });
    const buttons = new Setting(contentEl).addButton((button) => button.setButtonText("Cancel").onClick(() => this.finish(undefined)));
    for (const choice of this.choices)
      buttons.addButton((button) => {
        button.setButtonText(choice.label).onClick(() => this.finish(choice.key));
        if (choice.cta) button.setCta();
      });
  }

  onClose(): void {
    this.contentEl.empty();
    this.finish(undefined);
  }

  private finish(key: K | undefined): void {
    if (this.resolved) return;
    this.resolved = true;
    this.resolve(key);
    this.close();
  }
}
