/**
 * A GitHub repo's versions to pin a location to: its releases, its branches or its latest
 * commits, in tabs, with a search. Choosing one hands its pin back; a branch pin follows the
 * branch each time the location is read. Used by the Location screen and the add flow, each
 * drawing it in place of its own body.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { LocationRef } from "../../../core/types";
import type { GithubRef, GithubRefKind } from "../../sources";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { useShell } from "../narrow/platform";
import { shortDate } from "./sources";

const TABS: { kind: GithubRefKind; label: string }[] = [
  { kind: "releases", label: "Releases" },
  { kind: "branches", label: "Branches" },
  { kind: "commits", label: "Commits" },
];

export function VersionPicker({ location, current, onPick, onBack }: { location: LocationRef; current?: string; onPick: (pin: string) => void; onBack: () => void }): ReactNode {
  const { plugin } = usePlugin();
  const shell = useShell();
  const [kind, setKind] = useState<GithubRefKind>("releases");
  const [query, setQuery] = useState("");
  const [lists, setLists] = useState<Partial<Record<GithubRefKind, GithubRef[] | { error: string }>>>({});

  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => shell.claimBack(() => back.current()), [shell]);
  useEffect(() => {
    if (lists[kind]) return;
    let live = true;
    plugin.sources
      .githubRefs(location, kind)
      .then((refs) => live && setLists((l) => ({ ...l, [kind]: refs })))
      .catch((e: unknown) => live && setLists((l) => ({ ...l, [kind]: { error: e instanceof Error ? e.message : String(e) } })));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const list = lists[kind];
  const text = query.trim().toLowerCase();
  const shown = Array.isArray(list) ? list.filter((r) => !text || r.name.toLowerCase().includes(text) || r.title?.toLowerCase().includes(text)) : [];

  return (
    <div className="dg-cm dg-cm-sources" data-screen="versions">
      <header className="dg-cm-head">
        <button className="dg-cm-back dg-cm-icon-button" aria-label="Back" onClick={onBack}>
          <Icon name="chevron-left" />
        </button>
        <div className="dg-cm-titles">
          <h2 className="dg-cm-title">Use a different version</h2>
          <p className="dg-cm-subtitle dg-cm-plain">{location.location}</p>
        </div>
      </header>
      <div className="dg-cm-edit-body dg-cm-books-body">
        <div className="dg-cm-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.kind} className="dg-cm-tab dg-cm-icon-button" role="tab" aria-selected={kind === t.kind} onClick={() => setKind(t.kind)}>
              {t.label}
            </button>
          ))}
        </div>
        <label className="dg-cm-search">
          <Icon name="search" />
          <input type="search" placeholder={`Search ${kind}`} aria-label={`Search ${kind}`} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
        </label>
        {!list ? (
          <p className="dg-cm-empty dg-cm-loading">
            <span className="dg-cm-spinner" aria-hidden="true" />
            Asking GitHub…
          </p>
        ) : !Array.isArray(list) ? (
          <p className="dg-cm-empty">Couldn't list them: {list.error}.</p>
        ) : shown.length === 0 ? (
          <p className="dg-cm-empty">{text ? "Nothing matches." : `This repo has no ${kind}.`}</p>
        ) : (
          <ul className="dg-cm-panel">
            {shown.map((r) => (
              <li key={r.name}>
                <button className="dg-cm-link-row dg-cm-icon-button" aria-current={r.name === current || undefined} onClick={() => onPick(r.name)}>
                  <span className="dg-cm-book-text">
                    <span className="dg-cm-book-name">
                      <span className={kind === "commits" ? "dg-cm-mono" : undefined}>{kind === "commits" ? r.name.slice(0, 7) : r.name}</span>
                      {r.isDefault && <span className="dg-cm-tag">default</span>}
                      {r.prerelease && <span className="dg-cm-tag">pre-release</span>}
                    </span>
                    {(r.title || r.date) && <span className="dg-cm-book-meta">{[r.title, r.date ? shortDate(r.date) : ""].filter(Boolean).join(" · ")}</span>}
                  </span>
                  {r.name === current && <Icon name="check" />}
                </button>
              </li>
            ))}
          </ul>
        )}
        {kind === "branches" && <p className="dg-cm-hint">A branch is followed: each check reads whatever it holds then.</p>}
      </div>
    </div>
  );
}
