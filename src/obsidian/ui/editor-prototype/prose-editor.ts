/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * This file is the adapter, the one piece expected to outlive the prototype
 * (docs/specs/content-editor-prototype-spec.md §5). It embeds Obsidian's own live markdown
 * editor, which is not exported and has no official API, so every piece of that hackery lives
 * here behind `createProseEditor`. Nothing else in the plugin touches the internal editor class.
 *
 * Getting the editor class: derived from Fevol's "Embeddable CM Markdown Editor" gist
 * (https://gist.github.com/Fevol/caa478ce303e69eabede7b12b2323838), itself from mgmeyers'
 * obsidian-kanban editor code. That code is MIT licensed:
 *
 *   Copyright 2024 Matthew Meyers, Fevol
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a copy of this
 *   software and associated documentation files (the "Software"), to deal in the Software
 *   without restriction, including without limitation the rights to use, copy, modify, merge,
 *   publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons
 *   to whom the Software is furnished to do so, subject to the following conditions:
 *
 *   The above copyright notice and this permission notice shall be included in all copies or
 *   substantial portions of the Software.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
 *   INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
 *   PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
 *   FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 *   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
 *   DEALINGS IN THE SOFTWARE.
 *
 * Unlike the gist it uses no monkey-around (one shared patch of `setActiveLeaf` instead), binds
 * no Enter or Mod+Enter keys (Enter inserts a newline, as in a note), and never throws: anything
 * that goes wrong gives a plain auto-sizing textarea with the same contract.
 */

import type { App } from "obsidian";

export interface ProseEditorOptions {
  value: string;
  placeholder?: string;
  onChange(value: string): void;
  onFocus?(): void;
  onBlur?(): void;
  /** For resolving links; the root element's source file. */
  sourcePath?: string;
}

export interface ProseEditorHandle {
  readonly kind: "obsidian" | "fallback";
  getValue(): string;
  /** Applies only when it differs from the document. */
  setValue(value: string): void;
  focus(): void;
  destroy(): void;
}

let forceFallback = false;

/** The "Force plain prose editor (dev)" command: every editor made after this is the textarea. */
export function setForceFallback(on: boolean): void {
  forceFallback = on;
}

export function isFallbackForced(): boolean {
  return forceFallback;
}

/**
 * Never throws. Obsidian's editor where it can be had, otherwise (with one `console.warn`) an
 * auto-sizing textarea.
 */
export function createProseEditor(app: App, container: HTMLElement, options: ProseEditorOptions): ProseEditorHandle {
  if (!forceFallback) {
    try {
      const Editor = resolveEditorClass(app);
      if (Editor) return obsidianHandle(app, container, Editor, options);
    } catch (e) {
      warnOnce("constructing Obsidian's editor failed", e);
    }
  }
  return fallbackHandle(container, options);
}

// -- the internal editor ----------------------------------------------------------

/** What this file relies on of Obsidian's internal `ScrollableMarkdownEditor`. */
interface InternalEditor {
  app: App;
  editor: { cm: CodeMirrorView };
  owner: { editMode?: unknown; editor?: unknown };
  containerEl: HTMLElement;
  _loaded: boolean;
  set(value: string, clear?: boolean): void;
  load(): void;
  unload(): void;
  destroy(): void;
  onUpdate(update: unknown, changed: boolean): void;
  buildLocalExtensions(): unknown[];
}

interface CodeMirrorView {
  state: { doc: { toString(): string; length: number }; selection: { main: { head: number } } };
  contentDOM: HTMLElement;
  dom: HTMLElement;
  hasFocus: boolean;
  focus(): void;
  dispatch(spec: unknown): void;
}

type InternalCtor = new (app: App, container: HTMLElement, owner: unknown) => InternalEditor;

interface Hooks {
  placeholder?: string;
  onChange(value: string): void;
}

type EmbeddedCtor = new (app: App, container: HTMLElement, hooks: Hooks) => InternalEditor & { hooks: Hooks; setQuietly(value: string): void };

/** Resolved once, lazily: the subclass, or null once resolving has failed. */
let resolved: EmbeddedCtor | null | undefined;

let warned = false;
function warnOnce(what: string, e: unknown): void {
  if (warned) return;
  warned = true;
  console.warn(`Dragonglass: ${what}; using a plain text editor instead.`, e);
}

/**
 * The editor class, found by making a throwaway markdown embed, turning it editable, and walking
 * up from its edit mode to the constructor. The embed is unloaded at once.
 */
function resolveEditorClass(app: App): EmbeddedCtor | null {
  if (resolved !== undefined) return resolved;
  try {
    const registry = (app as unknown as { embedRegistry?: { embedByExtension?: Record<string, (ctx: unknown, file: unknown, subpath: string) => unknown> } }).embedRegistry;
    const md = registry?.embedByExtension?.md;
    if (typeof md !== "function") throw new Error("app.embedRegistry.embedByExtension.md is missing");
    const embed = md({ app, containerEl: document.createElement("div") }, null, "") as {
      editable: boolean;
      showEditor(): void;
      editMode?: object;
      unload(): void;
    };
    let Base: InternalCtor;
    try {
      embed.editable = true;
      embed.showEditor();
      if (!embed.editMode) throw new Error("the embed made no edit mode");
      Base = Object.getPrototypeOf(Object.getPrototypeOf(embed.editMode)).constructor as InternalCtor;
    } finally {
      embed.unload();
    }
    resolved = subclass(Base);
  } catch (e) {
    warnOnce("Obsidian's editor could not be found", e);
    resolved = null;
  }
  return resolved;
}

/** Hooks for the editor being constructed, which `buildLocalExtensions` may need before the constructor has set them. */
let constructing: Hooks | undefined;

function subclass(Base: InternalCtor): EmbeddedCtor {
  // Obsidian externalises CodeMirror, so this is its own copy. Required lazily so the tests,
  // which never get this far, don't load it.
  const view: typeof import("@codemirror/view") = require("@codemirror/view");

  return class Embedded extends Base {
    hooks: Hooks;
    private quiet = false;

    constructor(app: App, container: HTMLElement, hooks: Hooks) {
      constructing = hooks;
      try {
        // The owner stands in for a MarkdownView: scrolling and the mode are asked of it.
        super(app, container, { app, onMarkdownScroll: () => {}, getMode: () => "source" });
      } finally {
        constructing = undefined;
      }
      this.hooks = hooks;
      // Editor commands expect a MarkdownView whose editMode is the editor.
      this.owner.editMode = this;
      this.owner.editor = this.editor;
      this.setQuietly("");
    }

    /** Sets the document without reporting it as an edit. From Obsidian 1.5.8 the editor renders blank until `set` is called. */
    setQuietly(value: string): void {
      this.quiet = true;
      try {
        this.set(value, false);
      } finally {
        this.quiet = false;
      }
    }

    onUpdate(update: unknown, changed: boolean): void {
      super.onUpdate(update, changed);
      if (changed && !this.quiet) this.hooks.onChange(this.editor.cm.state.doc.toString());
    }

    buildLocalExtensions(): unknown[] {
      const extensions = super.buildLocalExtensions();
      const text = (this.hooks ?? constructing)?.placeholder;
      if (text) extensions.push(view.placeholder(text));
      return extensions;
    }
  };
}

// -- focus and the workspace ---------------------------------------------------------

/**
 * Editors alive now. While any has focus, the workspace is kept from moving focus to a leaf,
 * as the gist does; one shared patch, put on for the first and taken off after the last.
 */
const live = new Set<{ cm: CodeMirrorView }>();
let unpatch: (() => void) | undefined;

function holdFocus(app: App, entry: { cm: CodeMirrorView }): void {
  live.add(entry);
  if (unpatch) return;
  const workspace = app.workspace as unknown as { setActiveLeaf?: (...args: unknown[]) => void };
  const original = workspace.setActiveLeaf;
  if (typeof original !== "function") return;
  const patched = function (this: unknown, ...args: unknown[]): void {
    if ([...live].some((e) => e.cm.hasFocus)) return;
    original.apply(this, args);
  };
  workspace.setActiveLeaf = patched;
  unpatch = () => {
    // Another plugin may have wrapped it since; only take back what is still ours.
    if (workspace.setActiveLeaf === patched) workspace.setActiveLeaf = original;
    unpatch = undefined;
  };
}

function releaseFocus(entry: { cm: CodeMirrorView }): void {
  live.delete(entry);
  if (!live.size) unpatch?.();
}

function obsidianHandle(app: App, container: HTMLElement, Editor: EmbeddedCtor, options: ProseEditorOptions): ProseEditorHandle {
  const view: typeof import("@codemirror/view") = require("@codemirror/view");
  const host = container.createDiv({ cls: "dg-editor-prose-host" });
  let editor: InstanceType<EmbeddedCtor>;
  try {
    editor = new Editor(app, host, { placeholder: options.placeholder, onChange: (v) => options.onChange(v) });
    editor.load();
    editor.setQuietly(options.value);
  } catch (e) {
    host.remove();
    throw e;
  }
  const { cm } = editor.editor;
  const entry = { cm };
  holdFocus(app, entry);

  const workspace = app.workspace as unknown as { activeEditor: unknown };
  let previous: unknown;
  let active = false;
  const scrollCaret = () => cm.dispatch({ effects: view.EditorView.scrollIntoView(cm.state.selection.main.head, { y: "nearest", yMargin: 48 }) });

  const onFocusIn = () => {
    if (!active) previous = workspace.activeEditor;
    active = true;
    // Obsidian's commands, hotkeys and the mobile toolbar act on the active editor.
    workspace.activeEditor = editor.owner;
    options.onFocus?.();
  };
  const onFocusOut = () => {
    // Chrome sends a blur when the element leaves the DOM; that is not the reader leaving.
    if (!editor._loaded) return;
    if (workspace.activeEditor === editor.owner) workspace.activeEditor = previous ?? null;
    active = false;
    options.onBlur?.();
  };
  // A click on the body outside the text (below the last line) focuses with the caret at the end.
  const onHostDown = (e: MouseEvent) => {
    if (e.target instanceof Node && cm.contentDOM.contains(e.target)) return;
    e.preventDefault();
    focusEnd();
  };
  // A phone's keyboard shrinks the visual viewport; keep the caret above it.
  const onViewport = () => {
    if (cm.hasFocus) scrollCaret();
  };
  cm.contentDOM.addEventListener("focusin", onFocusIn);
  cm.contentDOM.addEventListener("focusout", onFocusOut);
  host.addEventListener("mousedown", onHostDown);
  window.visualViewport?.addEventListener("resize", onViewport);

  const focusEnd = () => {
    cm.focus();
    cm.dispatch({ selection: { anchor: cm.state.doc.length }, effects: view.EditorView.scrollIntoView(cm.state.doc.length, { y: "nearest", yMargin: 48 }) });
  };

  let destroyed = false;
  return {
    kind: "obsidian",
    getValue: () => cm.state.doc.toString(),
    setValue: (value) => {
      if (!destroyed && value !== cm.state.doc.toString()) editor.setQuietly(value);
    },
    focus: () => {
      if (!destroyed) focusEnd();
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      cm.contentDOM.removeEventListener("focusin", onFocusIn);
      cm.contentDOM.removeEventListener("focusout", onFocusOut);
      host.removeEventListener("mousedown", onHostDown);
      window.visualViewport?.removeEventListener("resize", onViewport);
      if (workspace.activeEditor === editor.owner) workspace.activeEditor = previous ?? null;
      releaseFocus(entry);
      try {
        if (editor._loaded) editor.unload();
        editor.destroy();
      } catch (e) {
        console.warn("Dragonglass: tearing down an embedded editor", e);
      }
      host.remove();
    },
  };
}

// -- the fallback ------------------------------------------------------------------------

function fallbackHandle(container: HTMLElement, options: ProseEditorOptions): ProseEditorHandle {
  const area = container.ownerDocument.createElement("textarea");
  area.className = "dg-editor-prose-fallback";
  area.value = options.value;
  area.rows = 1;
  if (options.placeholder) area.placeholder = options.placeholder;
  container.appendChild(area);

  const fit = () => {
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight}px`;
  };
  const onInput = () => {
    fit();
    options.onChange(area.value);
  };
  const onFocus = () => options.onFocus?.();
  const onBlur = () => options.onBlur?.();
  area.addEventListener("input", onInput);
  area.addEventListener("focus", onFocus);
  area.addEventListener("blur", onBlur);
  fit();

  let destroyed = false;
  return {
    kind: "fallback",
    getValue: () => area.value,
    setValue: (value) => {
      if (destroyed || value === area.value) return;
      area.value = value;
      fit();
    },
    focus: () => {
      if (destroyed) return;
      area.focus();
      area.setSelectionRange(area.value.length, area.value.length);
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      area.removeEventListener("input", onInput);
      area.removeEventListener("focus", onFocus);
      area.removeEventListener("blur", onBlur);
      area.remove();
    },
  };
}
