/**
 * Reading a `.5epatch` file (spec §3.1).
 *
 * A file-level problem (not JSON, wrong format, a schema version we don't know) means no
 * patch. A broken op does not: it stays in `ops` at its index, because ops are named by
 * index in reports, and `applyPatches` reports it as invalid without applying it.
 */

import type { Diagnostic } from "../types";
import { checkOp } from "./check";
import { PATCH_FORMAT, PATCH_SCHEMA_VERSION, type Patch, type PatchOp } from "./types";

export interface ParsedPatch {
  patch?: Patch;
  diagnostics: Diagnostic[];
}

// Patch problems reuse the validator's general code rather than widening DiagnosticCode.
const CODE: Diagnostic["code"] = "invalid-element";

export function parsePatch(text: string): ParsedPatch {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { diagnostics: [fileError(`not valid JSON: ${(e as Error).message}`)] };
  }
  return parsePatchObject(raw);
}

/** The same, for a patch already read as JSON (embedded in a table profile, say). */
export function parsePatchObject(raw: unknown): ParsedPatch {
  const diagnostics: Diagnostic[] = [];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { diagnostics: [fileError("a patch must be a JSON object")] };
  const p = raw as Record<string, unknown>;
  if (p.format !== PATCH_FORMAT)
    return { diagnostics: [fileError(`"format" must be "${PATCH_FORMAT}", not ${JSON.stringify(p.format)}`, "format")] };
  if (typeof p.schemaVersion !== "number" || !Number.isInteger(p.schemaVersion) || p.schemaVersion < 1)
    return { diagnostics: [fileError(`"schemaVersion" must be a positive integer`, "schemaVersion")] };
  if (p.schemaVersion > PATCH_SCHEMA_VERSION)
    return {
      diagnostics: [fileError(`schema version ${p.schemaVersion} is newer than this plugin reads (${PATCH_SCHEMA_VERSION})`, "schemaVersion")],
    };
  if (!Array.isArray(p.ops)) return { diagnostics: [fileError(`"ops" must be an array`, "ops")] };

  for (const field of ["name", "description"] as const)
    if (p[field] !== undefined && typeof p[field] !== "string")
      diagnostics.push(warning(`"${field}" must be a string; ignored`, field));
  if (p.authors !== undefined) {
    const ok =
      Array.isArray(p.authors) &&
      p.authors.every((a) => typeof a === "object" && a !== null && typeof (a as Record<string, unknown>).name === "string");
    if (!ok) diagnostics.push(warning(`"authors" must be a list of { name, github? }; ignored`, "authors"));
  }

  p.ops.forEach((op, i) => {
    const checked = checkOp(op);
    const subject = typeof op === "object" && op && typeof (op as Record<string, unknown>).id === "string" ? String((op as Record<string, unknown>).id) : undefined;
    if (!checked.ok) diagnostics.push({ severity: "error", code: CODE, message: `op ${i}: ${checked.error}`, subject, path: `ops[${i}]` });
    else for (const w of checked.warnings) diagnostics.push({ severity: "warning", code: CODE, message: `op ${i}: ${w}`, subject, path: `ops[${i}]` });
  });

  const patch: Patch = {
    format: PATCH_FORMAT,
    schemaVersion: p.schemaVersion,
    ...(typeof p.name === "string" ? { name: p.name } : {}),
    ...(typeof p.description === "string" ? { description: p.description } : {}),
    ...(diagnostics.some((d) => d.path === "authors") ? {} : p.authors !== undefined ? { authors: p.authors as Patch["authors"] } : {}),
    ops: p.ops as PatchOp[],
  };
  return { patch, diagnostics };
}

function fileError(message: string, path?: string): Diagnostic {
  return { severity: "error", code: CODE, message, path };
}
function warning(message: string, path?: string): Diagnostic {
  return { severity: "warning", code: CODE, message, path };
}
