/**
 * Every icon the plugin names by what it stands for rather than by what it
 * looks like: `dg-concentration`, not `hourglass`. Registered once at load so
 * `setIcon` (and so the `Icon` component) finds them by name like any other,
 * and so swapping a picture is a change here, not a hunt through the views.
 *
 * Four sources, all drawn in Lucide's 24-unit outline style:
 * - **Game icons** Lucide has no equivalent for (the d20, the vial).
 * - **The dice** (`dg-die-d20`...), filled silhouettes imported whole from `dice-icons.ts`.
 * - **Lucide icons newer than Obsidian's bundle**, vendored from lucide-static
 *   1.78.0 (ISC). Obsidian 1.14.5 ships without them.
 * - **Aliases** of the Lucide icons Obsidian does ship, copied out of
 *   `getIcon` at load. The spell icon roles come from the Dragonglass spell
 *   icon spec; a role's name is its content id where it has one, so
 *   `dg-damage-${damageType}` and `dg-school-${school}` need no lookup table.
 *
 * The paths are drawn in Lucide's 24-unit box, but `addIcon` wraps whatever it
 * is given in a `viewBox="0 0 100 100"` — so without the scale below, every one
 * of these renders at under a quarter size in the icon's top-left corner. No
 * stroke width is set: the group inherits Obsidian's `--icon-stroke` and the
 * scale carries it into the 24-unit box, so these weigh the same as the Lucide
 * icons beside them at every icon size.
 */

import { addIcon, getIcon } from "obsidian";
import { DICE } from "./dice-icons";

/** 24 units of drawing in the 100-unit box `addIcon` declares. */
const SCALE = 100 / 24;

const STROKE = 'fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"';

/**
 * A d20 face-on: one face in the middle, its edges running out to the silhouette's corners.
 * The facets are Iconoir's `hexagon-dice` (MIT, copyright (c) 2021 Luca Burgio), redrawn on
 * Lucide's `hexagon` so its corners round like the icons beside it.
 */
const D20 = `
  <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
  <path d="M12 7.5 16.5 15h-9z" />
  <path d="M12 2.5v5M3.5 6.7 12 7.5l8.5-.8M3.5 6.7 7.5 15M20.5 6.7 16.5 15M3.5 17.3l4-2.3M20.5 17.3l-4-2.3M7.5 15l4.5 6.5 4.5-6.5" />
`;

/** A flask with a fill line, for the hit point panel. */
const VIAL = `
  <path d="M8 3h8M9 3v6l-3.2 7.4A3 3 0 0 0 8.6 21h6.8a3 3 0 0 0 2.8-4.6L15 9V3" />
  <path d="M7.2 14h9.6" />
`;

/** Lucide `book-bookmark`. */
const BOOK_BOOKMARK = `
  <path d="M10 2v7.751a.25.25 0 00.407.195l2.28-1.834a.5.5 0 01.627 0l2.28 1.834A.25.25 0 0016 9.751V2" />
  <path d="M4 19.5v-15A2.5 2.5 0 016.5 2H19a1 1 0 011 1v18a1 1 0 01-1 1H6.5a1 1 0 010-5H20" />
`;

/** Lucide `letter-v`. */
const LETTER_V = `<path d="m6 4 5.765 15.835a.25.25 0 00.47 0L18 4" />`;

/** Lucide `letter-s`. */
const LETTER_S = `<path d="M17 4h-7a4 4 0 000 8h4a4 4 0 010 8H6" />`;

/** Lucide `letter-m`. */
const LETTER_M = `<path d="M4 20V4.253a.25.25 0 01.454-.144l6.727 9.467a1 1 0 001.63 0l6.735-9.468a.25.25 0 01.454.145V20" />`;

/** Lucide `line-dot-left-horizontal`. */
const LINE_DOT_LEFT = `
  <path d="M9 12h12" />
  <circle cx="6" cy="12" r="3" />
`;

/** Lucide `tombstone`. */
const TOMBSTONE = `
  <path d="M11 10h2" />
  <path d="M19 21V10a7 7 0 00-14 0v11" />
  <path d="M2 21h20" />
  <path d="M9 14h6" />
`;

/**
 * Lucide `circle-letter-p`, `-g`, `-e`, `-s` and `-c`, added in Lucide 1.64.0: the coins,
 * by denomination key, so `dg-coin-${key}` needs no lookup table.
 */
