// "How we prove it" and "How it was proven". The rows are the records' own and the App draws them, right
// under the drawn page and in the plain document: a script in a page can repaint what stands inside its
// frame, never these. One opens what proves it.

import { ChevronRightIcon, LockIcon } from "lucide-react"
import type { ReactElement } from "react"
import { agreedResults } from "../../../core/stop/proof-count.ts"
import type { ProofRow } from "../../../core/stop/types.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"

/** The heading's place on the page, for the facts line and the outline to go to. */
export const PROOF_ID = "stop-proof"

/** Before the build a row says how it will be proven, after it what came of it. */
export const proofPlanned = (rows: readonly ProofRow[]): boolean =>
  rows.every((row) => row.state === "planned")

export const proofHeading = (rows: readonly ProofRow[]): string =>
  proofPlanned(rows) ? "How we prove it" : "How it was proven"

/** What a document calls its points: as the rows do, and before there are any, as a Plan does. */
export const headingOf = (rows: readonly ProofRow[]): string =>
  rows.length > 0 ? proofHeading(rows) : "How we prove it"

export function ProofRows({
  rows,
  onOpen,
}: {
  rows: readonly ProofRow[]
  onOpen: (point: number) => void
}): ReactElement {
  return (
    <ol className="stop-proof" data-testid="proof-rows">
      {rows.map((row) => {
        const planned = row.state === "planned"
        return (
          <li key={row.point}>
            <button
              type="button"
              className="stop-proof-row"
              data-state={row.state}
              onClick={() => onOpen(row.point)}
            >
              <span className="stop-proof-title">
                <InlineMarkdown text={row.title} />
                {!planned && row.otherwise ? <small>{row.otherwise}</small> : null}
              </span>
              <span className="stop-proof-end">{planned ? row.label : row.words}</span>
              <ChevronRightIcon className="size-3.5" aria-hidden="true" />
            </button>
          </li>
        )
      })}
    </ol>
  )
}

/** The rows with their heading; `column` sets them in the drawn page's own column. */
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
  if (rows.length === 0) return null
  const heading = proofHeading(rows)
  const title = (
    <h2 id={PROOF_ID}>
      {heading}
      {locked ? (
        <span className="stop-proof-lock" data-testid="proof-lock">
          <LockIcon aria-hidden="true" />
          From the records
        </span>
      ) : null}
    </h2>
  )
  const listed = <ProofRows rows={rows} onOpen={onOpen} />
  return (
    <section
      className="stop-proof-section"
      aria-label={heading}
      data-testid="stop-proof"
      style={column === null ? undefined : { marginLeft: column.left, maxWidth: column.width }}
    >
      {proofPlanned(rows) ? (
        <details className="stop-proof-fold">
          <summary>
            <ChevronRightIcon className="stop-proof-chevron size-4" aria-hidden="true" />
            {title}
            <small className="stop-proof-count">{agreedResults(rows.length)}</small>
          </summary>
          {listed}
        </details>
      ) : (
        <>
          {title}
          {listed}
        </>
      )}
    </section>
  )
}
