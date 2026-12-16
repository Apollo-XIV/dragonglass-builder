/**
 * A section's Mechanics foldout (docs/specs/mechanics-foldout-spec.md): a closed bar of chips, and
 * an open body of recipe rows (Always), a ladder of level tokens (By <basis> level), the
 * diagnostics and, in edit mode, Add mechanic. Read and edit draw the same rows from the same
 * `compactRows`; edit mode adds the affordances: a tap opens a row's form, a hold or right-click
 * its menu, and on a desktop a drag handle and a ⋯ button on hover.
 */

import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { tablesOf, tableSummary } from "../../../../core/content/class-table";
import { compactRows, locKey, type LadderLevel, type Row, type Token } from "../../../../core/editor/recipes/compact";
import { duplicateParts, markReviewed, moveParts, removeParts } from "../../../../core/editor/recipes/edit";
import { plain, recipe as recipeFor } from "../../../../core/editor/recipes";
import { Icon } from "../../components";
import { useHold } from "../../narrow/hold";
import { useSheet } from "../../narrow/sheet";
import type { MechanicsHost } from "./host";
import { noticeWithUndo, pointOf, showMenu, type MenuEntry } from "./menu";
import { openForm, openPicker, rowParts, Sentence } from "./sheets";

export interface FoldoutProps {
  host: MechanicsHost;
  errors: number;
  warnings: number;
  /** The diagnostics list, drawn after the ladder. */
  diagnostics?: ReactNode;
  /** Opened from the start, as a test renders it. */
  defaultOpen?: boolean;
  /** After Add mechanic: a child section's Delete. */
  footer?: ReactNode;
}

type SheetController = ReturnType<typeof useSheet>;

