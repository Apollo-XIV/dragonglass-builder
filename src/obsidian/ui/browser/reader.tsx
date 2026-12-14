/**
 * The content browser's reader (docs/specs/content-browser-landing-spec.md): what a selected
 * row shows, through the builder's own `DetailSpec` and `DetailBody`, so a spell reads the way
 * it does in the builder. On a desktop it is the dock's base pane beside the list; on a phone
 * a bottom sheet from the same `useSheet`.
 *
 * `readerFor` is the one place an entity becomes a reading, so the reader-editor can replace
 * the reading without touching the list.
 */

import { useEffect, useRef, type ReactNode } from "react";
import type { Catalog, EntityView } from "../../../core/content/catalog";
import { suggestedFields } from "../../../core/content/kind-template";
import type { Fact } from "../../../core/content/facts";
import type { KindElement } from "../../../core/types";
import { Icon, Markdown } from "../components";
import { DetailBody, type DetailSpec } from "../builder/detail";
import { useSheet } from "../narrow/sheet";

export type Reading =
  | { type: "missing"; id: string }
  | { type: "entity"; id: string; spec: DetailSpec; patched: boolean; deleted: boolean };

/** What the reader shows for an id: the entity as the scope has it, or the source's own element under a banner when a patch deleted it. */
export function readerFor(view: EntityView | undefined, id: string, kindDef: (kind: string) => KindElement | undefined, nameOf: (id: string) => string | undefined): Reading {
  const element = view?.element ?? view?.unpatched;
  if (!view || !element) return { type: "missing", id };
  const source = view.origin?.sourceName ?? view.suppliers[0]?.name;
  const record = element as unknown as Record<string, unknown>;
  const facts: Fact[] = [];
  for (const field of suggestedFields(kindDef(element.kind))) {
    // Tags are listed after the text, and anything that isn't a plain value is the editor's business.
    if (field.type === "tags" || field.key === "tags") continue;
    const value = record[field.key];
    if (value === undefined || value === null || value === "") continue;
    if (field.type === "boolean" || typeof value === "boolean") facts.push({ label: field.label, value: value ? "Yes" : "No" });
    else if (field.type === "ref" && typeof value === "string") facts.push({ label: field.label, value: nameOf(value) ?? value });
    else if (typeof value === "string" || typeof value === "number") facts.push({ label: field.label, value: String(value) });
  }
  return {
    type: "entity",
    id,
    patched: view.patched && !view.deleted,
    deleted: view.deleted,
    spec: {
      title: element.name,
      subtitle: [view.kindLabel, source].filter(Boolean).join(" · "),
      ...(element.text ? { text: element.text } : {}),
      ...(element.fluff ? { fluff: element.fluff } : {}),
      ...(facts.length ? { facts } : {}),
      ...(element.tags?.length ? { tags: element.tags } : {}),
    },
  };
}

export function readingOf(catalog: Catalog, id: string): Reading {
  const kinds = catalog.kinds("vault");
  return readerFor(
    catalog.entity(id, "vault"),
    id,
    (kind) => kinds.find((d) => d.key === kind),
    (ref) => catalog.entity(ref, "vault")?.element?.name,
  );
}

/**
 * Text first, then fluff, as the spec orders a reading. `DetailBody` puts fluff first for the
 * builder, so the browser draws its own two halves around it rather than changing it.
 */
function ReadingBody({ reading }: { reading: Extract<Reading, { type: "entity" }> }): ReactNode {
  const { fluff, ...rest } = reading.spec;
  return (
    <>
      {reading.deleted ? <div className="dg-browser-banner">Deleted by a patch. This is the element as its source has it.</div> : null}
      <DetailBody spec={rest} />
      {fluff ? <Markdown source={fluff} className="dg-fluff" /> : null}
      {reading.spec.tags?.length ? (
        <div className="dg-browser-tags">
          {reading.spec.tags.map((tag) => (
            <span key={tag} className="dg-browser-tag">
              {tag}
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
}

function Missing(): ReactNode {
  return <p className="dg-browser-muted">This element is no longer available.</p>;
}

/** The reader's head: the name, the kind and source, and the Patched badge. */
function ReaderHead({ reading, onClose }: { reading: Reading; onClose?: () => void }): ReactNode {
  return (
    <header className="dg-browser-reader-head">
      <div className="dg-browser-reader-titles">
        <h3 className="dg-browser-reader-title">{reading.type === "entity" ? reading.spec.title : reading.id}</h3>
        {reading.type === "entity" && reading.spec.subtitle ? <p className="dg-browser-reader-subtitle">{reading.spec.subtitle}</p> : null}
      </div>
      {reading.type === "entity" && reading.patched ? <span className="dg-browser-badge">Patched</span> : null}
      {onClose ? (
        <button className="dg-browser-icon-button" onClick={onClose}>
          <Icon name="x" />
          <span className="dg-sr-only">Close</span>
        </button>
      ) : null}
    </header>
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
  const reading = readingOf(catalog, selected);
  return (
    <div className="dg-browser-reader" key={selected}>
      <ReaderHead reading={reading} />
      <div className="dg-browser-reader-body">{reading.type === "entity" ? <ReadingBody reading={reading} /> : <Missing />}</div>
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
      body: () => {
        const reading = readingOf(latest.current, id);
        return (
          <>
            <ReaderHead reading={reading} onClose={dismiss} />
            {reading.type === "entity" ? <ReadingBody reading={reading} /> : <Missing />}
          </>
        );
      },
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
