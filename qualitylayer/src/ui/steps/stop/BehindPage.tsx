// What stands behind a stop's page and changes no decision: the checks and their reasons, the second
// opinion, what was decided with the person, the screens, their comments. Each is one row under the proof
// rows and opens in place. A problem that can change the decision stands in the task's first row instead.

import { ChevronRightIcon } from "lucide-react"
import type { ReactElement } from "react"
import { factWords } from "../../shell/bar-facts.ts"
import { type PageFact, useTaskBar } from "../../shell/bar-slots.tsx"

/** The proof rows stand right above: their count needs no row of its own. */
const SAID_ABOVE = "stop-points"
/** The rows whose tooltip is a reason ("npm run e2e: no browser here"): it stands under the words. */
const REASONED = new Set(["stop-checks", "stop-not-run", "stop-failed", "stop-red", "stop-kept"])

function Row({ fact }: { fact: PageFact }): ReactElement {
  const { open, panel } = useTaskBar()
  const { key, icon: Icon, title, opens } = fact
  const shown = open.use() === key
  const reason = REASONED.has(key) ? title : undefined
  return (
    <li>
      <button
        type="button"
        className="stop-proof-row bh-row"
        title={reason === undefined ? title : undefined}
        aria-expanded={opens ? shown : undefined}
        data-fact={key}
        onClick={() => (fact.open ? fact.open() : open.set(shown ? null : key))}
      >
        {Icon ? <Icon aria-hidden="true" /> : null}
        <span className="stop-proof-title">
          {factWords(fact)}
          {reason === undefined ? null : <small>{reason}</small>}
        </span>
        <ChevronRightIcon className="bh-chev" aria-hidden="true" />
      </button>
      {shown && opens ? (
        <div className="bh-panel" ref={panel.set} data-testid="behind-panel" />
      ) : null}
    </li>
  )
}

export function BehindPage({
  column,
}: {
  /** The drawn page's own column. */
  column: { left: number; width: number } | null
}): ReactElement | null {
  const rows = useTaskBar()
    .facts.use()
    .filter(({ behind, key }) => behind === true && key !== SAID_ABOVE)
  if (rows.length === 0) return null
  return (
    <section
      className="stop-proof-section bh"
      aria-label="Behind this page"
      data-testid="behind-page"
      style={column === null ? undefined : { marginLeft: column.left, maxWidth: column.width }}
    >
      <h2>Behind this page</h2>
      <ol className="stop-proof">
        {rows.map((fact) => (
          <Row key={fact.key} fact={fact} />
        ))}
      </ol>
    </section>
  )
}