const COIN_RING = `<circle cx="12" cy="12" r="10" />`;
const COINS: Record<string, string> = {
  "dg-coin-pp": `<path d="M9 12h4a2 2 0 0 0 0-4H9.5a.5.5 0 0 0-.5.5V16" />${COIN_RING}`,
  "dg-coin-gp": `<path d="M12.5 12H15v2.268a.88.88 0 01-.263.65A4 4 0 1112 8h2.5" />${COIN_RING}`,
  "dg-coin-ep": `<path d="M15 8H9.5a.5.5 0 0 0-.5.5v7a.5.5 0 0 0 .5.5H15" /><path d="M9 12h4" />${COIN_RING}`,
  "dg-coin-sp": `<path d="M14.5 8H11a2 2 0 100 4h2a2 2 0 110 4H9" />${COIN_RING}`,
  "dg-coin-cp": `<path d="M15 9.354a4 4 0 1 0 0 5.292" />${COIN_RING}`,
};

/** Icons drawn here, by name. */
const DRAWN: Record<string, string> = {
  "dg-d20": D20,
  "dg-vial": VIAL,

  "dg-ritual": BOOK_BOOKMARK,
  "dg-verbal": LETTER_V,
  "dg-somatic": LETTER_S,
  // A costly material component shows this and `dg-material-cost` together.
  "dg-material": LETTER_M,
  "dg-area-line": LINE_DOT_LEFT,
  "dg-school-necromancy": TOMBSTONE,
  ...COINS,
};

