/**
 * Where the content browser is (docs/specs/content-browser-landing-spec.md): a stack of
 * routes, the top one shown, back popping one. Pure, so the view only renders the top and
 * saves the stack with its state, and a restart reopens the tab on the same page.
 *
 * The bottom of the stack is the landing, or a search while the landing's box has text: a
 * search replaces the landing in place rather than being pushed over it. Each route keeps its
 * own scroll position, written just before something is pushed over it, so coming back to a
 * results page finds it as it was left.
 */

import { isBrowseCategory } from "../content/browse-categories";
import type { BrowseCategory, SourceKey } from "../types";

export interface LandingRoute {
  type: "landing";
  scroll?: number;
}

/** The landing with text in its box. */
export interface SearchRoute {
  type: "search";
  text: string;
  scroll?: number;
}

/** A category's kinds together, or one kind. */
export type ResultsTarget = { category: BrowseCategory } | { kind: string };

export interface ResultsRoute {
  type: "results";
  target: ResultsTarget;
  /** A category page's kind chip; absent is "All". */
  kind?: string;
  /** The source dropdown; absent is "All sources". */
  source?: SourceKey;
  /** A sourcebook id, from `openContentBrowser({ kind, sourcebook })`. */
  sourcebook?: string;
  /** The filter box. */
  text: string;
  /** How many rows were loaded ("Show more"), so coming back loads as many again. */
  shown?: number;
  scroll?: number;
}

export interface EntityRoute {
  type: "entity";
  id: string;
  scroll?: number;
}

export type Route = LandingRoute | SearchRoute | ResultsRoute | EntityRoute;

/** Never empty: the landing (or a search) is always at the bottom. */
export type RouteStack = readonly Route[];

export const LANDING: LandingRoute = { type: "landing" };

export function initialStack(): RouteStack {
  return [LANDING];
}

export function top(stack: RouteStack): Route {
  return stack[stack.length - 1] ?? LANDING;
}

export function canPop(stack: RouteStack): boolean {
  return stack.length > 1;
}

export function push(stack: RouteStack, route: Route): RouteStack {
  return [...stack, route];
}

/** One step back; the bottom route stays. */
export function pop(stack: RouteStack): RouteStack {
  return canPop(stack) ? stack.slice(0, -1) : stack;
}

/** The top route changed in place: a chip, the filter text, the source. */
export function replaceTop(stack: RouteStack, route: Route): RouteStack {
  return [...stack.slice(0, -1), route];
}

/** Remembers how far the top route was scrolled. */
export function withScroll(stack: RouteStack, scroll: number): RouteStack {
  const current = top(stack);
  return (current.scroll ?? 0) === scroll ? stack : replaceTop(stack, { ...current, scroll });
}

/**
 * The landing's search box changed. Text turns the landing into a search, and clearing it
 * turns it back; anything pushed over it is left behind, since the box is only on the bottom.
 */
export function setSearch(stack: RouteStack, text: string): RouteStack {
  const current = top(stack);
  if (current.type !== "landing" && current.type !== "search") return stack;
  if (!text) return current.type === "landing" ? stack : replaceTop(stack, LANDING);
  return current.type === "search" && current.text === text ? stack : replaceTop(stack, { type: "search", text });
}

/** What `openContentBrowser` is given; the same shape as its `BrowserFilter`. */
export interface BrowserTarget {
  kind?: string;
  sourcebook?: string;
  text?: string;
  entity?: string;
}

/**
 * Where `openContentBrowser` lands: an entity's page over the landing, a kind's results with
 * the sourcebook and text applied, a search, or the landing. A sourcebook alone has no page
 * yet, which `unsupported` says so the caller can tell the user.
 */
export function stackFor(target: BrowserTarget): { stack: RouteStack; unsupported?: "sourcebook" } {
  if (target.entity) return { stack: [LANDING, { type: "entity", id: target.entity }] };
  if (target.kind)
    return {
      stack: [
        LANDING,
        {
          type: "results",
          target: { kind: target.kind },
          text: target.text ?? "",
          ...(target.sourcebook ? { sourcebook: target.sourcebook } : {}),
        },
      ],
    };
  if (target.text) return { stack: [{ type: "search", text: target.text }] };
  if (target.sourcebook) return { stack: [LANDING], unsupported: "sourcebook" };
  return { stack: [LANDING] };
}

// -- saving ---------------------------------------------------------------------------------

/** The stack as plain JSON, for the view's state. */
export function serialiseStack(stack: RouteStack): unknown {
  return JSON.parse(JSON.stringify(stack));
}

/** A saved stack read back; anything unreadable in it is dropped, and an empty one is the landing. */
export function restoreStack(value: unknown): RouteStack {
  if (!Array.isArray(value)) return initialStack();
  const routes = value.map(restoreRoute).filter((r): r is Route => r !== undefined);
  // Only the bottom may be the landing or a search.
  const [first, ...rest] = routes;
  const bottom = first && (first.type === "landing" || first.type === "search") ? [first] : [LANDING, ...(first ? [first] : [])];
  return [...bottom, ...rest.filter((r) => r.type !== "landing" && r.type !== "search")];
}

function restoreRoute(value: unknown): Route | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  const scroll = typeof v.scroll === "number" && Number.isFinite(v.scroll) && v.scroll > 0 ? { scroll: v.scroll } : {};
  const str = (x: unknown): x is string => typeof x === "string" && x.length > 0;
  switch (v.type) {
    case "landing":
      return { type: "landing", ...scroll };
    case "search":
      return str(v.text) ? { type: "search", text: v.text, ...scroll } : { type: "landing", ...scroll };
    case "entity":
      return str(v.id) ? { type: "entity", id: v.id, ...scroll } : undefined;
    case "results": {
      const t = v.target as Record<string, unknown> | undefined;
      const target: ResultsTarget | undefined =
        t && isBrowseCategory(t.category) ? { category: t.category } : t && str(t.kind) ? { kind: t.kind } : undefined;
      if (!target) return undefined;
      return {
        type: "results",
        target,
        ...(str(v.kind) ? { kind: v.kind } : {}),
        ...(str(v.source) ? { source: v.source } : {}),
        ...(str(v.sourcebook) ? { sourcebook: v.sourcebook } : {}),
        text: typeof v.text === "string" ? v.text : "",
        ...(typeof v.shown === "number" && Number.isInteger(v.shown) && v.shown > 0 ? { shown: v.shown } : {}),
        ...scroll,
      };
    }
    default:
      return undefined;
  }
}
