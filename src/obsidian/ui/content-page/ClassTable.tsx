/**
 * A class's or subclass's table, under its title and before its features. Reading, it is the
 * table as the book prints it (`classTable` in core): level, proficiency bonus, features, every
 * column of `tables` and the spell slots. Editing, it is `tables` alone, as a markdown table in
 * Obsidian's own editor, whose table editing adds rows, columns and cells; the rest of the
 * reading is worked out from the class, so there is nothing of it to edit.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { classTable, parseTableMarkdown, tableMarkdown, tablesFromMarkdown, tablesOf } from "../../../core/content/class-table";
import { sameValue } from "../../../core/patch/hash";
import type { ClassTables, Element } from "../../../core/types";
import { ProseEditor } from "./ProseEditor";

export interface ClassTableProps {
  element: Element;
  nameOf(id: string): string | undefined;
  sourcePath?: string;
  /** Edit mode: the element with its new `tables`. */
  setTables?(tables: ClassTables): void;
}

/** Scrolls the page to the section whose element has `id`. */
function scrollToSection(from: HTMLElement, id: string): boolean {
  const target = from.closest(".dg-content-page")?.querySelector<HTMLElement>(`[data-element-id="${CSS.escape(id)}"]`);
  target?.scrollIntoView({ behavior: "smooth", block: "start" });
  return !!target;
}

export function ClassTable({ element, nameOf, sourcePath, setTables }: ClassTableProps): ReactNode {
  if (setTables) {
    const tables = tablesOf(element);
    return tables ? <EditTable tables={tables} sourcePath={sourcePath} setTables={setTables} /> : null;
  }
  return <ReadTable element={element} nameOf={nameOf} />;
}

function ReadTable({ element, nameOf }: { element: Element; nameOf(id: string): string | undefined }): ReactNode {
  const model = classTable(element, nameOf);
  if (!model) return null;
  return (
    <div className="dg-class-table">
      <div className="dg-class-table-scroll">
        <table>
          <thead>
            <tr>
              {model.columns.map((c) => (
                <th key={c.key} className={`is-${c.kind}`}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {model.rows.map((row) => (
              <tr key={row.level}>
                {model.columns.map((c, i) =>
                  c.kind === "features" ? (
                    <td key={c.key} className="is-features">
                      {row.features.length
                        ? row.features.map((f, j) => (
                            <span key={j}>
                              {j > 0 ? ", " : null}
                              {f.id ? (
                                <a className="dg-class-table-feature" onClick={(e) => scrollToSection(e.currentTarget, f.id!)}>
                                  {f.name}
                                </a>
                              ) : (
                                f.name
                              )}
                            </span>
                          ))
                        : "—"}
                    </td>
                  ) : (
                    <td key={c.key} className={`is-${c.kind}`}>
                      {row.cells[i]}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * The markdown is the editor's own buffer: an edit that reads back as a table goes up as
 * `tables`, and one that doesn't yet (a cell half typed) stays as typed. A change from elsewhere
 * (the JSON lens, a column added from the foldout) rewrites the buffer, unless it already says
 * the same thing.
 */
function EditTable({ tables, sourcePath, setTables }: { tables: ClassTables; sourcePath?: string; setTables(tables: ClassTables): void }): ReactNode {
  const [buffer, setBuffer] = useState(() => tableMarkdown(tables));
  const current = useRef(tables);
  current.current = tables;

  useEffect(() => {
    setBuffer((text) => {
      const parsed = parseTableMarkdown(text);
      if (parsed && sameValue(tablesFromMarkdown(parsed, tables), tables)) return text;
      return tableMarkdown(tables);
    });
  }, [tables]);

  const onChange = (text: string) => {
    setBuffer(text);
    const parsed = parseTableMarkdown(text);
    if (!parsed) return;
    const next = tablesFromMarkdown(parsed, current.current);
    if (!sameValue(next, current.current)) setTables(next);
  };

  return (
    <div className="dg-class-table is-editing">
      <ProseEditor value={buffer} sourcePath={sourcePath} onChange={onChange} />
      <p className="dg-editor-muted">The proficiency bonus, features and spell slots are worked out from the class, and join this table when it is read.</p>
    </div>
  );
}
