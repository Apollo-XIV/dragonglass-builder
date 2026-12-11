/**
 * The ways out of the Patches screens into surfaces that aren't built yet: reviewing a patch's
 * stale and orphaned edits, and sending one to a source as a pull request. Like
 * `openContentBrowser`, each is the one entry point its surface will replace.
 */

import { Notice, type App } from "obsidian";

/**
 * PLACEHOLDER until the stale/orphan review screen exists. Keep the signature stable.
 * TODO(patch-review): open the review of `patchId`'s stale and orphaned edits.
 */
export function openPatchReview(app: App, patchId: string): void {
  void app;
  new Notice("Reviewing a patch's changes isn't built yet.");
  console.debug("[dragonglass] openPatchReview (placeholder)", patchId);
}

/**
 * PLACEHOLDER until Send as PR exists. Keep the signature stable.
 * TODO(send-as-pr): offer `patchId` to a source as a pull request.
 */
export function sendPatchAsPR(app: App, patchId: string): void {
  void app;
  new Notice("Sending a patch as a pull request isn't built yet.");
  console.debug("[dragonglass] sendPatchAsPR (placeholder)", patchId);
}
