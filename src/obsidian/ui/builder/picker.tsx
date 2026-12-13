/**
 * Choice sheets (spec 7.7). Every selection in the narrow builder happens in one
 * of these: species, background, a fighting style, a subclass, a class to
 * multiclass into.
 *
 * Tapping an option selects it; holding one shows its text, so a player can read
 * the four options before committing to one (spec 3.3.4).
 */

import {
  createContext,
  useCallback,
  useEffect,
  useContext,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";
import type { Fact } from "../../../core/content/facts";
import type { ElementPreview } from "../../../core/content/preview";
import { Icon } from "../components";
import { StoreContext } from "../context";
import { ChipRow } from "./chips";
import {
  activeCount,
  cycleFilter,
  facetsOf,
  matchesFilter,
  usableFilter,
  type SourceFilter,
  type SourceRef,
} from "./source-filter";
import { ProvenanceMark } from "../provenance";
import { DetailBody, useDetail, type DetailSpec } from "./detail";
import { useBuilderFeatures } from "./features";
import { useHold } from "../narrow/hold";
import { useSheet } from "../narrow/sheet";

export interface PickerOption {
  id: string;
  name: string;
  text?: string;
  fluff?: string;
  facts?: Fact[];
  /** What a class or subclass brings, level by level. */
  preview?: ElementPreview;
  /** Source abbreviation: SRD, PHB. */
  tag?: string;
  /** The book it comes from, for the ruleset and sourcebook filter. */
  source?: SourceRef;
  /** Unmet prerequisites. Shown as an amber note; only enforced if asked. */
  warnings?: string[];
  /** Why its parts are unverified (`unverifiedNotes`), for the marker beside the name. */
  unverified?: readonly string[];
  /** A small tag beside the name: "queued", for a class that has planned levels waiting. */
  badge?: string;
  allowed?: boolean;
  /**
   * Where the character already has all this would give (a species, a background).
   * The option is shown but cannot be taken, unless it is already selected, so a
   * duplicate can still be put right.
   */
  heldBy?: string;
  /** Which of the spec's `buckets` this option counts against. */
  bucket?: string;
  /** What the filter chips narrow by: a spell's level, an item's first tag. */
  group?: string;
}

/** How an option reads: in the sidebar as it is hovered, in a sheet as it is held, and as a choice's answer. */
export function specOf(option: PickerOption): DetailSpec {
  return {
    title: option.name,
    tag: option.tag,
    text: option.text,
    fluff: option.fluff,
    facts: option.facts,
    preview: option.preview,
    subtitle: option.warnings?.join("; "),
    unverified: option.unverified,
  };
}

/**
 * How a filled choice reads: what was picked. Several picks read as one text, a
 * heading each, since a sheet or the sidebar shows one thing at a time.
 */
export function chosenSpec(label: string, chosen: readonly PickerOption[]): DetailSpec | undefined {
  if (chosen.length <= 1) return chosen[0] && specOf(chosen[0]);
  return {
    title: label,
    text: chosen.map((o) => `### ${o.name}\n\n${o.text ?? "*No rules text.*"}`).join("\n\n"),
  };
}

export interface PickerSpec {
  title: string;
  subtitle?: string;
  options: PickerOption[];
  selected: string[];
  /** How many may be chosen. 1 commits on tap; more needs Done. */
  count: number;
  /**
   * May one option be taken more than once? Then `selected` carries duplicates
   * and a tap cycles that option's own count rather than toggling it.
   */
  repeatable?: boolean;
  /** The most times one option may be taken. Defaults to `count`. */
  maxPer?: number;
  /** A search box, and chips for each group the options fall in. */
  search?: boolean;
  /** Hide options whose prerequisites aren't met, and refuse picks past a bucket's room. */
  enforce?: boolean;
  /**
   * Separate allowances within one pick, like cantrips and leveled spells. `used` is
   * what is already held; the picker adds what is selected to it. With `enforce` off
   * a full bucket still takes the pick and says so.
   */
  buckets?: Record<string, { label: string; used: number; cap?: number }>;
  onCommit: (ids: string[]) => void;
  /**
   * `onCommit` replaces the whole answer, so it may be called on every pick (where the
   * layout's `liveCommit` is on). Not for pickers that add to what is already held.
   */
  live?: boolean;
  /**
   * The ruleset or books the picker starts narrowed to, normally the parent's ruleset
   * (`inheritedFilter`). It is only a starting point: the player can change or clear it.
   */
  defaultFilter?: SourceFilter;
  /** Extra button, for "clear" or a destructive action. */
  extra?: { label: string; onClick: () => void; destructive?: boolean };
}

type Slot = (spec: PickerSpec) => void;

/** The slot a row has armed for the picker its `onOpen` is about to ask for. */
const ArmedSlot = createContext<MutableRefObject<Slot | null> | null>(null);

export function PickerSlotProvider({
  children,
}: {
  children: ReactNode;
}): ReactNode {
  const armed = useRef<Slot | null>(null);
  return <ArmedSlot.Provider value={armed}>{children}</ArmedSlot.Provider>;
}

/** What a picker offers: every `usePicker` goes through here, which is where the allow-list wall stands. */
export function prepare(spec: PickerSpec, allows: (id: string) => boolean = () => true): PickerSpec {
  // The sourcebook allow-list is a wall (spec §5): an option it keeps out isn't offered,
  // unless it is already chosen, which stays so the answer can still be read and taken back.
  const options = spec.options.filter(
    (o) => (!spec.enforce || o.allowed !== false) && (spec.selected.includes(o.id) || allows(o.id)),
  );
  return options.length === spec.options.length ? spec : { ...spec, options };
}

/** The allow-list wall for the character in view (`store.allows`), or no wall outside one. */
export function useAllowList(): (id: string) => boolean {
  const store = useContext(StoreContext);
  // Stable while the filter and the index are, so a memoised list isn't refiltered every render.
  const key = store ? JSON.stringify(store.sourcebookFilter) : "";
  const index = store?.index;
  return useCallback((id: string) => (store ? store.allows(id) : true), [store, key, index]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function usePicker(): (spec: PickerSpec) => void {
  const sheet = useSheet();
  const armed = useContext(ArmedSlot);
  const allows = useAllowList();
  return (raw) => {
    const spec = prepare(raw, allows);
    // A row that wants its options under it has armed its slot just before asking.
    if (armed?.current) {
      armed.current(spec);
      return;
    }
    sheet.open({
      title: spec.title,
      subtitle: spec.subtitle,
      tall: spec.search || spec.options.length > 6,
      body: () => <PickerBody spec={spec} close={sheet.close} />,
    });
  };
}

export interface PickerSlot {
  node: ReactNode;
  /**
   * Open `ask`'s picker here, or close it if it is the one open. `key` tells apart
   * the choices sharing one slot, so opening another switches rather than closes.
   */
  open: (ask: () => void, key?: string) => void;
}

/**
 * A place under a row for its options to open. Where the layout has no inline
 * pickers `open` simply runs `ask`, and the picker is the sheet it always was.
 */
export function usePickerSlot(): PickerSlot {
  const inline = useBuilderFeatures().inlinePicker;
  const armed = useContext(ArmedSlot);
  const [spec, setSpec] = useState<PickerSpec | undefined>();
  const [openKey, setOpenKey] = useState<string | undefined>();
  const detail = useDetail();

  const open = (ask: () => void, key?: string): void => {
    if (!inline || !armed) return ask();
    if (spec && key === openKey) return setSpec(undefined);
    setOpenKey(key);
    armed.current = setSpec;
    try {
      ask();
    } finally {
      armed.current = null;
    }
  };
  const node = spec ? (
    <div className="dg-picker-inline">
      <PickerBody
        spec={spec}
        close={() => setSpec(undefined)}
        onRead={detail.read}
      />
    </div>
  ) : null;
  return { node, open };
}

export function PickerBody({
  spec,
  close,
  onRead,
}: {
  spec: PickerSpec;
  close: () => void;
  /** Reading by hover, into the layout's pane. */
  onRead?: (spec: DetailSpec | undefined) => void;
}): ReactNode {
  const [selected, setSelected] = useState<string[]>(spec.selected);
  const live = useBuilderFeatures().liveCommit && spec.live === true;
  // An option that unmounts under the pointer never says it left.
  useEffect(() => () => onRead?.(undefined), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("all");
  const facets = facetsOf(spec.options.map((o) => o.source));
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>(() =>
    usableFilter(spec.defaultFilter ?? {}, facets),
  );
  const [filterOpen, setFilterOpen] = useState(false);
  const groups = spec.search
    ? [
        ...new Set(
          spec.options.map((o) => o.group).filter((g): g is string => !!g),
        ),
      ].sort((a, b) =>
        a === "Cantrip"
          ? -1
          : b === "Cantrip"
            ? 1
            : a.localeCompare(b, undefined, { numeric: true }),
      )
    : [];
  const shown = spec.options.filter(
    (o) =>
      (group === "all" || o.group === group) &&
      matchesFilter(sourceFilter, o.source) &&
      (!query || o.name.toLowerCase().includes(query.toLowerCase())),
  );
  const multiple = spec.count > 1;
  // Repeating one option only means anything when there is more than one pick to
  // spend, so a `count` of 1 behaves as an ordinary choice whatever it declares.
  const stepping = spec.repeatable === true && multiple;

  const bucketOf = (id: string): string | undefined =>
    spec.options.find((o) => o.id === id)?.bucket;
  const held = (bucket: string, among: string[]): number =>
    (spec.buckets?.[bucket]?.used ?? 0) + among.filter((x) => bucketOf(x) === bucket).length;
  const full = (bucket: string, among: string[]): boolean => {
    const cap = spec.buckets?.[bucket]?.cap;
    return cap !== undefined && held(bucket, among) >= cap;
  };

  const toggle = (id: string): void => {
    if (spec.options.find((o) => o.id === id)?.heldBy && !selected.includes(id)) return;
    const bucket = bucketOf(id);
    if (spec.enforce && bucket && !selected.includes(id) && full(bucket, selected)) return;
    if (!multiple) {
      spec.onCommit([id]);
      close();
      return;
    }
    let next: string[];
    if (stepping) next = cycle(selected, id, spec.count, spec.maxPer);
    else if (selected.includes(id)) next = selected.filter((x) => x !== id);
    else {
      // Choosing one too many drops the oldest rather than refusing the tap: the
      // player has already said what they want, and which one to give up is
      // usually obvious to them, not to us.
      next = [...selected, id];
      if (next.length > spec.count) next = next.slice(next.length - spec.count);
    }
    setSelected(next);
    if (live) spec.onCommit(next);
  };

  const searchRow = spec.search || activeCount(sourceFilter) > 0 || filterOpen;
  // With a count line the pip sits at its right, rather than taking a row of its own.
  const filterPip =
    searchRow && facets.sources.length > 0 ? (
      <button
        className={
          activeCount(sourceFilter) > 0
            ? "dg-filter-pip is-active"
            : "dg-filter-pip"
        }
        aria-expanded={filterOpen}
        onClick={() => setFilterOpen(!filterOpen)}
      >
        <Icon name="filter" />
        <span className="dg-sr-only">Filter by ruleset and source</span>
        {activeCount(sourceFilter) > 0 ? (
          <span className="dg-filter-pip-count">
            {activeCount(sourceFilter)}
          </span>
        ) : null}
      </button>
    ) : null;

  return (
    <>
      {multiple ? (
        <div className="dg-picker-head">
          <p className="dg-muted">
            {Number.isFinite(spec.count) ? `${selected.length} of ${spec.count} chosen` : `${selected.length} chosen`}
            {stepping ? " · tap again for another, or to clear it" : ""}
            {stepping && spec.maxPer !== undefined && spec.maxPer < spec.count
              ? ` · at most ${spec.maxPer} in any one`
              : ""}
          </p>
          {filterPip}
        </div>
      ) : null}
      {spec.buckets ? (
        <p className="dg-muted">
          {Object.entries(spec.buckets)
            .filter(([, b]) => b.cap !== undefined)
            .map(([key, b]) => {
              const count = held(key, selected);
              return `${b.label} ${count}/${b.cap}${count > b.cap! ? " (over)" : ""}`;
            })
            .join(" · ")}
        </p>
      ) : null}
      {searchRow ? (
        <div className="dg-picker-search">
          {spec.search ? (
            <input
              type="search"
              placeholder="Search"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
          ) : null}
          {(!multiple && filterPip) || groups.length > 1 ? (
            <div className="dg-picker-chiprow">
              {multiple ? null : filterPip}
              {groups.length > 1 ? (
                <ChipRow
                  chips={[
                    { id: "all", label: "All" },
                    ...groups.map((g) => ({ id: g, label: g })),
                  ]}
                  active={group}
                  onPick={setGroup}
                />
              ) : null}
            </div>
          ) : null}
          {filterOpen ? (
            <SourceFilterPanel
              facets={facets}
              filter={sourceFilter}
              onToggle={(key) => setSourceFilter(cycleFilter(sourceFilter, key))}
              onClear={() => setSourceFilter({})}
            />
          ) : null}
        </div>
      ) : null}
      <div className="dg-picker">
        {shown.map((option) => (
          <OptionRow
            key={option.id}
            option={option}
            selected={selected.includes(option.id)}
            taken={
              stepping ? selected.filter((x) => x === option.id).length : 0
            }
            onPick={() => toggle(option.id)}
            onRead={
              onRead
                ? (on) =>
                    onRead(
                      on ? specOf(option) : undefined,
                    )
                : undefined
            }
          />
        ))}
        {shown.length === 0 ? (
          <p className="dg-muted">No options in the loaded sources.</p>
        ) : null}
      </div>
      <div className="dg-sheet-actions">
        {spec.extra ? (
          <button
            className={
              spec.extra.destructive
                ? "dg-sheet-button is-destructive"
                : "dg-sheet-button"
            }
            onClick={() => {
              spec.extra?.onClick();
              close();
            }}
          >
            {spec.extra.label}
          </button>
        ) : null}
        {multiple ? (
          <button
            className="dg-sheet-button is-primary"
            onClick={() => {
              if (!live) spec.onCommit(selected);
              close();
            }}
          >
            Done
          </button>
        ) : null}
      </div>
    </>
  );
}

/**
 * The ruleset and sourcebook filters. A click on a chip cycles it: off, include
 * (accent), exclude (struck through), off.
 */
function SourceFilterPanel({
  facets,
  filter,
  onToggle,
  onClear,
}: {
  facets: ReturnType<typeof facetsOf>;
  filter: SourceFilter;
  onToggle: (key: string) => void;
  onClear: () => void;
}): ReactNode {
  const row = (label: string, items: typeof facets.sources): ReactNode =>
    items.length === 0 ? null : (
      <div className="dg-filter-group">
        <span className="dg-filter-group-label">{label}</span>
        <div className="dg-filter-chips">
          {items.map((item) => {
            const mode = filter[item.key];
            return (
              <button
                key={item.key}
                className={
                  mode ? `dg-n-chip is-${mode}` : "dg-n-chip"
                }
                aria-pressed={mode === "include" ? true : mode === "exclude" ? "mixed" : false}
                title={item.title}
                onClick={() => onToggle(item.key)}
              >
                {item.label}
                {mode ? <span className="dg-sr-only"> ({mode === "include" ? "included" : "excluded"})</span> : null}
              </button>
            );
          })}
        </div>
      </div>
    );
  return (
    <div className="dg-filter-panel">
      {row("Ruleset", facets.rulesets)}
      {row("Source", facets.sources)}
      <p className="dg-muted">
        Click to include, again to exclude, again to clear.
        {activeCount(filter) > 0 ? (
          <>
            {" "}
            <button className="dg-filter-clear" onClick={onClear}>
              Clear all
            </button>
          </>
        ) : null}
      </p>
    </div>
  );
}

/**
 * One tap on a repeatable option. It adds another of that option, and wraps to
 * none once there is no room for more — so a tap only ever changes the row that
 * was tapped. Dropping someone else's pick to make room, which is what the
 * one-each path does, reads as the sheet rearranging itself under your finger
 * when every row is the same six abilities.
 *
 * Two bounds say when there is no room: the budget (`count`) and the per-option
 * cap (`maxPer`, defaulting to the budget). A 2024 background spends three
 * points with a cap of two, so a third tap on one ability clears it rather than
 * buying an increase the rules don't allow.
 */
export function cycle(
  current: string[],
  id: string,
  count: number,
  maxPer = count,
): string[] {
  const others = current.filter((x) => x !== id);
  const own = current.length - others.length;
  const wanted = own + 1;
  const room =
    wanted <= Math.min(count, maxPer) && others.length + wanted <= count;
  return [...others, ...Array<string>(room ? wanted : 0).fill(id)];
}

function OptionRow({
  option,
  selected,
  taken,
  onPick,
  onRead,
}: {
  option: PickerOption;
  selected: boolean;
  /** How many of this option are taken, when the choice is repeatable. */
  taken: number;
  onPick: () => void;
  /** Where reading is hovering: called as the pointer or focus arrives, and again as it leaves. */
  onRead?: (on: boolean) => void;
}): ReactNode {
  const sheet = useSheet();
  const held = option.heldBy !== undefined && !selected;
  const className = ["dg-option", selected ? "is-selected" : "", option.heldBy ? "is-held" : ""]
    .filter(Boolean)
    .join(" ");
  const { handlers } = useHold({
    onTap: onPick,
    // Reading an option stacks a sheet on the picker, so dismissing it goes
    // back to the options.
    onHold: () =>
      sheet.open({
        title: option.name,
        subtitle: option.tag,
        body: () => <DetailBody spec={specOf(option)} />,
      }),
    className,
  });

  return (
    <button
      {...(onRead ? { className, onClick: onPick } : handlers)}
      aria-disabled={held || undefined}
      onPointerEnter={onRead ? () => onRead(true) : undefined}
      onPointerLeave={onRead ? () => onRead(false) : undefined}
      onFocus={onRead ? () => onRead(true) : undefined}
      onBlur={onRead ? () => onRead(false) : undefined}
      style={onRead ? undefined : handlers.style}
      aria-pressed={selected}
      aria-label={taken > 1 ? `${option.name}, ${taken} taken` : undefined}
    >
      <span className="dg-option-main">
        <span className="dg-option-name">
          {option.name}
          <ProvenanceMark notes={option.unverified} />
        </span>
        {option.badge ? <span className="dg-option-badge">{option.badge}</span> : null}
        {option.heldBy ? <span className="dg-option-held">Already from {option.heldBy}</span> : null}
        {option.warnings?.length ? (
          <span className="dg-option-warning">
            {option.warnings.join("; ")}
          </span>
        ) : null}
      </span>
      {taken > 1 ? <span className="dg-option-count">×{taken}</span> : null}
      {option.tag ? <span className="dg-option-tag">{option.tag}</span> : null}
    </button>
  );
}
