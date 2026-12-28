// The two pills over the steps: how many tasks are done, and the task in work, which leads to its row.

import { ListTodoIcon } from "lucide-react"
import { WhoMark } from "../../kit/WhoMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import type { BuildView } from "./view.ts"
import { cardAt, countsOf } from "./view-read.ts"

const LONGEST = 68

/** A long title ends at a word, and never inside a code span. */
export function clipTitle(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim()
  if (flat.length <= LONGEST) return flat
  const cut = flat.slice(0, LONGEST)
  const words = cut.slice(0, cut.lastIndexOf(" ") > 28 ? cut.lastIndexOf(" ") : LONGEST)
  const open = words.split("`").length % 2 === 0
  return `${(open ? words.slice(0, words.lastIndexOf("`")) : words).trimEnd()}…`
}

export function BuildPills({
  view,
  onJump,
}: {
  view: BuildView
  onJump: (step: number, card: string) => void
}) {
  const { done, total, running } = countsOf(view)
  const at = cardAt(view, "building")
  return (
    <ul className="bd-facts" aria-label="How far the build is" data-testid="build-pills">
      <li>
        <ListTodoIcon aria-hidden="true" />
        <b>{`${done} of ${total}`}</b>
        <span>tasks</span>
        <i className="bd-fbar" aria-hidden="true">
          <i style={{ width: `${Math.round((100 * done) / total)}%` }} />
        </i>
        {running > 0 ? <span className="bd-fsub">{running} running</span> : null}
      </li>
      {at === null ? null : (
        <li className="now" data-testid="build-now">
          <button type="button" className="bd-fjump" onClick={() => onJump(at.step.n, at.card.id)}>
            <WhoMark who="agent" running />
            <b>{at.card.id}</b>
            <span>
              <InlineMarkdown text={clipTitle(at.card.title)} />
            </span>
          </button>
        </li>
      )}
    </ul>
  )
}
