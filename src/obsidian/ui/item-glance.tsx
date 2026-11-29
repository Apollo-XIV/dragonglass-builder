/**
 * An item's glance as one line under its name: the headline number with its icon, set
 * apart, then what kind of thing it is and its notes. Shared by the sheet's rows, the
 * desktop table and the item picker, so an item reads the same wherever it is listed.
 */

import { Fragment, type ReactNode } from "react";
import { itemGlance, type ItemGlance } from "../../core/item-glance";
import type { Element } from "../../core/types";
import { Icon } from "./components";

function statIcon(stat: NonNullable<ItemGlance["stat"]>): string | undefined {
  switch (stat.kind) {
    case "damage":
      return stat.damageType ? `dg-damage-${stat.damageType}` : undefined;
    case "armor":
    case "shield":
      return "dg-stat-ac";
    case "heal":
      return "dg-stat-heal";
  }
}

/** The glance as plain text, for a sheet's subtitle or a screen reader. */
export function glanceText(element: Element, extra: (string | undefined)[] = [], holds = false): string {
  const glance = itemGlance(element, { contents: !holds });
  const stat = glance.stat ? (glance.stat.kind === "heal" ? `heals ${glance.stat.text}` : glance.stat.text) : undefined;
  return [stat, glance.category, ...glance.notes, ...extra].filter(Boolean).join(" · ");
}

export function GlanceLine({
  element,
  extra = [],
  holds,
  className,
}: {
  element: Element;
  /** What the entry adds: weight, "attuned". */
  extra?: (string | undefined)[];
  /** The entry holds things, which `extra` says, so what the item comes with is left out. */
  holds?: boolean;
  className?: string;
}): ReactNode {
  const glance = itemGlance(element, { contents: !holds });
  const rest = [glance.category, ...glance.notes, ...extra].filter((part): part is string => !!part);
  if (!glance.stat && !rest.length) return null;
  const icon = glance.stat ? statIcon(glance.stat) : undefined;
  return (
    <span className={["dg-glance", className].filter(Boolean).join(" ")}>
      {glance.stat ? (
        <span className={`dg-glance-stat is-${glance.stat.kind}`}>
          {icon ? <Icon name={icon} /> : null}
          {glance.stat.text}
          {glance.stat.kind === "heal" ? <span className="dg-sr-only"> healing</span> : null}
        </span>
      ) : null}
      {rest.map((part, i) => (
        <Fragment key={part}>
          {/* The dot holds on to what comes before it, so a wrapped line never starts with one. */}
          {glance.stat || i > 0 ? <span aria-hidden="true">{"\u00a0· "}</span> : null}
          <span>{part}</span>
        </Fragment>
      ))}
    </span>
  );
}