/** Scrolls the page to its class table. */
function scrollToTable(from: Element): void {
  from.closest(".dg-content-page")?.querySelector<HTMLElement>(".dg-class-table")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Scrolls the page to the section whose element has `id`. */
function scrollToSection(from: Element, id: string): void {
  const page = from.closest(".dg-content-page");
  const target = page?.querySelector<HTMLElement>(`[data-element-id="${CSS.escape(id)}"]`);
  target?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function Foldout({ host, errors, warnings, diagnostics, defaultOpen = false, footer }: FoldoutProps): ReactNode {
  const [open, setOpen] = useState(defaultOpen);
  const sheet = useSheet();
  const compacted = compactRows(host.ctx.element, host.ctx);
  const { always, ladder, chips } = compacted;
  // The class table is no part, so no recipe row: it is drawn as a row of its own, first.
  // Reading, a table with no columns yet is nothing to show; editing, it is where columns go.
  const columns = tablesOf(host.ctx.element);
  const table = !!columns && (Object.keys(columns).length > 0 || !!host.edit);
  const both = (always.length > 0 || table) && ladder.length > 0;

  return (
    <div className="dg-mech">
      <button className="dg-editor-mechanics-bar" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="wrench" />
        <span className="dg-editor-mechanics-label">Mechanics</span>
        <span className="dg-editor-chips">
          {table ? (
            <span className="dg-editor-chip">
              <Icon name="table" />
              Table
            </span>
          ) : null}
          {chips.map((chip) => (
            <span key={`${chip.recipe}:${chip.icon}`} className="dg-editor-chip">
              <Icon name={chip.icon} />
              {chip.label}
            </span>
          ))}
          {!chips.length && !table && !errors && !warnings ? <span className="dg-mech-none">None</span> : null}
        </span>
        {errors > 0 && <span className="dg-editor-count is-error">{errors}</span>}
        {warnings > 0 && <span className="dg-editor-count is-warning">{warnings}</span>}
        <Icon name={open ? "chevron-up" : "chevron-down"} />
      </button>
      {open && (
        <div className="dg-editor-mechanics">
          {both ? <h6 className="dg-mech-group-head">Always</h6> : null}
          {table ? <TableRow host={host} /> : null}
          {always.length ? <RowList rows={always} host={host} sheet={sheet} /> : null}
          {ladder.length ? (
            <>
              <h6 className="dg-mech-group-head">{host.levelHeader}</h6>
              <Ladder levels={ladder} host={host} sheet={sheet} />
            </>
          ) : null}
          {!always.length && !ladder.length && !table && !host.edit ? <p className="dg-editor-muted">No mechanics.</p> : null}
          {diagnostics}
          {host.edit ? (
            <button type="button" className="dg-mech-add" onClick={() => openPicker(sheet, host)}>
              <Icon name="plus" />
              Add mechanic
            </button>
          ) : null}
          {footer}
        </div>
      )}
    </div>
  );
}

// -- what a row can do ----------------------------------------------------------------------

function openRow(sheet: SheetController, host: MechanicsHost, row: Row): void {
  const first = row.refs[0];
  if (!host.edit || !first) return;
  openForm(sheet, host, { recipe: recipeFor(row.recipe), row, ...(first.level !== undefined ? { level: first.level } : {}), ...(first.effect !== undefined ? { effect: first.effect } : {}) }, {
    done: () => sheet.close(),
    remove: () => {
      sheet.close();
      deleteRow(host, row);
    },
  });
}

function deleteRow(host: MechanicsHost, row: Row): void {
  const edit = host.edit;
  if (!edit) return;
  if (row.recipe === "feature") {
    edit.removeFeature?.((row.form as { id: string }).id);
    return;
  }
  const restore = edit.checkpoint();
  edit.commit(removeParts(edit.element, rowParts(row), edit.basis));
  noticeWithUndo(`Removed ${plain(row.summary.short)}`, restore);
}

function rowMenu(sheet: SheetController, host: MechanicsHost, row: Row): MenuEntry[] {
  const edit = host.edit;
  if (!edit) return [];
  if (row.recipe === "feature") {
    const id = (row.form as { id: string }).id;
    return edit.removeFeature ? [{ title: "Delete feature", icon: "trash-2", warning: true, run: () => edit.removeFeature!(id) }] : [];
  }
  const first = row.refs[0]!;
  const entries: MenuEntry[] = [
    { title: "Edit", icon: "pencil", run: () => openRow(sheet, host, row) },
    { title: "Duplicate", icon: "copy", run: () => edit.commit(duplicateParts(edit.element, row.refs, edit.basis)) },
  ];
  if (row.unreviewed) entries.push({ title: "Mark reviewed", icon: "check", run: () => edit.commit(markReviewed(edit.element, rowParts(row))) });
  entries.push({
    title: "View JSON",
    icon: "braces",
    run: () => {
      const custom = recipeFor("custom");
      const one: Row = { ...row, recipe: "custom", icon: custom.icon, refs: [first], form: { array: first.array, part: structuredClone(first.part) }, children: [], upgrades: [] };
      delete one.folded;
      openForm(sheet, host, { recipe: custom, row: one, ...(first.level !== undefined ? { level: first.level } : {}), ...(first.effect !== undefined ? { effect: first.effect } : {}) }, { done: () => sheet.close() });
    },
  });
  entries.push({ title: "Delete", icon: "trash-2", warning: true, run: () => deleteRow(host, row) });
  return entries;
}

/** An upgrade token edits through its original's form, and can be taken out on its own. */
function upgradeMenu(sheet: SheetController, host: MechanicsHost, token: Token): MenuEntry[] {
  const edit = host.edit;
  const up = token.row.upgrades.find((u) => locKey(u.ref) === token.key);
  if (!edit || !up) return [];
  return [
    { title: "Edit", icon: "pencil", run: () => openRow(sheet, host, token.row) },
    {
      title: `Remove the level ${up.level} improvement`,
      icon: "trash-2",
      warning: true,
      run: () => {
        const restore = edit.checkpoint();
        edit.commit(removeParts(edit.element, [up.ref], edit.basis));
        noticeWithUndo(`Removed ${token.label}`, restore);
      },
    },
  ];
}

/** What a tap does: a feature scrolls to its section, a grant is read in read mode, and in edit mode anything else opens its form. */
function tap(sheet: SheetController, host: MechanicsHost, row: Row, el: Element | null): void {
  if (row.recipe === "feature") {
    if (el) scrollToSection(el, (row.form as { id: string }).id);
    return;
  }
  if (row.recipe === "grant" && !host.edit) {
    host.openReading((row.form as { id: string }).id);
    return;
  }
  openRow(sheet, host, row);
}

// -- the class table's row ------------------------------------------------------------------

/** The class table, as one row: a tap goes to the table under the title, and in edit mode its menu takes it away. */
function TableRow({ host }: { host: MechanicsHost }): ReactNode {
  const edit = host.edit;
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const entries = (): MenuEntry[] =>
    edit?.removeTable
      ? [
          { title: "Go to the table", icon: "table", run: () => el && scrollToTable(el) },
          {
            title: "Delete table",
            icon: "trash-2",
            warning: true,
            run: () => {
              const restore = edit.checkpoint();
              edit.removeTable!();
              noticeWithUndo("Removed the class table", restore);
            },
          },
        ]
      : [];
  const hold = useHold({ onTap: () => el && scrollToTable(el), ...(edit ? { onHold: () => el && showMenu(entries(), pointOf(el)) } : {}), className: "dg-mech-row" });
  return (
    <div className="dg-mech-row-wrap">
      <div
        ref={setEl}
        {...hold.handlers}
        className={`${hold.handlers.className} is-interactive`}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && el) {
            e.preventDefault();
            scrollToTable(el);
          }
        }}
        onContextMenu={(e) => {
          if (!edit) return;
          e.preventDefault();
          showMenu(entries(), { x: e.clientX, y: e.clientY });
        }}
      >
        <span className="dg-mech-row-icon">
          <Icon name="table" />
        </span>
        <span className="dg-mech-row-text">
          <Sentence text={tableSummary(host.ctx.element)} />
        </span>
        {edit?.removeTable ? (
          <span className="dg-mech-row-tools">
            <button type="button" className="dg-mech-icon-button" onClick={(e) => showMenu(entries(), pointOf(e.currentTarget))}>
              <Icon name="more-horizontal" />
              <span className="dg-sr-only">More</span>
            </button>
          </span>
        ) : null}
      </div>
    </div>
  );
}

