/**
 * Where the content browser is (docs/specs/content-browser-landing-spec.md): a stack of
 * routes, the top one shown, back popping one. Pure, so the view only renders the top and
 * saves the stack with its state, and a restart reopens the tab on the same page with the
 * same selection.
 *
 * The landing is always at the bottom. There is no entity route: the reader is not a page
 * but the dock on a desktop and a sheet on a phone, and what it shows is the `selected` id of
 * the list or search under it. Each route keeps its own scroll position, written just before
 * something is pushed over it, so coming back finds a list as it was left.
 */

import { isBrowseCategory } from "../content/browse-categories";
import type { BrowseCategory, SourceKey } from "../types";

export interface LandingRoute {
  type: "landing";
  scroll?: number;
}

/** The "All kinds" list. */
export interface KindsRoute {
  type: "kinds";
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
  /** The row the reader shows. */
  selected?: string;
  scroll?: number;
}

export interface SearchRoute {
  type: "search";
  text: string;
  selected?: string;
  scroll?: number;
}

export type Route = LandingRoute | KindsRoute | ResultsRoute | SearchRoute;

/** Never empty: the landing is always at the bottom. */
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

/** One step back; the landing stays. */
export function pop(stack: RouteStack): RouteStack {
  return canPop(stack) ? stack.slice(0, -1) : stack;
}

/**
 * The top route changed in place: a chip, the filter text, a selection, or another category
 * chosen from the bar, which adds no step to go back through. The landing is never replaced.
 */
export function replace(stack: RouteStack, route: Route): RouteStack {
  return canPop(stack) ? [...stack.slice(0, -1), route] : push(stack, route);
}

/** Remembers how far the top route was scrolled. */
export function withScroll(stack: RouteStack, scroll: number): RouteStack {
  const current = top(stack);
  return (current.scroll ?? 0) === scroll ? stack : [...stack.slice(0, -1), { ...current, scroll }];
}

/** What the reader shows: the top route's selection, if it has one. */
export function selectedOf(route: Route): string | undefined {
  return route.type === "results" || route.type === "search" ? route.selected : undefined;
}

/** The top list or search with `id` selected, or nothing selected. Elsewhere, unchanged. */
export function select(stack: RouteStack, id: string | undefined): RouteStack {
  const current = top(stack);
  if ((current.type !== "results" && current.type !== "search") || current.selected === id) return stack;
  const { selected: _selected, ...rest } = current;
  return replace(stack, id === undefined ? rest : { ...rest, selected: id });
}

/**
 * Search from the box. The first search pushes over wherever it was typed; after that each
 * change replaces it. Empty text goes back to where the search began.
 */
export function setSearch(stack: RouteStack, text: string): RouteStack {
  const current = top(stack);
  if (!text) return current.type === "search" ? pop(stack) : stack;
  if (current.type === "search") return current.text === text ? stack : replace(stack, { type: "search", text });
  return push(stack, { type: "search", text });
}

/** What `openContentBrowser` is given; the same shape as its `BrowserFilter`. */
export interface BrowserTarget {
  kind?: string;
  sourcebook?: string;
  text?: string;
  entity?: string;
}

/** What `stackFor` needs to know of an entity: its kind, and whether the browser lists that kind. */
export type EntityKind = (id: string) => { kind: string; listed: boolean } | undefined;

/**
 * Where `openContentBrowser` lands: an entity selected in its kind's list (or in a search for
 * its id, when its kind has no list), a kind's list with the sourcebook and text applied, a
 * search, or the landing. A sourcebook alone has no page yet, which `unsupported` says so the
 * caller can tell the user.
 */
export function stackFor(target: BrowserTarget, kindOf: EntityKind): { stack: RouteStack; unsupported?: "sourcebook" } {
  if (target.entity) {
    const found = kindOf(target.entity);
    const route: Route = found?.listed
      ? { type: "results", target: { kind: found.kind }, text: "", selected: target.entity }
      : { type: "search", text: target.entity, selected: target.entity };
    return { stack: [LANDING, route] };
  }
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
  if (target.text) return { stack: [LANDING, { type: "search", text: target.text }] };
  if (target.sourcebook) return { stack: [LANDING], unsupported: "sourcebook" };
  return { stack: [LANDING] };
}

// -- saving ---------------------------------------------------------------------------------

/** The stack as plain JSON, for the view's state. */
export function serialiseStack(stack: RouteStack): unknown {
  return JSON.parse(JSON.stringify(stack));
}

/** A saved stack read back; anything unreadable in it is dropped, and the landing is always at the bottom. */
export function restoreStack(value: unknown): RouteStack {
  if (!Array.isArray(value)) return initialStack();
  const routes = value.map(restoreRoute).filter((r): r is Route => r !== undefined);
  const first = routes[0]?.type === "landing" ? routes[0] : LANDING;
  return [first, ...routes.filter((r) => r.type !== "landing")];
}

function restoreRoute(value: unknown): Route | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  const scroll = typeof v.scroll === "number" && Number.isFinite(v.scroll) && v.scroll > 0 ? { scroll: v.scroll } : {};
  const str = (x: unknown): x is string => typeof x === "string" && x.length > 0;
  const selected = str(v.selected) ? { selected: v.selected } : {};
  switch (v.type) {
    case "landing":
      return { type: "landing", ...scroll };
    case "kinds":
      return { type: "kinds", ...scroll };
    case "search":
      return str(v.text) ? { type: "search", text: v.text, ...selected, ...scroll } : undefined;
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
        ...selected,
        ...scroll,
      };
    }
    default:
      return undefined;
  }
}
