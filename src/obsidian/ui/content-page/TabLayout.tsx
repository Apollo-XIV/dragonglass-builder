/**
 * The content page tab's frame. The tab's own width decides its layout, as the browser's does;
 * nothing in the page asks the platform. Pickers, forms and readings open through `useSheet`: on
 * a desktop in a side panel beside the page (`content-page-panel`, tucked away until something
 * opens in it), on a phone as bottom sheets.
 */

import { useRef, type ReactNode } from "react";
import type DragonglassPlugin from "../../../main";
import { DockHint, SheetDock } from "../desktop/sheet-dock";
import { SidePanel } from "../desktop/side-panel";
import { useLayoutMode } from "../narrow/layout-mode";
import { SheetHost } from "../narrow/sheet";

/** How wide the page wants to be beside the panel, in px; narrower and the panel floats over it. */
const PAGE_MAIN_MIN = 560;

export function TabLayout({ plugin, children }: { plugin: DragonglassPlugin; children?: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const mode = useLayoutMode(ref, plugin.settings.narrow);
  const scroll = <div className="dg-content-page-scroll">{children}</div>;
  return (
    <div ref={ref} className="dg-layout dg-content-page-host" data-layout={mode}>
      <SheetHost docked={mode === "desktop"}>
        {mode === "desktop" ? (
          <SidePanel id="content-page-panel" className="dg-content-page-split" label="Panel" icon="panel-right" mainMin={PAGE_MAIN_MIN} defaultWidth={380} defaultOpen={false} main={scroll}>
            <SheetDock base={<DockHint icon="wrench">Add or edit a mechanic, or read a granted spell, and it opens here.</DockHint>} />
          </SidePanel>
        ) : (
          scroll
        )}
      </SheetHost>
    </div>
  );
}
