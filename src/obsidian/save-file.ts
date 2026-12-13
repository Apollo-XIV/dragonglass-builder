/**
 * Handing a file the plugin made to the platform to keep: the system save dialog on desktop,
 * the share sheet where the webview has one, and otherwise a file in the vault's export folder.
 * A table profile and an exported patch both go this way.
 */

import { Platform, normalizePath, type App } from "obsidian";

export interface SaveRequest {
  /** The file name offered, extension included. */
  name: string;
  text: string;
  /** Without the dot, for the save dialog's filter. */
  extension: string;
  /** The save dialog's name for the file type: "Table profile". */
  label: string;
  /** The share sheet's title. */
  title: string;
}

interface SaveDialog {
  showSaveDialog: (opts: unknown) => Promise<{ canceled: boolean; filePath?: string }>;
}

/** Resolves to where the file went, or undefined when the person cancelled. */
export async function saveToPlatform(app: App, request: SaveRequest, exportFolder: string): Promise<string | undefined> {
  const { name, text } = request;

  if (Platform.isDesktopApp) {
    const dialog = remoteDialog();
    if (dialog) {
      const result = await dialog.showSaveDialog({ defaultPath: name, filters: [{ name: request.label, extensions: [request.extension] }] });
      if (result.canceled || !result.filePath) return undefined;
      (require("node:fs") as typeof import("node:fs")).writeFileSync(result.filePath, text, "utf8");
      return result.filePath;
    }
  }

  const file = new File([text], name, { type: "application/json" });
  if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: request.title });
      return name;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return undefined;
    }
  }

  const dir = normalizePath(exportFolder || "Exports");
  let current = "";
  for (const part of dir.split("/").filter(Boolean)) {
    current = current ? `${current}/${part}` : part;
    if (!(await app.vault.adapter.exists(current))) await app.vault.adapter.mkdir(current);
  }
  const path = normalizePath(`${dir}/${name}`);
  await app.vault.adapter.write(path, text);
  return path;
}

function remoteDialog(): SaveDialog | undefined {
  try {
    return (require("@electron/remote") as { dialog: SaveDialog }).dialog;
  } catch {
    try {
      return (require("electron") as { remote?: { dialog: SaveDialog } }).remote?.dialog;
    } catch {
      return undefined;
    }
  }
}
