/**
 * The desktop sheet's side panel, drawing what the narrow layout would open as a
 * bottom sheet: a right-click's details, a resource menu, an item's editor. It is
 * the same stack of the same bodies (`SheetHost docked`); what changes is that the
 * sheet stays usable beside it, which is the point of a resource menu left open.
 *
 * Only the top layer shows. The ones under it stay mounted, so going back finds
 * a picker's search and scroll where they were.
 *
 * The panel opens itself for something to show, and tucks itself away again when
 * the last thing closes — but only if it was tucked away to begin with. Opened by
 * hand, it stays open, empty, until it is put away by hand.
 */

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "../components";
import { DockedLayerContext, useDockedSheets } from "../narrow/sheet";
import { useSidePanel } from "./side-panel";

export function SheetDock({ empty }: { empty: ReactNode }): ReactNode {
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

  // Escape goes back one layer when focus is in the panel, before the panel's own
  // Escape (tuck a floating panel away) or the host's (close the top layer) see it.
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const top = layers[layers.length - 1];
    if (event.key !== "Escape" || !top) return;
    event.preventDefault();
    close(top.id);
  };

  if (!count)
    return (
      <div className="dg-dock-empty">
        <Icon name="mouse-pointer-click" />
        <p>{empty}</p>
      </div>
    );

  return (
    <div className="dg-dock" onKeyDown={onKey}>
      {layers.map((layer, depth) => (
        <DockedLayerContext key={layer.id} depth={depth}>
          <DockLayer
            title={layer.spec.title}
            subtitle={layer.spec.subtitle}
            body={layer.spec.body}
            actions={layer.spec.actions}
            tall={layer.spec.tall}
            top={depth === count - 1}
            back={depth > 0 ? { title: layers[depth - 1].spec.title, go: () => close(layer.id) } : undefined}
            dismiss={() => close(layers[0].id)}
          />
        </DockedLayerContext>
      ))}
    </div>
  );
}

function DockLayer({
  title,
  subtitle,
  body,
  actions,
  tall,
  top,
  back,
  dismiss,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  body: () => ReactNode;
  actions?: () => ReactNode;
  tall?: boolean;
  top: boolean;
  back?: { title: ReactNode; go: () => void };
  dismiss: () => void;
}): ReactNode {
  const heading = useId();
  return (
    <section
      className={tall ? "dg-dock-layer is-tall" : "dg-dock-layer"}
      aria-labelledby={heading}
      hidden={!top}
    >
      {back ? (
        <button type="button" className="dg-dock-back" onClick={back.go}>
          <Icon name="chevron-left" />
          <span className="dg-dock-back-label">{back.title}</span>
        </button>
      ) : null}
      <header className="dg-dock-head">
        <div className="dg-dock-titles">
          <h3 id={heading}>{title}</h3>
          {subtitle ? <p className="dg-dock-subtitle">{subtitle}</p> : null}
        </div>
        <button type="button" className="dg-dock-close" onClick={dismiss}>
          <Icon name="x" />
          <span className="dg-sr-only">Close</span>
        </button>
      </header>
      <div className="dg-dock-body">{body()}</div>
      {actions ? <footer className="dg-dock-actions">{actions()}</footer> : null}
    </section>
  );
}