// -- rows -----------------------------------------------------------------------------------

/** The rows a drag can swap with: the same recipe, in the same array, level and effect. */
function groupKey(row: Row): string {
  const f = row.refs[0]!;
  return `${row.recipe}:${f.array}:${f.level ?? "-"}:${f.effect ?? "-"}`;
}

function RowList({ rows, host, sheet }: { rows: Row[]; host: MechanicsHost; sheet: SheetController }): ReactNode {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const groups = new Map<string, Row[]>();
  for (const r of rows) groups.set(groupKey(r), [...(groups.get(groupKey(r)) ?? []), r]);
  const onDragEnd = (event: DragEndEvent) => {
    const edit = host.edit;
    const moving = rows.find((r) => r.key === event.active.id);
    const over = rows.find((r) => r.key === event.over?.id);
    if (!edit || !moving || !over || moving === over || groupKey(moving) !== groupKey(over)) return;
    const group = groups.get(groupKey(moving))!;
    const from = group.indexOf(moving);
    const to = group.indexOf(over);
    // Down: after the row it was dropped on; up: before it.
    const before = to > from ? group[to + 1] : over;
    edit.commit(moveParts(edit.element, moving.refs, before?.refs));
  };
  const list = (
    <div className="dg-mech-rows">
      {rows.map((row) => (
        <RowView key={row.key} row={row} host={host} sheet={sheet} sortable={!!host.edit && (groups.get(groupKey(row))?.length ?? 0) > 1} />
      ))}
    </div>
  );
  return host.edit ? (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      {list}
    </DndContext>
  ) : (
    list
  );
}