/** Icons that are a Lucide icon Obsidian ships, by name. */
const ALIASES: Record<string, string> = {
  // A side panel's tuck-away and bring-back buttons, by the side it sits on.
  "dg-pane-close-right": "panel-right-close",
  "dg-pane-open-right": "panel-right-open",
  "dg-pane-close-left": "panel-left-close",
  "dg-pane-open-left": "panel-left-open",

  "dg-concentration": "hourglass",
  "dg-material-cost": "coins",
  "dg-action": "play",
  "dg-bonus-action": "fast-forward",
  "dg-reaction": "undo-2",

  "dg-range-self": "person-standing",
  "dg-range-touch": "hand",
  // Shown with the distance after it.
  "dg-range": "crosshair",

  "dg-damage-fire": "flame",
  "dg-damage-cold": "snowflake",
  "dg-damage-acid": "flask-conical",
  "dg-damage-poison": "bubbles",
  "dg-damage-necrotic": "skull",
  "dg-damage-radiant": "sun",
  "dg-damage-lightning": "zap",
  "dg-damage-thunder": "waves-horizontal",
  "dg-damage-force": "orbit",
  "dg-damage-psychic": "brain",
  "dg-damage-slashing": "sword",
  "dg-damage-piercing": "bow-arrow",
  "dg-damage-bludgeoning": "gavel",

  "dg-area-cube": "square-dashed",
  "dg-area-sphere": "circle-dashed",
  "dg-area-cylinder": "cylinder",
  "dg-area-emanation": "circle-dot-dashed",

  "dg-item-weapon": "sword",
  "dg-item-armor": "shirt",
  "dg-item-shield": "shield",
  "dg-item-ammunition": "bow-arrow",
  "dg-item-tool": "hammer",
  "dg-item-gear": "package",
  "dg-item-pack": "backpack",
  "dg-item-potion": "flask-conical",
  "dg-item-light-source": "lamp",
  "dg-item-container": "package-open",
  "dg-item-magic": "wand-sparkles",
  "dg-item-scroll": "scroll-text",
  "dg-item-wand": "wand",
  "dg-item-rod": "wand",
  "dg-item-focus": "gem",
  "dg-item-treasure": "gem",
  "dg-item-food": "drumstick",

  // An item's headline number in a list: armour class, a shield's bonus, what it heals.
  "dg-stat-ac": "shield-half",
  "dg-stat-heal": "heart",

  // The spellcasting section's own icon, kept apart from inspiration's sparkles.
  "dg-spells": "wand-sparkles",
  "dg-inspiration": "sparkles",

  "dg-rest": "moon",
  "dg-rest-short": "flame-kindling",
  "dg-rest-long": "bed",

  // The message log: every toast so far, and a field to roll in.
  "dg-message-log": "scroll-text",

  // The content manager: what a source or patch needs looking at, its header's import/export
  // menu, a section's reset to the vault's settings, and a source or patch that came from
  // elsewhere and isn't edited in place (and the way to make a patch editable again).
  "dg-status-error": "circle-alert",
  "dg-status-missing": "circle-help",
  "dg-status-update": "circle-arrow-up",
  "dg-status-new": "sparkle",
  "dg-status-stale": "clock-alert",
  "dg-status-orphan": "unlink",
  "dg-status-warning": "triangle-alert",
  "dg-import-export": "arrow-down-up",
  "dg-reset-to-vault": "rotate-ccw",
  "dg-read-only": "lock",
  "dg-editable": "lock-open",
  // A source's entries that another source supplies too.
  "dg-status-shared": "layers",
  // Where a location is: each kind's tile on the Sources screen, and a way out to it.
  "dg-location-github": "git-branch",
  "dg-location-vault": "folder",
  "dg-location-path": "hard-drive",
  "dg-location-zip": "file-archive",
  "dg-location-url": "link",
  "dg-open-location": "external-link",
  // Starting a source of your own, from the add flow.
  "dg-source-new": "folder-plus",

  "dg-school-abjuration": "shield",
  "dg-school-conjuration": "rotate-3d",
  "dg-school-divination": "scan-eye",
  "dg-school-enchantment": "hand-heart",
  "dg-school-evocation": "wand-sparkles",
  "dg-school-illusion": "venetian-mask",
  "dg-school-transmutation": "refresh-cw",

  // Learning and preparing.
  "dg-spell": "sparkles",
  "dg-learn": "plus",
  "dg-learned": "check",
  "dg-prepared": "bookmark-check",
  "dg-unprepared": "bookmark",
  "dg-always-prepared": "pin",
  "dg-spellbook": "book-open",
  "dg-swap": "arrow-left-right",

  // The purse: the transaction field's button, the details button, and what the
  // details button becomes while a transaction is open.
  "dg-transaction": "arrow-right-left",
  "dg-details-view": "square-arrow-out-up-right",
  "dg-transaction-confirm": "corner-down-left",
  "dg-transaction-cancel": "circle-x",
  "dg-purse-up": "arrow-up",
  "dg-purse-down": "arrow-down",

  // The currency details view: a transaction's category (`core/currency/categories.ts`, by key)...
  "dg-category-income": "gem",
  "dg-category-weapons": "swords",
  "dg-category-armour": "shield",
  "dg-category-gear": "backpack",
  "dg-category-food": "beer",
  "dg-category-lodging": "bed",
  "dg-category-travel": "route",
  "dg-category-services": "hammer",
  "dg-category-transfer": "arrow-left-right",
  "dg-category-misc": "ellipsis",
  // ...and an account's icon, by the role the inventory file stores (`ACCOUNT_ICONS`).
  "dg-account-all": "layers",
  "dg-account-on-hand": "hand-coins",
  "dg-account-pouch": "wallet",
  "dg-account-bank": "landmark",
  "dg-account-vault": "vault",
  "dg-account-stash": "warehouse",
  "dg-account-chest": "package",
  "dg-account-coins": "coins",
  "dg-account-gem": "gem",
  "dg-account-scroll": "scroll-text",
  // ...and the switch between its history's three views.
  "dg-history-list": "list",
  "dg-history-summary": "chart-pie",
  "dg-history-graph": "chart-line",
  // The item picker's Shop toggle.
  "dg-shop": "store",
};

/** Aliases drawn turned, so no view has to remember to turn them. */
const ROTATED: Record<string, { from: string; degrees: number }> = {
  // The spec turns the cone to point right, the way the line does.
  "dg-area-cone": { from: "triangle-dashed", degrees: -90 },
};

export function registerGameIcons(): void {
  for (const [name, svg] of Object.entries({ ...DRAWN, ...DICE })) addIcon(name, scaled(svg));
  for (const [name, from] of Object.entries(ALIASES)) alias(name, from);
  for (const [name, { from, degrees }] of Object.entries(ROTATED)) alias(name, from, degrees);
}

function alias(name: string, from: string, degrees = 0): void {
  const source = getIcon(from);
  if (!source) {
    console.warn(`dragonglass: no Lucide icon "${from}" to register as "${name}"`);
    return;
  }
  const body = degrees ? `<g transform="rotate(${degrees} 12 12)">${source.innerHTML}</g>` : source.innerHTML;
  addIcon(name, scaled(body));
}

function scaled(svg: string): string {
  return `<g transform="scale(${SCALE})" ${STROKE}>${svg}</g>`;
}
