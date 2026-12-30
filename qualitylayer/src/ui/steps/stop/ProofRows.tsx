// "How it was proven". The rows are the records' own and the App draws them, right under the drawn page
// and in the plain document: a script in a page can repaint what stands inside its frame, never these.
// One opens what proves it. Before the build there are none.

import { ChevronRightIcon, LockIcon } from "lucide-react"
import { type ReactElement, useState } from "react"
import { holds, PROOF_HEADING } from "../../../core/proof-words.ts"
import type { ProofRow } from "../../../core/stop/types.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { AGREED_HEADING } from "../../section-words.ts"

/** The heading's place on the page, for the facts line and the outline to go to. */
export const PROOF_ID = "stop-proof"

/** What a document calls its points: as the rows do, and before there are any, as a Plan does. */
export const headingOf = (rows: readonly ProofRow[]): string =>
  rows.length > 0 ? PROOF_HEADING : AGREED_HEADING

/** What proves every row alike is said once, above them. */
function sameBehind(rows: readonly ProofRow[]): string | null {
  const [first] = rows
  if (rows.length < 2 || !first?.otherwise) return null
  return rows.every(({ otherwise }) => otherwise === first.otherwise) ? first.otherwise : null
}

function ProofRows({
  rows,
  onOpen,
}: {
  rows: readonly ProofRow[]
  onOpen: (point: number) => void
}): ReactElement {
  const same = sameBehind(rows)
  return (
    <>
      {same ? <p className="stop-dim">{same}</p> : null}
      <ol className="stop-proof" data-testid="proof-rows">
        {rows.map((row) => (
          <li key={row.point}>
            <button
              type="button"
              className="stop-proof-row"
              data-state={row.state}
              onClick={() => onOpen(row.point)}
            >
              <span className="stop-proof-title">
                <InlineMarkdown text={row.title} />
                {row.otherwise && !same ? <small>{row.otherwise}</small> : null}
              </span>
              <span className="stop-proof-end">{row.words}</span>
              <ChevronRightIcon className="size-3.5" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
    </>
  )
}

/**
 * How much was proven, and the results that are still open; a click on the count shows those that hold
 * too: the person agreed to them before. `column` sets it in the drawn page's own column.
 */
export function ProofSection({
  rows,
  locked = false,
  onOpen,
  column = null,
}: {
  rows: readonly ProofRow[]
  /** The page around them is being edited: they say why they stay as they are. */
  locked?: boolean
  onOpen: (point: number) => void
  column?: { left: number; width: number } | null
}): ReactElement | null {
  const [all, setAll] = useState(false)
  if (rows.length === 0) return null
  const open = rows.filter((row) => !holds(row))
  const held = rows.length - open.length
  const shown = all ? rows : open
  return (
    <section
      className="stop-proof-section"
      aria-label={PROOF_HEADING}
      data-testid="stop-proof"
      style={column === null ? undefined : { marginLeft: column.left, maxWidth: column.width }}
    >
      <h2 id={PROOF_ID}>
        <button
          type="button"
          className="bp-count"
          aria-expanded={all}
          disabled={held === 0}
          onClick={() => setAll(!all)}
        >
          {PROOF_HEADING}
          <span className="stop-proof-n">
            {held} of {rows.length}
          </span>
          {held > 0 ? <ChevronRightIcon aria-hidden="true" /> : null}
        </button>
        {locked ? (
          <span className="stop-proof-lock" data-testid="proof-lock">
            <LockIcon aria-hidden="true" />
            From the records
          </span>
        ) : null}
      </h2>
      {shown.length > 0 ? <ProofRows rows={shown} onOpen={onOpen} /> : null}
    </section>
  )
}
