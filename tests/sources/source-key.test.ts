import { describe, expect, it } from "vitest";
import {
  describeLocation,
  inLocation,
  locationKey,
  normaliseLocation,
  parseLocationInput,
  parseSourceKey,
  sourceKey,
} from "../../src/core/sources/source-key";
import type { LocationRef } from "../../src/core/types";

describe("sourceKey", () => {
  it("is the type, the normalised location and the manifest id, without the pin", () => {
    expect(sourceKey({ type: "github", location: "Apollo-XIV/Dragonglass-Source-5e-SRD-5.1" }, "srd")).toBe(
      "github:apollo-xiv/dragonglass-source-5e-srd-5.1#srd",
    );
    const pinned = { type: "github" as const, location: "o/r", pin: "v1" };
    const repinned: LocationRef = { ...pinned, pin: "v2" };
    expect(sourceKey(pinned, "a")).toBe(sourceKey(repinned, "a"));
  });

  it("normalises a github location typed as a URL", () => {
    for (const typed of ["https://github.com/O/R", "https://github.com/o/r.git", "github.com/o/r/", "https://github.com/o/r/tree/v1/srd", "o/r/"])
      expect(normaliseLocation("github", typed)).toBe("o/r");
  });

  it("normalises vault paths the way Obsidian does", () => {
    expect(normaliseLocation("vault", "/Rules//Homebrew/./")).toBe("Rules/Homebrew");
    expect(normaliseLocation("vault", "Rules\\Homebrew")).toBe("Rules/Homebrew");
    expect(normaliseLocation("vault", "")).toBe("/");
    expect(normaliseLocation("vault", "Cafe\u0301")).toBe("Café");
  });

  it("normalises local paths: separators, dots, drive letters, UNC", () => {
    expect(normaliseLocation("path", "/home/me//srd/./x/../")).toBe("/home/me/srd");
    expect(normaliseLocation("path", "c:\\Users\\me\\srd\\")).toBe("C:/Users/me/srd");
    expect(normaliseLocation("path", "\\\\server\\share\\srd")).toBe("//server/share/srd");
    expect(normaliseLocation("path", "/")).toBe("/");
  });

  it("leaves a URL alone but for whitespace, and reads a zip as a vault or local path", () => {
    expect(normaliseLocation("url", " https://x.test/A.json ")).toBe("https://x.test/A.json");
    expect(normaliseLocation("zip", "/Downloads//srd.zip")).toBe("/Downloads/srd.zip");
    expect(normaliseLocation("zip", "Imports//srd.zip/")).toBe("Imports/srd.zip");
  });

  it("parses back, and tells which location a key is in", () => {
    const key = sourceKey({ type: "url", location: "https://x.test/a.json#frag" }, "srd");
    expect(parseSourceKey(key)).toEqual({ type: "url", location: "https://x.test/a.json#frag", id: "srd" });
    expect(parseSourceKey("nonsense")).toBeUndefined();
    expect(parseSourceKey("ftp:x#y")).toBeUndefined();
    const loc = { type: "github" as const, location: "https://github.com/O/R" };
    expect(inLocation("github:o/r#srd", loc)).toBe(true);
    expect(inLocation("github:o/r2#srd", loc)).toBe(false);
    expect(locationKey(loc)).toBe("github:o/r");
  });

  it("describes a location for messages", () => {
    expect(describeLocation({ type: "github", location: "me/repo", pin: "v1" })).toBe("me/repo@v1");
    expect(describeLocation({ type: "vault", location: "Rules" })).toBe("Rules");
  });
});

describe("parseLocationInput", () => {
  it("reads a repo URL alone as a github location, no folder anywhere", () => {
    expect(parseLocationInput("https://github.com/Apollo-XIV/dragonglass-source-5e-all")).toEqual({
      type: "github",
      location: "Apollo-XIV/dragonglass-source-5e-all",
    });
  });

  it("keeps the ref of a tree URL as the pin and drops the folder", () => {
    expect(parseLocationInput("https://github.com/o/r/tree/v1/srd24")).toEqual({ type: "github", location: "o/r", pin: "v1" });
    expect(parseLocationInput("https://github.com/o/r/tree/main/")).toEqual({ type: "github", location: "o/r", pin: "main" });
    expect(parseLocationInput("https://github.com/o/r/releases/tag/1.2.0")).toEqual({ type: "github", location: "o/r", pin: "1.2.0" });
    expect(parseLocationInput("https://github.com/o/r/blob/abc123/dragonglass.json")).toEqual({ type: "github", location: "o/r", pin: "abc123" });
    expect(parseLocationInput("https://github.com/o/r.git")).toEqual({ type: "github", location: "o/r" });
    expect(parseLocationInput("https://github.com/o/r?tab=readme#top")).toEqual({ type: "github", location: "o/r" });
  });

  it("reads owner/repo and owner/repo@tag", () => {
    expect(parseLocationInput(" o/r ")).toEqual({ type: "github", location: "o/r" });
    expect(parseLocationInput("o/my.repo@v1.2")).toEqual({ type: "github", location: "o/my.repo", pin: "v1.2" });
  });

  it("reads a bundle URL, a zip, an absolute path and a vault folder", () => {
    expect(parseLocationInput("https://example.com/srd.json")).toEqual({ type: "url", location: "https://example.com/srd.json" });
    expect(parseLocationInput("Imports/srd.zip")).toEqual({ type: "zip", location: "Imports/srd.zip" });
    expect(parseLocationInput('"/home/me/Downloads/srd.zip"')).toEqual({ type: "zip", location: "/home/me/Downloads/srd.zip" });
    expect(parseLocationInput("/home/me/srd")).toEqual({ type: "path", location: "/home/me/srd" });
    expect(parseLocationInput("C:\\srd")).toEqual({ type: "path", location: "C:\\srd" });
    expect(parseLocationInput("Homebrew")).toEqual({ type: "vault", location: "Homebrew" });
    expect(parseLocationInput("Rules/srd.json")).toEqual({ type: "vault", location: "Rules/srd.json" });
    expect(parseLocationInput("   ")).toBeUndefined();
  });

  it("takes the caller's word for the type when it has one", () => {
    expect(parseLocationInput("Rules/homebrew")).toMatchObject({ type: "github" });
    expect(parseLocationInput("Rules/homebrew", "vault")).toEqual({ type: "vault", location: "Rules/homebrew" });
    expect(parseLocationInput("https://github.com/o/r/tree/v2", "github")).toEqual({ type: "github", location: "o/r", pin: "v2" });
  });
});
