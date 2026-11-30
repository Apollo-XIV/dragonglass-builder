/**
 * A desktop side panel drawing what the narrow layout would open as bottom sheets: a
 * right-click's details, a resource menu, a picker, an item read from that picker. It is
 * the same stack of the same bodies (`SheetHost docked`); what changes is that the page
 * stays usable beside it, which is the point of a resource menu left open.
 *
 * Only the top layer shows. Its way in is the panel's trail — "Add items › Greataxe" —
 * across the head and down the rail when tucked away, and any step of it goes back there.
 * The layers under it stay mounted, so going back finds a picker's search and scroll
 * where they were.
 *
 * With nothing open it shows `base`: the builder's hover reading, the sheet's hint.
 *
 * The panel opens itself for something to show, and tucks itself away again when the
 * last thing closes — but only if it was tucked away to begin with. Opened by hand, it
 * stays open until it is put away by hand.
 */

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "../components";
import { DockedLayerContext, useDockedSheets } from "../narrow/sheet";
import { useSidePanel } from "./side-panel";

export function SheetDock({ base }: { base: ReactNode }): ReactNode {
  const { layers, close } = useDockedSheets();
  const side = useSidePanel();
  const opened = useRef(false);
  const count = layers.length;

  useEffect(() => {
    if (!side) return;
    if (count > 0 && !side.open) {
      opened.current = true;
      side.expand();
    } else if (count === 0 && opened.current) {
      opened.current = false;
      if (side.open) side.collapse();
    }
  }, [count]);

  // Each step goes back to itself by closing the one above it, with whatever is on that.
  useEffect(() => {
    side?.setTrail(
      count
        ? {
            crumbs: layers.map((layer, i) => ({
              label: layer.spec.title,
              go: i < count - 1 ? () => close(layers[i + 1].id) : undefined,
            })),
            close: () => close(layers[0].id),
          }
        : undefined,
    );
  }, [layers]);
  useEffect(() => () => side?.setTrail(undefined), []);

  // Escape goes back one step when focus is in the panel, before the panel's own Escape
  // (tuck a floating panel away) or the host's (close the top layer) see it.
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const top = layers[layers.length - 1];
    if (event.key !== "Escape" || !top) return;
    event.preventDefault();
    close(top.id);
  };

  if (!count) return base;

  return (
    <div className="dg-dock" onKeyDown={onKey}>
      {layers.map((layer, depth) => (
        <DockedLayerContext key={layer.id} depth={depth}>
          <section
            className={layer.spec.tall ? "dg-dock-layer is-tall" : "dg-dock-layer"}
            hidden={depth !== count - 1}
          >
            {/* A reading is headed by what it is; a picker or a form is named by the trail alone,
                and the room goes to its list. */}
            {layer.spec.tall ? (
              layer.spec.subtitle ? (
                <p className="dg-dock-subtitle">{layer.spec.subtitle}</p>
              ) : null
            ) : (
              <header className="dg-dock-head">
                <h3>{layer.spec.title}</h3>
                {layer.spec.subtitle ? <p className="dg-dock-subtitle">{layer.spec.subtitle}</p> : null}
              </header>
            )}
            <div className="dg-dock-body">{layer.spec.body()}</div>
            {layer.spec.actions ? <footer className="dg-dock-actions">{layer.spec.actions()}</footer> : null}
          </section>
        </DockedLayerContext>
      ))}
    </div>
  );
}

/** What an empty panel says: where things come from. */
export function DockHint({ icon, children }: { icon: string; children: ReactNode }): ReactNode {
  return (
    <div className="dg-dock-empty">
      <Icon name={icon} />
      <p>{children}</p>
    </div>
  );
}
