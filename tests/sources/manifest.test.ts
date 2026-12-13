import { describe, expect, it } from "vitest";
import { MANIFEST_FILE, parseSourceManifest } from "../../src/core/sources/manifest";

describe("parseSourceManifest", () => {
  it("reads the spec's example", () => {
    const { manifest, diagnostics } = parseSourceManifest(
      JSON.stringify({
        format: "dragonglass-source",
        schemaVersion: 2,
        id: "daves-table",
        name: "Dave's Table Rules",
        description: "House rules for the Thursday game.",
        sourcebooks: ["daves"],
        patches: [
          { file: "patches/errata.5epatch", name: "Errata", locked: true },
          { file: "patches/flanking.5epatch", name: "Flanking", description: "Advantage when flanking.", default: false },
          { file: "patches/rest-gritty.5epatch", name: "Gritty rest", group: "rest", default: false },
        ],
      }),
    );
    expect(diagnostics).toEqual([]);
    expect(manifest).toMatchObject({ id: "daves-table", name: "Dave's Table Rules", sourcebooks: ["daves"] });
    expect(manifest?.patches).toEqual([
      { file: "patches/errata.5epatch", name: "Errata", default: true, locked: true },
      { file: "patches/flanking.5epatch", name: "Flanking", description: "Advantage when flanking.", default: false, locked: false },
      { file: "patches/rest-gritty.5epatch", name: "Gritty rest", group: "rest", default: false, locked: false },
    ]);
  });

  it("ignores a dragonglass.json that isn't ours, and says so", () => {
    const result = parseSourceManifest(JSON.stringify({ id: "x", name: "Some other tool's config" }));
    expect(result.manifest).toBeUndefined();
    expect(result.diagnostics[0]).toMatchObject({ severity: "warning" });
    expect(result.diagnostics[0].message).toContain("format");
    expect(parseSourceManifest(JSON.stringify({ format: "something-else", id: "x" })).manifest).toBeUndefined();
  });

  it("refuses broken JSON, a non-object and a missing or ambiguous id", () => {
    expect(parseSourceManifest("{").manifest).toBeUndefined();
    expect(parseSourceManifest("[]").manifest).toBeUndefined();
    expect(parseSourceManifest(JSON.stringify({ format: "dragonglass-source" })).manifest).toBeUndefined();
    expect(parseSourceManifest(JSON.stringify({ format: "dragonglass-source", id: "a#b" })).manifest).toBeUndefined();
    expect(parseSourceManifest(JSON.stringify({ format: "dragonglass-source", id: "a/b" })).manifest).toBeUndefined();
  });

  it("degrades the rest: defaults the name and version, drops bad patch entries", () => {
    const { manifest, diagnostics } = parseSourceManifest(
      JSON.stringify({
        format: "dragonglass-source",
        id: "x",
        sourcebooks: ["a", 3],
        patches: [
          { file: "./patches\\one.5epatch" },
          { name: "no file" },
          { file: "../escape.5epatch", name: "Escape" },
          { file: "/abs.5epatch", name: "Abs" },
          { file: "patches/one.5epatch", name: "Twice" },
          { file: "two.5epatch", name: "Two", default: "no", group: 4 },
        ],
      }),
      "me/repo: dragonglass.json",
    );
    expect(manifest).toMatchObject({ id: "x", name: "x", schemaVersion: 2, sourcebooks: ["a"] });
    expect(manifest?.patches).toEqual([
      { file: "patches/one.5epatch", name: "one", default: true, locked: false },
      { file: "two.5epatch", name: "Two", default: true, locked: false },
    ]);
    expect(diagnostics.every((d) => d.severity === "warning")).toBe(true);
    expect(diagnostics.length).toBeGreaterThanOrEqual(8);
    expect(diagnostics[0].message.startsWith("me/repo: dragonglass.json")).toBe(true);
  });

  it("reads another schemaVersion with a warning, and warns of two defaults in a group", () => {
    const { manifest, diagnostics } = parseSourceManifest(
      JSON.stringify({
        format: "dragonglass-source",
        schemaVersion: 3,
        id: "x",
        name: "X",
        patches: [
          { file: "a.5epatch", name: "A", group: "g" },
          { file: "b.5epatch", name: "B", group: "g" },
        ],
      }),
    );
    expect(manifest?.schemaVersion).toBe(3);
    expect(diagnostics.map((d) => d.path)).toEqual(["schemaVersion", "patches"]);
  });

  it("names the file it parses", () => {
    expect(MANIFEST_FILE).toBe("dragonglass.json");
  });
});
