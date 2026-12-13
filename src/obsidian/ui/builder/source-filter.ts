/**
 * The filter's rules live in core (`core/content/source-filter.ts`), where the sourcebook
 * allow-list shares them. Re-exported here so the builder's imports stay put.
 */

export * from "../../../core/content/source-filter";
export type { SourcebookRef as SourceRef } from "../../../core/content/source-filter";
