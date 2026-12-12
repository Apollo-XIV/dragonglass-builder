/**
 * A picker for long lists that are added to rather than chosen from: items and spells.
 * Rows are sized to their content, a tap adds one and puts a quantity stepper on the row,
 * and every add is reported at once, so there is no count and no Done. What is specific to
 * a list (its rows, what they read as, its facets) comes in as props. A spell is held once,
 * so spells use the toggle mode: the row's button takes it and lets it go, like equipping.
 *
 * The component owns only the browsing: search, facet filters and how much of the list
 * is drawn. What has been added is the caller's, so the same picker can write to a store
 * on the sheet and to a build in the builder, and takes neither as a dependency.
 */

import { useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "../components";
import { useHold } from "../narrow/hold";
import { useInDock } from "../narrow/sheet";
import { cycleFilter, type SourceFilter } from "./source-filter";
import { useAllowList } from "./picker";
import {
  clearFacet,
  dividesRows,
  facetKey,
  facetChipLabel,
  facetState,
  facetValues,
  matchesFacets,
  matchesSearch,
  type Facet,
} from "./facets";

/** How many rows are drawn to begin with, and how many more each time the end is near. */
export const WINDOW = 80;

export interface FacetPickerProps<Row> {
  rows: Row[];
  idOf: (row: Row) => string;
  nameOf: (row: Row) => string;
  /** Besides the name, what search reads: tags, mostly. */
  searchOf?: (row: Row) => string[];
  facets: Facet<Row>[];
  /** The line a row shows after its name: type icon, weight, cost. */
  renderMeta?: (row: Row) => ReactNode;
  /** Quantity added this session, by row id. */
  added: Record<string, number>;
  /** A tap on a row. In `single` mode it is the one answer and the picker does not stay open. */
  onAdd: (row: Row) => void;
  /** The stepper on an added row, and a chip in the strip. */
  onStep: (row: Row, delta: 1 | -1) => void;
  /** Hold: read the row. In `onAddMany` mode a tap reads it too. */
  onRead?: (row: Row) => void;
  /** A category icon at the start of the row. */
  iconOf?: (row: Row) => string | undefined;
  /**
   * Staged mode: every row carries its own quantity stepper and an Add button, so a tap
   * on the row adds nothing. `owned` is what the sheet already holds by row id.
   */
  onAddMany?: (row: Row, quantity: number) => void;
  owned?: Record<string, number>;
  /**
   * Staged mode: a line under the row for the quantity staged, as `toggle.note` is, and
   * `disabled` greys the row and bars its Add: a price the paying account can't cover.
   */
  stagedNote?: (row: Row, quantity: number) => { text: string; disabled?: boolean; tone?: "warn" | "muted" } | undefined;
  /** Take one row and be done: no quantities, no strip. */
  single?: boolean;
  initialFilter?: SourceFilter;
  /** The book a row is from, shown only where two rows share a name: two editions' Longswords. */
  sourceOf?: (row: Row) => string | undefined;
  /** Drawn at the end of the search row: a list's own extra action. */
  trailing?: ReactNode;
  /** Drawn above the search and kept in view: what the list is being chosen against. */
  header?: ReactNode;
  /**
   * Toggle mode: each row is held or not, and its button flips it. A tap on the row reads
   * it, as in staged mode. `note` is a line under the row's meta: why it cannot be taken
   * (`disabled` when that is a hard limit), or what it already is ("Known as Wizard").
   */
  toggle?: {
    isOn: (row: Row) => boolean;
    onToggle: (row: Row) => void;
    note?: (row: Row) => { text: string; disabled?: boolean; tone?: "warn" | "muted" } | undefined;
    /** What the button says: "Learn" and "Learned", "Prepare" and "Prepared". */
    labels: { off: string; on: string };
    /** Its icons, when not the plus and the check. */
    icons?: { off: string; on: string };
  };
  /**
   * How the sourcebook allow-list (spec §5) stands in this list. A `wall`, the default, as in
   * the builder's choices: what it keeps out isn't offered. A `default`, for the item lists a
   * DM's gift has to get past: it starts on, as a chip, and can be lifted.
   */
  allowList?: "wall" | "default";
  close: () => void;
}

/**
 * The rows a picker offers under the allow-list: those it allows and those already held,
 * or every row once it is lifted.
 */
export function offeredRows<Row>(
  rows: Row[],
  { allows, lifted, held, idOf }: { allows: (id: string) => boolean; lifted: boolean; held: (row: Row) => boolean; idOf: (row: Row) => string },
): Row[] {
  return lifted ? rows : rows.filter((row) => allows(idOf(row)) || held(row));
}

export function FacetPicker<Row>(props: FacetPickerProps<Row>): ReactNode {
  const { facets, added, single } = props;
  // The sourcebook allow-list (spec §5): a row it keeps out isn't offered, unless the
  // character already has it, which stays so it can be read and let go. As a default it is a
  // chip that starts on, and lifting it offers everything.
  const allows = useAllowList();
  const liftable = props.allowList === "default";
  const walls = useMemo(() => props.rows.some((row) => !allows(props.idOf(row))), [props.rows, allows]); // eslint-disable-line react-hooks/exhaustive-deps
  const [lifted, setLifted] = useState(false);
  const rows = useMemo(
    () =>
      offeredRows(props.rows, {
        allows,
        lifted: liftable && lifted,
        held: (row) => {
          const id = props.idOf(row);
          return (added[id] ?? 0) > 0 || (props.owned?.[id] ?? 0) > 0 || props.toggle?.isOn(row) === true;
        },
        idOf: props.idOf,
      }),
    [props.rows, allows, liftable, lifted], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const inDock = useInDock();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SourceFilter>(() => usableStart(props.initialFilter ?? {}, facets, rows));
  const [open, setOpen] = useState<string | undefined>();
  const [limit, setLimit] = useState(WINDOW);
  const [pending, setPending] = useState<Record<string, number>>({});
  // On a phone the search is a button over the end of the facet row until it is wanted,
  // so the field doesn't cost the list a row of its own.
  const [searching, setSearching] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchOpen = searching || query !== "";

  const shown = useMemo(
    () =>
      rows.filter(
        (row) =>
          matchesFacets(filter, facets, row) &&
          matchesSearch(query, props.nameOf(row), ...(props.searchOf?.(row) ?? [])),
      ),
    [rows, facets, filter, query], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // A facet that cannot divide the list would be a chip that filters nothing, unless a
  // remembered filter is using it and needs a way to be cleared.
  const usable = useMemo(
    () => facets.filter((f) => dividesRows(f, rows) || facetState(filter, f).active > 0),
    [facets, rows, filter],
  );
  const facet = usable.find((f) => f.key === open);
  const byId = useMemo(() => new Map(rows.map((r) => [props.idOf(r), r])), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const addedRows = Object.entries(added).filter(([, n]) => n > 0);
  const twins = useMemo(() => {
    const seen = new Map<string, number>();
    for (const row of shown) seen.set(props.nameOf(row), (seen.get(props.nameOf(row)) ?? 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([name]) => name));
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps

  const refilter = (next: SourceFilter): void => {
    setFilter(next);
    setLimit(WINDOW);
  };
  const onScroll = (e: { currentTarget: HTMLElement }): void => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) setLimit((n) => Math.min(n + WINDOW, shown.length));
  };

  const facetRow = (
    <div className="dg-fp-facets" role="toolbar" aria-label="Filters">
      {liftable && walls ? (
        <button
          className={lifted ? "dg-n-chip dg-fp-facet dg-fp-allow" : "dg-n-chip dg-fp-facet dg-fp-allow is-active"}
          aria-pressed={!lifted}
          onClick={() => {
            setLifted(!lifted);
            setLimit(WINDOW);
          }}
        >
          Allowed books
          <span className="dg-sr-only">{lifted ? " (off: every book is shown)" : " (on: tap to show every book)"}</span>
        </button>
      ) : null}
      {usable.map((f) => {
        const { active, onlyExcludes } = facetState(filter, f);
        const chip = facetChipLabel(filter, f);
        const className = ["dg-n-chip", "dg-fp-facet", active ? "is-active" : "", onlyExcludes ? "is-exclude" : ""]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            key={f.key}
            className={className}
            aria-expanded={open === f.key}
            onClick={() => setOpen(open === f.key ? undefined : f.key)}
          >
            {chip.text}
            {chip.count ? <span className="dg-fp-facet-count">{chip.count}</span> : null}
            <Icon name="chevron-down" />
          </button>
        );
      })}
    </div>
  );
  const searchField = (
    <input
      ref={searchRef}
      type="search"
      placeholder="Search"
      tabIndex={inDock || searchOpen ? 0 : -1}
      value={query}
      onChange={(e) => {
        setQuery(e.currentTarget.value);
        setLimit(WINDOW);
      }}
      onBlur={() => {
        if (query === "") setSearching(false);
      }}
    />
  );

  return (
    <div className={props.toggle ? "dg-fp is-toggle" : "dg-fp"}>
      {props.header ? <div className="dg-fp-header">{props.header}</div> : null}
      <div className="dg-picker-search">
        {inDock ? (
          <div className="dg-fp-searchrow">
            {searchField}
            {props.trailing}
          </div>
        ) : (
          <div className="dg-fp-searchrow">
            <div className={searchOpen ? "dg-fp-filterbar is-searching" : "dg-fp-filterbar"}>
              {facetRow}
              <div className="dg-fp-search">
                <button
                  className="dg-fp-search-toggle"
                  tabIndex={searchOpen ? -1 : 0}
                  onClick={() => {
                    setSearching(true);
                    // Focused inside the tap, or a phone won't raise its keyboard.
                    searchRef.current?.focus();
                  }}
                >
                  <Icon name="search" />
                  <span className="dg-sr-only">Search</span>
                </button>
                {searchField}
                <button
                  className="dg-fp-search-close"
                  tabIndex={searchOpen ? 0 : -1}
                  onClick={() => {
                    setQuery("");
                    setLimit(WINDOW);
                    setSearching(false);
                  }}
                >
                  <Icon name="x" />
                  <span className="dg-sr-only">Close search</span>
                </button>
              </div>
            </div>
            {props.trailing}
          </div>
        )}
        {inDock ? facetRow : null}
        {facet ? (
          <div className="dg-filter-panel dg-fp-values" role="group" aria-label={facet.label}>
            <div className="dg-filter-chips">
              {facetValues(facet, rows).map(({ value, label, count }) => {
                const mode = filter[facetKey(facet, value)];
                return (
                  <button
                    key={value}
                    className={mode ? `dg-n-chip is-${mode}` : "dg-n-chip"}
                    aria-pressed={mode === "include" ? true : mode === "exclude" ? "mixed" : false}
                    onClick={() => refilter(cycleFilter(filter, facetKey(facet, value)))}
                  >
                    {label}
                    <span className="dg-fp-value-count">{count}</span>
                    {mode ? <span className="dg-sr-only"> ({mode === "include" ? "included" : "excluded"})</span> : null}
                  </button>
                );
              })}
            </div>
            <p className="dg-muted">
              Tap to include, again to exclude, again to clear.{" "}
              {facetState(filter, facet).active > 0 ? (
                <button className="dg-filter-clear" onClick={() => refilter(clearFacet(filter, facet))}>
                  Clear {facet.label.toLowerCase()}
                </button>
              ) : null}
            </p>
          </div>
        ) : null}
      </div>

      <div className="dg-picker dg-fp-list" onScroll={onScroll}>
        {shown.slice(0, limit).map((row) => (
          <FacetRow
            key={props.idOf(row)}
            name={props.nameOf(row)}
            source={twins.has(props.nameOf(row)) ? props.sourceOf?.(row) : undefined}
            icon={props.iconOf?.(row)}
            meta={props.renderMeta?.(row)}
            count={added[props.idOf(row)] ?? 0}
            single={single}
            onAdd={() => props.onAdd(row)}
            onStep={(d) => props.onStep(row, d)}
            onRead={props.onRead ? () => props.onRead!(row) : undefined}
            toggle={
              props.toggle
                ? {
                    on: props.toggle.isOn(row),
                    flip: () => props.toggle!.onToggle(row),
                    note: props.toggle.note?.(row),
                    labels: props.toggle.labels,
                    icons: props.toggle.icons,
                  }
                : undefined
            }
            staged={
              props.onAddMany
                ? {
                    quantity: pending[props.idOf(row)] ?? 1,
                    owned: props.owned?.[props.idOf(row)] ?? 0,
                    note: props.stagedNote?.(row, pending[props.idOf(row)] ?? 1),
                    step: (d) =>
                      setPending((p) => ({ ...p, [props.idOf(row)]: Math.max(1, (p[props.idOf(row)] ?? 1) + d) })),
                    set: (n) => setPending((p) => ({ ...p, [props.idOf(row)]: n })),
                    add: () => {
                      props.onAddMany!(row, pending[props.idOf(row)] ?? 1);
                      setPending(({ [props.idOf(row)]: _used, ...rest }) => rest);
                    },
                  }
                : undefined
            }
          />
        ))}
        {shown.length === 0 ? <p className="dg-muted">Nothing matches.</p> : null}
        {limit < shown.length ? (
          <button className="dg-text-button" onClick={() => setLimit(limit + WINDOW)}>
            Show more ({shown.length - limit})
          </button>
        ) : null}
      </div>

      {!single && !props.onAddMany && !props.toggle && addedRows.length > 0 ? (
        <div className="dg-fp-strip" aria-label="Added">
          {addedRows.map(([id, n]) => {
            const row = byId.get(id);
            return row ? (
              <button key={id} className="dg-n-chip dg-fp-added" onClick={() => props.onStep(row, -1)}>
                {props.nameOf(row)} ×{n}
                <span className="dg-sr-only"> (tap for one fewer)</span>
              </button>
            ) : null;
          })}
        </div>
      ) : null}
      {/* A panel has a close of its own, in its head. A bottom sheet has only this. */}
      {inDock ? null : (
        <div className="dg-sheet-actions">
          <button className="dg-sheet-button" onClick={props.close}>
            {single ? "Cancel" : "Close"}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * A starting filter keeps only what some row can match, so one for a ruleset no row is from
 * does not open the picker on nothing behind a chip that is not there to clear.
 */
function usableStart<Row>(filter: SourceFilter, facets: Facet<Row>[], rows: Row[]): SourceFilter {
  const present = new Set(facets.flatMap((f) => rows.flatMap((r) => f.values(r).map((v) => facetKey(f, v)))));
  return Object.fromEntries(Object.entries(filter).filter(([key]) => present.has(key)));
}

function FacetRow({
  name,
  source,
  icon,
  meta,
  count,
  single,
  staged,
  toggle,
  onAdd,
  onStep,
  onRead,
}: {
  name: string;
  source?: string;
  icon?: string;
  toggle?: {
    on: boolean;
    flip: () => void;
    note?: { text: string; disabled?: boolean; tone?: "warn" | "muted" };
    labels: { off: string; on: string };
    icons?: { off: string; on: string };
  };
  staged?: {
    quantity: number;
    owned: number;
    note?: { text: string; disabled?: boolean; tone?: "warn" | "muted" };
    step: (delta: 1 | -1) => void;
    set: (quantity: number) => void;
    add: () => void;
  };
  meta?: ReactNode;
  count: number;
  single?: boolean;
  onAdd: () => void;
  onStep: (delta: 1 | -1) => void;
  onRead?: () => void;
}): ReactNode {
  const reads = !!staged || !!toggle;
  const lit = toggle ? toggle.on : !staged && count > 0;
  const className = lit ? "dg-option dg-fp-row is-selected" : "dg-option dg-fp-row";
  const { handlers } = useHold({ onTap: reads ? (onRead ?? (() => {})) : onAdd, onHold: onRead, className });
  // In a desktop panel a tap that adds can't also read, so reading is a right-click, the
  // desktop's hold, or the chevron at the row's end. A phone holds.
  const docked = useInDock();
  const drill = docked && !reads ? onRead : undefined;
  const blocked = (!!toggle && !toggle.on && !!toggle.note?.disabled) || !!staged?.note?.disabled;
  const note = toggle?.note ?? staged?.note;
  const line = [
    "dg-fp-line",
    staged ? "is-staged" : "",
    staged && staged.owned > 0 ? "is-owned" : "",
    toggle ? "is-toggle" : "",
    toggle?.on ? "is-on" : "",
    blocked ? "is-blocked" : "",
  ]
    .filter(Boolean)
    .join(" ");
  // While the field is being typed in it may be empty or zero; the row only takes a whole number from 1.
  const [draft, setDraft] = useState<string | undefined>();
  return (
    <div className={line}>
      <button
        {...handlers}
        style={handlers.style}
        onContextMenu={
          docked && onRead
            ? (event) => {
                event.preventDefault();
                onRead();
              }
            : handlers.onContextMenu
        }
      >
        {icon ? <Icon name={icon} className="dg-fp-icon" /> : null}
        <span className="dg-option-main">
          <span className="dg-option-name">
            {name}
            {source ? <span className="dg-fp-source">{source}</span> : null}
            {staged && staged.owned > 0 ? <span className="dg-fp-owned"> ×{staged.owned}</span> : null}
          </span>
          {meta ? <span className="dg-fp-meta">{meta}</span> : null}
          {note ? <span className={note.tone === "warn" ? "dg-fp-note is-warn" : "dg-fp-note"}>{note.text}</span> : null}
        </span>
      </button>
      {toggle ? (
        <button
          className={toggle.on ? "dg-fp-toggle is-on" : "dg-fp-toggle"}
          aria-pressed={toggle.on}
          disabled={blocked || (toggle.on && !!toggle.note?.disabled)}
          onClick={toggle.flip}
        >
          <Icon name={toggle.on ? toggle.icons?.on ?? "dg-learned" : toggle.icons?.off ?? "dg-learn"} />
          <span className="dg-fp-toggle-label">{toggle.on ? toggle.labels.on : toggle.labels.off}</span>
          <span className="dg-sr-only"> {name}</span>
        </button>
      ) : null}
      {staged ? (
        <div className="dg-fp-controls">
          {/* Where the card is wide the stepper shows; where it is not, a field takes its place. */}
          <span className="dg-fp-stepper">
            <button className="dg-fp-step" onClick={() => staged.step(-1)} disabled={staged.quantity <= 1}>
              −<span className="dg-sr-only"> one {name}</span>
            </button>
            <span className="dg-fp-qty">{staged.quantity}</span>
            <button className="dg-fp-step" onClick={() => staged.step(1)}>
              +<span className="dg-sr-only"> one {name}</span>
            </button>
          </span>
          <input
            className="dg-fp-qty-field"
            type="number"
            inputMode="numeric"
            min={1}
            aria-label={`Quantity of ${name}`}
            value={draft ?? String(staged.quantity)}
            onChange={(e) => {
              const text = e.currentTarget.value;
              setDraft(text);
              const n = Math.floor(Number(text));
              if (n >= 1) staged.set(n);
            }}
            onBlur={() => setDraft(undefined)}
          />
          <button
            className="dg-fp-add"
            disabled={!!staged.note?.disabled}
            onClick={() => {
              setDraft(undefined);
              staged.add();
            }}
          >
            <Icon name="plus" />
            <span className="dg-fp-add-label">Add</span>
            <span className="dg-sr-only"> {name}</span>
          </button>
        </div>
      ) : null}
      {!single && !staged && !toggle && count > 0 ? (
        <span className="dg-fp-stepper">
          <button className="dg-fp-step" onClick={() => onStep(-1)}>
            −<span className="dg-sr-only"> one {name}</span>
          </button>
          <span className="dg-fp-qty">{count}</span>
          <button className="dg-fp-step" onClick={() => onStep(1)}>
            +<span className="dg-sr-only"> one {name}</span>
          </button>
        </span>
      ) : null}
      {drill ? (
        <button className="dg-fp-more" onClick={drill}>
          <Icon name="chevron-right" />
          <span className="dg-sr-only">About {name}</span>
        </button>
      ) : null}
    </div>
  );
}