function RowView({ row, host, sheet, sortable }: { row: Row; host: MechanicsHost; sheet: SheetController; sortable: boolean }): ReactNode {
  const editing = !!host.edit;
  const drag = useDraggable({ id: row.key, disabled: !sortable });
  const drop = useDroppable({ id: row.key, disabled: !sortable });
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const interactive = editing || row.recipe === "feature" || row.recipe === "grant";
  const menu = () => (el ? showMenu(rowMenu(sheet, host, row), pointOf(el)) : undefined);
  const hold = useHold({ onTap: () => tap(sheet, host, row, el), ...(editing ? { onHold: menu } : {}), disabled: !interactive, className: "dg-mech-row" });
  const badge = row.recipe === "feature" ? host.badgeFor((row.form as { id: string }).id) : undefined;
  const onContextMenu = (e: ReactMouseEvent) => {
    if (!editing) return;
    e.preventDefault();
    showMenu(rowMenu(sheet, host, row), { x: e.clientX, y: e.clientY });
  };
  return (
    <div className="dg-mech-row-wrap">
      <div
        ref={(node) => {
          setEl(node);
          drop.setNodeRef(node);
        }}
        {...(interactive ? hold.handlers : { className: "dg-mech-row" })}
        className={`${interactive ? hold.handlers.className : "dg-mech-row"}${interactive ? " is-interactive" : ""}${drop.isOver && !drag.isDragging ? " is-drop-target" : ""}${drag.isDragging ? " is-dragging" : ""}`}
        {...(interactive ? { role: "button", tabIndex: 0 } : {})}
        onKeyDown={(e) => {
          if (interactive && (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
            e.preventDefault();
            tap(sheet, host, row, el);
          }
        }}
        onContextMenu={onContextMenu}
      >
        <span className="dg-mech-row-icon">
          <Icon name={row.icon} />
        </span>
        <span className="dg-mech-row-text">
          <Sentence text={row.summary.sentence} />
          {row.summary.meta ? <span className="dg-mech-meta"> · {row.summary.meta}</span> : null}
          {row.when ? <span className="dg-mech-when"> {row.when}</span> : null}
          {badge ? <span className="dg-mech-tag">{badge}</span> : null}
        </span>
        {row.unreviewed ? <span className="dg-unverified dg-mech-unverified" title={row.unreviewed} /> : null}
        {editing ? (
          <span className="dg-mech-row-tools">
            {sortable ? (
              <button type="button" className="dg-mech-icon-button dg-mech-handle" ref={drag.setActivatorNodeRef} {...drag.listeners} {...drag.attributes}>
                <Icon name="grip-vertical" />
                <span className="dg-sr-only">Move</span>
              </button>
            ) : null}
            <button type="button" className="dg-mech-icon-button" onClick={(e) => showMenu(rowMenu(sheet, host, row), pointOf(e.currentTarget))}>
              <Icon name="more-horizontal" />
              <span className="dg-sr-only">More</span>
            </button>
          </span>
        ) : null}
      </div>
      {row.children.length ? (
        <div className="dg-mech-sub">
          <RowList rows={row.children} host={host} sheet={sheet} />
        </div>
      ) : null}
    </div>
  );
}

// -- the ladder -----------------------------------------------------------------------------

function Ladder({ levels, host, sheet }: { levels: LadderLevel[]; host: MechanicsHost; sheet: SheetController }): ReactNode {
  return (
    <div className="dg-mech-ladder">
      {levels.map((level) => (
        <div key={level.level} className="dg-mech-level">
          <span className="dg-mech-level-badge">{level.level}</span>
          <div className="dg-mech-tokens">
            {level.tokens.map((t) => (
              <TokenView key={t.key} token={t} host={host} sheet={sheet} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function TokenView({ token, host, sheet }: { token: Token; host: MechanicsHost; sheet: SheetController }): ReactNode {
  const editing = !!host.edit;
  const [el, setEl] = useState<HTMLButtonElement | null>(null);
  const interactive = token.kind === "feature" || token.kind === "grant" || editing;
  const entries = () => (token.kind === "upgrade" ? upgradeMenu(sheet, host, token) : rowMenu(sheet, host, token.row));
  const menu = () => (el ? showMenu(entries(), pointOf(el)) : undefined);
  const hold = useHold({ onTap: () => tap(sheet, host, token.row, el), ...(editing ? { onHold: menu } : {}), disabled: !interactive, className: `dg-mech-token is-${token.kind}` });
  const badge = token.id ? host.badgeFor(token.id) : undefined;
  if (!interactive)
    return (
      <span className={`dg-mech-token is-${token.kind}`}>
        <Icon name={token.icon} />
        <span className="dg-mech-token-label">{token.label}</span>
      </span>
    );
  return (
    <button
      type="button"
      ref={setEl}
      {...hold.handlers}
      onContextMenu={(e) => {
        if (!editing) return;
        e.preventDefault();
        showMenu(entries(), { x: e.clientX, y: e.clientY });
      }}
    >
      <Icon name={token.icon} />
      <span className="dg-mech-token-label">{token.label}</span>
      {badge ? <span className="dg-mech-tag">{badge}</span> : null}
      {token.warning ? <span className="dg-mech-token-warning" title={token.warning}><Icon name="alert-triangle" /></span> : null}
      {token.row.unreviewed && token.kind !== "upgrade" ? <span className="dg-unverified dg-mech-unverified" title={token.row.unreviewed} /> : null}
    </button>
  );
}
