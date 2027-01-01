// The end of a run an agent made alone in the background: what is different now, the checks and reviews of the
// whole run, and the files. Nobody was asked, so nothing here waits for an answer.

import { CheckIcon, LaptopIcon, XIcon } from "lucide-react"
import type { ReactElement } from "react"
import type { StageAttemptRecord } from "../../factory-contracts.ts"
import type { TaskDetail } from "../api.ts"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { useTaskCode } from "../review-workspace/useTaskCode.ts"
import type { Fact } from "../shell/bar-facts.ts"
import { ChangedFiles } from "./implement/ChangedFiles.tsx"
import { type StageItem, settleItems, spanWords } from "./progress/items.ts"
import { reviewItems } from "./progress/record-items.ts"
import { StageList } from "./progress/StageList.tsx"
import { checkItems } from "./progress/suite-items.ts"
import { saidLines } from "./stage-card/stage-text.ts"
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

/** What the newest stage that wrote anything says, or that none did: a headline and three lines at most. */
export function resultOf({ attempts, status }: Run): [headline: string, ...lines: string[]] {
  const failed = attempts.at(-1)?.error
  if (status !== "completed")
    return ["The run ended before it was done", ...(failed ? [failed] : [])]
  const written = attempts.findLast(({ output = "" }) => saidLines(output).length > 0)
  const [headline = "The run is done", ...lines] = saidLines(written?.output ?? "")
  return [headline.replace(/\.$/, ""), ...lines.slice(0, 3)]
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
  const [headline, ...lines] = resultOf(run)
  const changed = (useTaskCode(task.id)?.files ?? 0) > 0
  const Mark = run.status === "completed" ? CheckIcon : XIcon
  return (
    <div className="bp" data-testid="run-result">
      <div className="bp-main">
        <div className="bp-now" data-state="done">
          <span className="bp-mark">
            <Mark size={18} aria-hidden="true" />
          </span>
          <div>
            <h2>
              <InlineMarkdown text={headline} />
            </h2>
            {lines.map((line) => (
              <p key={line}>
                <InlineMarkdown text={line} />
              </p>
            ))}
          </div>
        </div>
        <StageList title="Checks and review" items={rowsOf(task, run)} now={now} counted={false} />
      </div>
      <aside className="bp-side">
        <ChangedFiles task={task} first={8} />
        {changed && task.pullRequest === undefined ? (
          <p className="bp-stays">
            <LaptopIcon size={14} aria-hidden="true" />
            Stays on your computer
          </p>
        ) : null}
      </aside>
    </div>
  )
}
