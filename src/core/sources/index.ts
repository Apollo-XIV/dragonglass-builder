/**
 * Locations, discovery and manifests (docs/specs/sources-rework-spec.md §4): the pure half.
 * The plugin's readers and settings build on these; nothing here touches Obsidian.
 */

export * from "./manifest";
export * from "./source-key";
export * from "./reader";
export * from "./discovery";
export * from "./reconcile";
export * from "./patch-toggles";
export * from "./local-patches";
export * from "./scope";
export * from "./source-list";
export * from "./new-source";
