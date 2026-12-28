// The step picked in the graph: what it does, what it follows and leads to, its code and its tasks.

import { FileDiffIcon, ListIcon } from "lucide-react"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import type { BoardStep } from "./view.ts"
import { standsWords } from "./view-read.ts"

type Pick = { step: number; words: string }

const linksOf = ({ dependsOn }: BoardStep, unlocks: readonly number[]): Pick[] => [
  ...dependsOn.map((step) => ({ step, words: `After step ${step}` })),
  ...unlocks.map((step) => ({ step, words: `Unlocks step ${step}` })),
]

export function StepDetail({
  step,
  unlocks,
  onCode,
  onPick,
  onShow,
}: {
  step: BoardStep
  unlocks: readonly number[]
  onCode: (step: number) => void
  onPick: (step: number) => void
  onShow: (step: number) => void
}) {
  const { n, title, status, summary } = step
  const links = linksOf(step, unlocks)
  return (
    <div className="ib-gdetail" data-testid="implement-graph-detail">
      <div className="ib-gdetail-h">
        <div className="ib-gdetail-title">
          <b>
            Step {n} · <InlineMarkdown text={title} />
          </b>
          <span className="ib-gnode-sub">{standsWords(step)}</span>
        </div>
        <div className="ib-gdetail-acts">
          {status === "done" ? (
            <button type="button" className="q-btn sm" onClick={() => onCode(n)}>
              <FileDiffIcon className="size-3.5" aria-hidden="true" />
              View changes
            </button>
          ) : null}
          <button type="button" className="q-btn sm" onClick={() => onShow(n)}>
            <ListIcon className="size-3.5" aria-hidden="true" />
            Show in list
          </button>
        </div>
      </div>
      {summary === "" ? null : (
        <p className="ib-gdetail-sum">
          <InlineMarkdown text={summary} />
        </p>
      )}
      {links.length === 0 ? null : (
        <div className="ib-gdetail-links">
          {links.map(({ step: to, words }) => (
            <button key={words} type="button" className="ib-gjump" onClick={() => onPick(to)}>
              {words}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
