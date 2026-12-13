#!/usr/bin/env node
/**
 * The validation CLI. Shares the plugin's validator exactly: JSON Schema-shaped
 * structural checks, then reference checks (sourcebooks exist, ids resolve,
 * expressions parse), and the source's shipped patches applied and checked. Claude Code
 * runs this on its own conversion output in a loop until it passes.
 *
 *   npm run validate -- content/srd
 *   npm run validate -- content/srd --with content/core --json
 *   npm run validate -- content/srd --strict     # warnings fail too
 *   npm run validate -- ../dragonglass-source-5e-all --patch my-fixes.5epatch
 *
 * The work is `src/node/validate.ts`, so tests can run it without a process.
 */

import { validate } from "../node/validate";

validate(process.argv.slice(2), {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
}).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    process.stderr.write(`validate: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
    process.exitCode = 2;
  },
);
