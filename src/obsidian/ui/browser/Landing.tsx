/**
 * The landing (docs/specs/content-browser-landing-spec.md): the title and the count, the
 * search box, and ten tiles of one size: the seven categories, Bestiary, "All kinds" and
 * Create New, the two placeholders inert. It is the shutter header's open state, so
 * `ShutterHeader` draws it; the tiles are drawn here, and the compact ones the phone's
 * category list hangs from the bar.
 */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ALL_KINDS_TILE, BESTIARY_TILE, CREATE_NEW_TILE, type PlaceholderTileDef } from "../../../core/content/browse-categories";
import type { BrowseCategory } from "../../../core/types";
import { Icon } from "../components";
import { entriesLabel, type Landing } from "./model";
import { useBrowserNav } from "./parts";

/** Where a tile goes: a category's list, or the list of every kind. */
export type TileTarget = { category: BrowseCategory } | "kinds";

export interface TileView {
  key: string;
  target: TileTarget;
  label: string;
  tint: string;
  icon: string;
  count: number;
  detail: string;
}

/** The tiles that go somewhere: the categories and "All kinds", as the bar and the phone's category list show them. */
export function tilesOf(model: Landing): TileView[] {
  return [
    ...model.tiles.map((t) => ({
      key: t.category.key,
      target: { category: t.category.key } as TileTarget,
      label: t.category.label,
      tint: t.category.tint,
      icon: t.category.icon,
      count: t.count,
      detail: t.detail,
    })),
    { key: "kinds", target: "kinds" as const, label: ALL_KINDS_TILE.label, tint: ALL_KINDS_TILE.tint, icon: ALL_KINDS_TILE.icon, count: model.allKinds.count, detail: model.allKinds.detail },
  ];
}

/** The landing's ten tiles, in order: the placeholders sit among the others. */
export type LandingTile = { tile: TileView } | { placeholder: PlaceholderTileDef };

export function landingTiles(model: Landing): LandingTile[] {
  const tiles = tilesOf(model).map((tile) => ({ tile }));
  return [...tiles.slice(0, -1), { placeholder: BESTIARY_TILE }, tiles[tiles.length - 1]!, { placeholder: CREATE_NEW_TILE }];
}

export const tint = (color: string): CSSProperties => ({ "--dg-tint": color }) as CSSProperties;

export function Tile({ tile, onPick }: { tile: TileView; onPick: () => void }): ReactNode {
  return (
    <button className={tile.count ? "dg-browser-tile dg-browser-tinted" : "dg-browser-tile dg-browser-tinted is-muted"} style={tint(tile.tint)} onClick={onPick}>
      <span className="dg-browser-tile-top">
        <span className="dg-browser-tile-icon">
          <Icon name={tile.icon} />
        </span>
        {tile.count ? <span className="dg-browser-tile-count">{tile.count.toLocaleString("en-US")}</span> : null}
      </span>
      <span className="dg-browser-tile-text">
        <span className="dg-browser-tile-label">{tile.label}</span>
        <span className="dg-browser-tile-detail">{tile.count ? tile.detail : "Nothing yet"}</span>
      </span>
    </button>
  );
}

/** A tile for what is not built yet: the same anatomy, faded, "Soon" for its count, and nothing to press. */
export function PlaceholderTile({ tile }: { tile: PlaceholderTileDef }): ReactNode {
  return (
    <div className="dg-browser-tile dg-browser-tinted is-placeholder" style={tint(tile.tint)} aria-disabled="true">
      <span className="dg-browser-tile-top">
        <span className="dg-browser-tile-icon">
          <Icon name={tile.icon} />
        </span>
        <span className="dg-browser-tile-soon">Soon</span>
      </span>
      <span className="dg-browser-tile-text">
        <span className="dg-browser-tile-label">{tile.label}</span>
        <span className="dg-browser-tile-detail">{tile.detail}</span>
      </span>
    </div>
  );
}

/** A compact tile, for the category list under the phone's bar: icon, label and count in a row. */
export function CompactTile({ tile, current, onPick }: { tile: TileView; current: boolean; onPick: () => void }): ReactNode {
  return (
    <button
      className={["dg-browser-compact-tile", "dg-browser-tinted", current ? "is-current" : "", tile.count ? "" : "is-muted"].filter(Boolean).join(" ")}
      style={tint(tile.tint)}
      aria-current={current ? "true" : undefined}
      onClick={onPick}
    >
      <span className="dg-browser-tile-icon">
        <Icon name={tile.icon} />
      </span>
      <span className="dg-browser-tile-label">{tile.label}</span>
      <span className="dg-browser-tile-count">{tile.count ? tile.count.toLocaleString("en-US") : ""}</span>
    </button>
  );
}

/** The open header's contents: everything the landing is. */
export function LandingContent({
  model,
  onPick,
  autoFocus,
  openContentManagement,
}: {
  model: Landing;
  onPick: (target: TileTarget) => void;
  autoFocus: boolean;
  openContentManagement: () => void;
}): ReactNode {
  const nav = useBrowserNav();
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // A frame late: the layout is measured first, and it is not measured while a field has focus,
  // so focusing at once would hold a narrow tab in the desktop layout.
  useEffect(() => {
    if (!autoFocus) return;
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);

  return (
    <div className="dg-browser-landing">
      <h1 className="dg-browser-title">Content browser</h1>
      <p className="dg-browser-subtitle">{entriesLabel(model.total, "No entries")} across your sources</p>
      <div className="dg-browser-search">
        <Icon name="search" className="dg-browser-search-icon" />
        <input
          ref={input}
          type="search"
          className="dg-browser-search-input"
          placeholder="Search everything"
          aria-label="Search everything"
          value={value}
          enterKeyHint="search"
          onChange={(e) => {
            // The first letter takes the search to the bar, whose own box carries on from it.
            setValue("");
            if (e.target.value) nav.search(e.target.value);
          }}
        />
      </div>
      {model.empty ? (
        <div className="dg-browser-empty">
          <p className="dg-browser-empty-title">No content yet</p>
          <p>Add a source to browse its species, classes, spells and the rest here.</p>
          <button className="mod-cta" onClick={openContentManagement}>
            Manage content
          </button>
        </div>
      ) : (
        <>
          <h2 className="dg-browser-heading">Categories</h2>
          <div className="dg-browser-tiles">
            {landingTiles(model).map((t) =>
              "tile" in t ? <Tile key={t.tile.key} tile={t.tile} onPick={() => onPick(t.tile.target)} /> : <PlaceholderTile key={t.placeholder.key} tile={t.placeholder} />,
            )}
          </div>
        </>
      )}
    </div>
  );
}
