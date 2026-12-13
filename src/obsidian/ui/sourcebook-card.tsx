/**
 * What a sourcebook is, for someone who has never heard of it: its name and abbreviation, what
 * kind of book it is, whether the allow-list lets it in, what it says about itself, who supplies
 * it, and a way into its content. Standalone, and knowing nothing of where it is drawn: the
 * Sourcebooks screen shows it over a held row, and a browser's sourcebook chip or the builder
 * ("what is ERLW, should I ask my DM?") can show the same card.
 */

import type { ReactNode } from "react";
import type { SourcebookCategory } from "../../core/types";

/** Whether the allow-list lets the book in, and if not, what keeps it out. */
export type SourcebookStatus = "allowed" | "hidden" | "hidden-by-ruleset";

const STATUS_LABELS: Record<SourcebookStatus, string> = {
  allowed: "Allowed",
  hidden: "Hidden",
  "hidden-by-ruleset": "Hidden by ruleset",
};

export interface SourcebookCardProps {
  book: {
    id: string;
    name: string;
    abbreviation?: string;
    category?: SourcebookCategory;
    ruleset?: string;
    description?: string;
    license?: string;
  };
  status: SourcebookStatus;
  /** The sources that supply it, by name, the one in force first. */
  suppliers: readonly string[];
  /** "Ilsa uses 3 options", "4 characters"; absent when it can't be worked out. */
  usedBy?: string;
  /** Opens the content browser on this book. */
  onBrowse: () => void;
  /** Allows or hides it; absent where the card can't change the allow-list. */
  onToggle?: () => void;
  /** The id of the heading, for the dialog that holds the card to be labelled by. */
  headingId?: string;
}

export function SourcebookCard({ book, status, suppliers, usedBy, onBrowse, onToggle, headingId }: SourcebookCardProps): ReactNode {
  const abbreviation = book.abbreviation ?? book.id;
  return (
    <div className="dg-sbcard">
      <div className="dg-sbcard-top">
        <span className="dg-sbcard-tile" aria-hidden="true">
          {abbreviation}
        </span>
        <div className="dg-sbcard-titles">
          <h3 className="dg-sbcard-name" id={headingId}>
            {book.name}
          </h3>
          <div className="dg-sbcard-chips">
            {book.category && <span className="dg-sbcard-chip">{book.category}</span>}
            {book.ruleset && <span className="dg-sbcard-chip">{book.ruleset}</span>}
            <span className="dg-sbcard-chip" data-status={status}>
              {STATUS_LABELS[status]}
            </span>
          </div>
        </div>
      </div>
      <p className="dg-sbcard-desc" data-missing={!book.description || undefined}>
        {book.description ?? "No description provided by this source."}
      </p>
      <dl className="dg-sbcard-details">
        {suppliers.length > 0 && (
          <>
            <dt>Supplied by</dt>
            <dd>{suppliers.join(", ")}</dd>
          </>
        )}
        {book.license && (
          <>
            <dt>Licence</dt>
            <dd>{book.license}</dd>
          </>
        )}
        {usedBy && (
          <>
            <dt>Used by</dt>
            <dd>{usedBy}</dd>
          </>
        )}
      </dl>
      <div className="dg-sbcard-actions">
        <button className="dg-sbcard-action mod-cta" onClick={onBrowse}>
          Browse its content
        </button>
        {onToggle && (
          <button className="dg-sbcard-action mod-secondary" onClick={onToggle}>
            {status === "allowed" ? "Hide this book" : "Allow this book"}
          </button>
        )}
      </div>
    </div>
  );
}
