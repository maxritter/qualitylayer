// What the person should know before they read a stop's page: how old it is, that it did not open, or
// that a newer version waits.

import type { StopPage as StopPageRecord } from "../../../core/stop/types.ts"
import { ageWords, QuietLine } from "./StopLines.tsx"

export type SeeChange = { compare: () => void; code: (file: string | null) => void }

/** What View the change opens: the two pages beside each other, or the first file that moved since. */
function changeOf(page: StopPageRecord, open: SeeChange) {
  const label = "View the change"
  if (!page.changedSinceApproval) return { label, run: () => open.code(page.older?.[0] ?? null) }
  return page.compare ? { label, run: open.compare } : undefined
}

/** A version drawn while the person reads: it takes the page's place when they ask for it. */
function NewerVersion({ show }: { show: (() => void) | null }) {
  if (show === null) return null
  return (
    <div className="stop-newer" role="status">
      <span>A newer version of this page is here.</span>
      <button type="button" className="q-btn sm" onClick={show}>
        Newer version
      </button>
    </div>
  )
}

export function PageNotes({
  page,
  approved,
  change,
  retry,
  newer,
}: {
  page: StopPageRecord | null
  /** The result is approved: its page is not drawn again. */
  approved: boolean
  change: SeeChange
  /** The document stands in for a page that did not open: reads the page again. */
  retry: (() => void) | null
  newer: (() => void) | null
}) {
  const age = page === null ? null : ageWords(page, approved)
  return (
    <>
      {page !== null && age !== null ? (
        <QuietLine words={age} action={changeOf(page, change)} />
      ) : null}
      {retry !== null ? (
        <QuietLine
          words="The drawn page did not open. Here is the same as a document."
          action={{ label: "Try again", run: retry }}
        />
      ) : null}
      <NewerVersion show={newer} />
    </>
  )
}
