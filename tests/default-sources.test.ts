import { describe, expect, it } from "vitest";
import { DEFAULT_LOCATIONS, DEFAULT_SOURCE_ENTRIES, hasOldSources, withDefaults } from "../src/obsidian/settings";
import { inLocation, locationKey, parseSourceKey } from "../src/core/sources";

describe("default sources", () => {
  it("seeds both SRD repos as pinned locations, each with its one source on, when nothing has been saved", () => {
    const { locations, sources, localPatches, sourcebookFilter } = withDefaults(null);
    expect(locations.map((l) => l.location)).toEqual(["Apollo-XIV/dragonglass-source-5e-srd-5.1", "Apollo-XIV/dragonglass-source-5e-srd-5.2"]);
    for (const location of locations) {
      expect(location.type).toBe("github");
      // A release tag or a full commit SHA, never a branch.
      expect(location.pin).toMatch(/^([0-9a-f]{40}|\d+\.\d+\.\d+)$/);
    }
    expect(sources.map((s) => s.source)).toEqual([
      "github:apollo-xiv/dragonglass-source-5e-srd-5.1#srd",
      "github:apollo-xiv/dragonglass-source-5e-srd-5.2#srd24",
    ]);
    expect(sources.every((s) => s.enabled)).toBe(true);
    sources.forEach((s, i) => expect(inLocation(s.source, locations[i])).toBe(true));
    expect(localPatches).toEqual([]);
    expect(sourcebookFilter).toEqual({});
  });

  it("respects a saved configuration, including an empty one", () => {
    const empty = withDefaults({ locations: [], sources: [] });
    expect(empty.locations).toEqual([]);
    expect(empty.sources).toEqual([]);
  });

  it("hands out copies, so editing a pin never changes the defaults", () => {
    withDefaults(null).locations[0]!.pin = "edited";
    withDefaults(null).sources[0]!.enabled = false;
    expect(DEFAULT_LOCATIONS[0]!.pin).not.toBe("edited");
    expect(DEFAULT_SOURCE_ENTRIES[0]!.enabled).toBe(true);
  });

  it("resets old-shape settings to the defaults rather than migrating them", () => {
    const old = {
      sources: [{ id: "homebrew", type: "vault", location: "Homebrew", enabled: true }],
      caching: "all" as const,
    };
    expect(hasOldSources(old)).toBe(true);
    const settings = withDefaults(old as never);
    expect(settings.sources.map((s) => parseSourceKey(s.source)?.id)).toEqual(["srd", "srd24"]);
    expect(settings.locations.map(locationKey)).toEqual(DEFAULT_LOCATIONS.map(locationKey));
    // Everything that isn't sources survives.
    expect(settings.caching).toBe("all");
    expect(hasOldSources(withDefaults(null))).toBe(false);
    expect(hasOldSources(null)).toBe(false);
    expect(hasOldSources({ caching: "none" })).toBe(false);
  });
});
