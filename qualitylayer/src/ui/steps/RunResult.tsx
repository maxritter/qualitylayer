// The end of a run an agent made alone in the background: what is different now, the checks and reviews of the
// whole run, and the files. Nobody was asked, so nothing here waits for an answer.

import { CheckIcon, LaptopIcon, XIcon } from "lucide-react"
import type { ReactElement } from "react"
import type { StageAttemptRecord } from "../../factory-contracts.ts"
import type { TaskDetail } from "../api.ts"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { useTaskCode } from "../review-workspace/useTaskCode.ts"
import type { Fact } from "../shell/bar-facts.ts"
import { MarkdownPreview } from "../shell/MarkdownPreview.tsx"
import { ChangedFiles } from "./implement/ChangedFiles.tsx"
import { type StageItem, settleItems, spanWords } from "./progress/items.ts"
import { reviewItems } from "./progress/record-items.ts"
import { StageList } from "./progress/StageList.tsx"
import { checkItems } from "./progress/suite-items.ts"
import { toldResult } from "./stage-card/stage-text.ts"
import type { StageView } from "./stage-view.ts"

/** The run this page ends; null for any other stage's page, and while the run goes on. */
export function endedAlone({ run, attempt }: StageView) {
  const over = run !== null && run.pinnedSpec.background === true && run.status !== "running"
  return over && attempt !== undefined && attempt === run.attempts.at(-1) ? run : null
}

type Run = NonNullable<ReturnType<typeof endedAlone>>

const newestRounds = ({ attempts }: Run): StageAttemptRecord[] => [
  ...new Map(attempts.map((each) => [each.stageId, each])).values(),
]

/** What the newest stage that wrote anything says, or that none did. */
export function resultOf({ attempts, status }: Run): { headline: string; rest: string } {
  if (status !== "completed")
    return { headline: "The run ended before it was done", rest: attempts.at(-1)?.error ?? "" }
  const written = attempts.toReversed().flatMap(({ output = "" }) => toldResult(output) ?? [])
  const { headline, rest } = written[0] ?? { headline: "The run is done", rest: "" }
  return { headline: headline.replace(/\.$/, ""), rest }
}

/** The checks and the reviews of every stage, as its newest round left them. */
function rowsOf(task: TaskDetail, run: Run): StageItem[] {
  const { stages } = run.pinnedSpec.blueprint
  const rows = newestRounds(run).flatMap((attempt) => {
    const stage = stages[attempt.stageId]
    return stage
      ? [
          ...checkItems(task, { run, stage, attempt }),
          ...reviewItems(task, { run, stage, attempt }),
        ]
      : []
  })
  return settleItems(rows, { active: false, fixing: false }).filter(
    ({ state }) => state !== "not-needed",
  )
}

/** `Done in 2 min`. */
export function resultFacts({ attempts, status }: Run): Fact[] {
  const from = attempts[0]?.startedAt
  const to = attempts.at(-1)?.endedAt
  const span = from && to ? spanWords(to - from) : ""
  const word = status === "completed" ? "Done" : "Ended"
  return [{ key: "stands", words: span === "" ? word : `${word} in ${span}` }]
}

export function RunResult({
  task,
  run,
  now,
}: {
  task: TaskDetail
  run: Run
  now: number
}): ReactElement {
  const { headline, rest } = resultOf(run)
  const changed = (useTaskCode(task.id)?.files ?? 0) > 0
  const Mark = run.status === "completed" ? CheckIcon : XIcon
  return (
    <div className="bp" data-alone={changed ? undefined : true} data-testid="run-result">
      <div className="bp-main">
        <div className="bp-now" data-state="done">
          <span className="bp-mark">
            <Mark size={18} aria-hidden="true" />
          </span>
          <div>
            <h2>
              <InlineMarkdown text={headline} />
            </h2>
            {rest === "" ? null : <MarkdownPreview text={rest} />}
          </div>
        </div>
        <StageList title="Checks and review" items={rowsOf(task, run)} now={now} counted={false} />
      </div>
      {changed ? (
        <aside className="bp-side">
          <ChangedFiles task={task} first={8} />
          {task.pullRequest === undefined ? (
            <p className="bp-stays">
              <LaptopIcon size={14} aria-hidden="true" />
              Stays on your computer
            </p>
          ) : null}
        </aside>
      ) : null}
    </div>
  )
}
