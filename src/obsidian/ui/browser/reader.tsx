/**
 * The content browser's reader (docs/specs/content-browser-landing-spec.md, and
 * docs/specs/reader-editor-page-shell-spec.md): the selected row's whole page, in read mode,
 * drawn by the same `ContentPage` a tab draws. On a desktop it is the dock's base pane beside the
 * list, its header carrying Open in new tab and Edit (`ReaderActions`); on a phone a bottom sheet
 * from the same `useSheet`, with the two buttons in its title row.
 *
 * `readPage` is the one place an entity becomes a page, so nothing here knows what one holds.
 */

import { useEffect, useRef, type ReactNode } from "react";
import { readPage } from "../../../core/browser/read-page";
import type { Catalog } from "../../../core/content/catalog";
import { ContentPage, useLensState } from "../content-page/ContentPage";
import { showEditMenu } from "../content-page/edit-menu";
import { openContentPage } from "../content-page/open-page";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { useSheet } from "../narrow/sheet";

function Missing(): ReactNode {
  return <p className="dg-browser-muted">This element is no longer available.</p>;
}

/** The page for `id`, its lenses held here so they reset with the selection (the caller keys it). */
function ReaderPage({ catalog, id }: { catalog: Catalog; id: string }): ReactNode {
  const { plugin } = usePlugin();
  const lens = useLensState();
  const page = readPage(catalog, id);
  return page ? <ContentPage mode="read" page={page} lens={lens} index={plugin.vaultIndex} /> : <Missing />;
}

/**
 * Open in new tab, then Edit: for the side panel's header and the phone sheet's title row.
 * Nothing while there is no selection or it is gone.
 */
export function ReaderActions({ catalog, selected, className }: { catalog: Catalog; selected: string | undefined; className: string }): ReactNode {
  const { plugin } = usePlugin();
  const edit = useRef<HTMLButtonElement>(null);
  const entity = selected ? catalog.entity(selected, "vault") : undefined;
  if (!selected || !entity) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => void openContentPage(plugin, selected)}>
        <Icon name="square-arrow-out-up-right" />
        <span className="dg-sr-only">Open in new tab</span>
      </button>
      <button type="button" className={className} ref={edit} onClick={() => edit.current && void showEditMenu(plugin, selected, edit.current)}>
        <Icon name="pencil" />
        <span className="dg-sr-only">Edit</span>
      </button>
    </>
  );
}

/** The desktop reader: the dock's base pane, showing the selection until something else is selected. */
export function ReaderPane({ catalog, selected }: { catalog: Catalog; selected: string | undefined }): ReactNode {
  if (!selected)
    return (
      <div className="dg-browser-reader-empty">
        <Icon name="book-open" />
        <p>Select an entry to read it here.</p>
      </div>
    );
  return (
    <div className="dg-browser-reader">
      <ReaderPage key={selected} catalog={catalog} id={selected} />
    </div>
  );
}

/**
 * The phone reader: a bottom sheet for the selection. It opens when a row is selected and,
 * closed by its button, the scrim, a swipe or back, clears the selection. Switching to the
 * desktop layout closes the sheet without clearing it, so the dock shows the same thing.
 */
export function ReaderSheet({ catalog, selected, onClose }: { catalog: Catalog; selected: string | undefined; onClose: () => void }): null {
  const sheet = useSheet();
  // The selection now, read when a sheet closes: one replaced by the next selection, or by
  // this unmounting, isn't a request to clear it.
  const current = useRef(selected);
  current.current = selected;
  const leaving = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  // The latest catalog, read when the sheet redraws.
  const latest = useRef(catalog);
  latest.current = catalog;

  useEffect(() => {
    if (!selected) {
      sheet.close();
      return;
    }
    const id = selected;
    const dismiss = () => sheet.close();
    sheet.open({
      title: latest.current.entity(id, "vault")?.element?.name ?? id,
      headless: true,
      body: () => (
        <>
          <div className="dg-browser-reader-tools">
            <ReaderActions catalog={latest.current} selected={id} className="dg-browser-icon-button" />
            <button className="dg-browser-icon-button" onClick={dismiss}>
              <Icon name="x" />
              <span className="dg-sr-only">Close</span>
            </button>
          </div>
          <ReaderPage key={id} catalog={latest.current} id={id} />
        </>
      ),
      onClose: () => {
        if (!leaving.current && current.current === id) close.current();
      },
    });
  }, [selected, sheet]);

  useEffect(() => {
    // Set again on every mount: StrictMode mounts, unmounts and mounts again.
    leaving.current = false;
    return () => {
      leaving.current = true;
      sheet.close();
    };
  }, [sheet]);
  return null;
}
