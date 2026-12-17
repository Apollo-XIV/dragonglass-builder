import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("extraction report", () => {
  it("exits cleanly, with one line, when the converter checkout is absent", () => {
    const run = spawnSync(resolve("node_modules/.bin/tsx"), ["scripts/extraction-report.ts"], {
      env: { ...process.env, DRAGONGLASS_CONVERTER: resolve("tests/fixtures/no-converter-here") },
      encoding: "utf8",
    });
    expect(run.status).toBe(0);
    expect(run.stdout.trim().split("\n")).toHaveLength(1);
    expect(run.stdout).toContain("no converter checkout");
  }, 30_000);
});
