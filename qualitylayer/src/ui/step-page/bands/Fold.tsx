// Band five: a fold. A native disclosure whose one summary line is heading · count · takeaway, so a
// folded section is read at a glance and opens inline (the Reader shows the section whole). A fold
// with more than about twelve lines groups them (the caller passes the grouping: by slice for
// decisions and deviations, by where they were made for Verify's decisions, by state for checks) and
// the summary carries the group counts instead of the takeaway; the Reader keeps the flat list.
//
// The id sits on the summary: a jump (a header chip, More in this document, a comment's anchor) opens the
// fold it lands in and focuses the summary. A section that says None is `Quiet`, never a fold.
//
//   <Fold id={sectionId("Decided while building")} title="Decided while building" count={48}
//         takeaway="the meter counts at the gateway" lines={48} groups={bySlice}>
//     {flatRows}
//   </Fold>

import type { LucideIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import { fullText } from "@/components/ui/cut-text"
import { Disclosure } from "../../kit/Fold.tsx"
import { usePassageSection } from "./part-head.ts"

/** A fold past this many lines groups them; fewer stay one flat list. */
export const FOLD_GROUPS_PAST = 12

export type FoldGroup = {
  key: string
  /** Reads after the count in the summary: "in slice 1", "made while outlining". */
  label: string
  count: number
  children: ReactNode
}

/** Whether a fold of `lines` lines draws `groups` (two or more) instead of its flat children. */
export const groupsApply = (lines: number | undefined, groups: readonly FoldGroup[] | undefined) =>
  (lines ?? 0) > FOLD_GROUPS_PAST && (groups?.length ?? 0) > 1

/** The group counts a grouped fold's summary carries: "6 in slice 1 · 3 in slice 2". */
export const groupLine = (groups: readonly FoldGroup[]): string =>
  groups.map((group) => `${group.count} ${group.label}`).join(" · ")

/** A long list shows this many rows first; "Show all N" opens the rest. */
export const LIST_LIMIT = 8

/**
 * The first rows of a long list and one "Show all N" control for the rest, so an open fold of a big
 * build stays a screen long and the control, not a scroll, says how much there is. Rows that matter
 * most (the red ones) are sorted first by the caller. The row wrapper `as` is the list's own element.
 */
export function Limited({
  rows,
  limit = LIST_LIMIT,
  as: Wrap = "div",
}: {
  rows: readonly ReactNode[]
  limit?: number
  as?: "div" | "li"
}) {
  const [all, setAll] = useState(false)
  const hidden = rows.length - limit
  if (all || hidden <= 1) return <>{rows}</>
  return (
    <>
      {rows.slice(0, limit)}
      <Wrap className="bd-showall">
        <button type="button" data-testid="show-all" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      </Wrap>
    </>
  )
}

export function Fold({
  id,
  title,
  icon: Icon,
  sectionTitle = title,
  count,
  takeaway,
  lines,
  groups,
  open,
  testId = "step-fold",
  children,
}: {
  id: string
  title: string
  /** The mark before the title. */
  icon?: LucideIcon
  sectionTitle?: string
  /** How many rows the fold holds; shown as a muted figure after the heading. */
  count?: ReactNode
  takeaway?: string | undefined
  /** How many lines the body has, for the grouping threshold. */
  lines?: number | undefined
  groups?: readonly FoldGroup[] | undefined
  open?: boolean | undefined
  testId?: string
  children: ReactNode
}) {
  const passage = usePassageSection(sectionTitle)
  const grouped = groupsApply(lines, groups)
  const line = grouped && groups !== undefined ? groupLine(groups) : takeaway
  return (
    <Disclosure
      className="bd-fold"
      open={open || undefined}
      data-testid={testId}
      data-fold={title}
      chevronClassName="bd-chev size-3.5"
      // The document's own heading slug: a comment made inside the fold is about that section.
      summaryProps={{ id, tabIndex: -1, "data-passage-section": passage }}
      head={
        <>
          {Icon !== undefined ? <Icon className="bd-fi size-3.5" aria-hidden="true" /> : null}
          <b>{title}</b>
          {count !== undefined && count !== null && count !== "" ? (
            <span className="bd-n">{count}</span>
          ) : null}
          {line !== undefined && line !== "" ? (
            <span className="bd-fl" {...fullText(line)}>
              {line}
            </span>
          ) : null}
        </>
      }
    >
      <div className="bd-fb">
        {grouped && groups !== undefined
          ? groups.map((group) => (
              <section key={group.key} className="bd-group" data-testid="fold-group">
                <h3 className="bd-gh">
                  <span>{group.label}</span> <span className="bd-n">{group.count}</span>
                </h3>
                {group.children}
              </section>
            ))
          : children}
      </div>
    </Disclosure>
  )
}

/** A section that says None, Nothing is open or No new module: one quiet line, never a fold or a bare heading. */
export function Quiet({
  title,
  icon: Icon,
  children,
}: {
  title?: string
  /** The section's mark before its title, as its fold would carry it. */
  icon?: LucideIcon
  children: ReactNode
}) {
  return (
    <p className="bd-quiet" data-testid="quiet-line">
      {Icon !== undefined ? <Icon className="bd-fi size-3.5" aria-hidden="true" /> : null}
      {title !== undefined ? <b>{title}</b> : null}
      {title !== undefined ? " " : null}
      {children}
    </p>
  )
}

/**
 * A titled part of the core. The count is its own muted figure after a space, never run into the
 * heading's last word; leave it out where the fact row already says it.
 */
export function Part({
  id,
  title,
  icon: Icon,
  count,
  children,
}: {
  id: string
  title: string
  /** The section's mark before its title. */
  icon?: LucideIcon
  count?: ReactNode
  children: ReactNode
}) {
  const passage = usePassageSection(title)
  return (
    <section className="bd-part" aria-label={title} data-testid="step-part">
      <h2
        id={id}
        tabIndex={-1}
        data-passage-section={passage}
        className={Icon !== undefined ? "bd-ph" : undefined}
      >
        {Icon !== undefined ? <Icon className="bd-fi size-3.5" aria-hidden="true" /> : null}
        {title}
        {count !== undefined && count !== null && count !== "" ? (
          <>
            {" "}
            <span className="bd-n">{count}</span>
          </>
        ) : null}
      </h2>
      {children}
    </section>
  )
}

/**
 * One row: a number or mark on the left, the title, the state or count on the right. With a body it
 * is a native disclosure that opens on click, Enter or Space; without one it is a plain row.
 */
export function Row({
  lead,
  title,
  right,
  id,
  open,
  children,
}: {
  lead?: ReactNode
  title: ReactNode
  right?: ReactNode
  id?: string
  open?: boolean
  children?: ReactNode
}) {
  const head = (
    <>
      <span className="bd-lead">{lead}</span>
      <span className="bd-title">{title}</span>
      {right !== undefined ? <span className="bd-right">{right}</span> : null}
    </>
  )
  if (children === undefined || children === null)
    return (
      <div className="bd-row" id={id} data-testid="step-row">
        {head}
      </div>
    )
  return (
    <details className="bd-row" open={open || undefined} data-testid="step-row">
      <summary id={id} tabIndex={-1}>
        {head}
      </summary>
      <div className="bd-rowb">{children}</div>
    </details>
  )
}
