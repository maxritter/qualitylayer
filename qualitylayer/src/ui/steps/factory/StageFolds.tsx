// What a factory adds to Verify's final review: one fold per stage of its own that ran (the
// reproduction, the check suite, the reviews), beside Standard's Checks. Each says its result in a
// line and opens to the rows or the text its own page shows, with the last round it ran.

import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import type {
  ComponentCheckRecord,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../../factory-contracts.ts"
import { surfaceIcon } from "../../factory/factory-icons.ts"
import { sectionId } from "../../step-page/sections.ts"
import { IconFold } from "../implement/heads.tsx"
import { recordsOf } from "./ChecksStagePage.tsx"
import { outcomeLine, RecordRows } from "./record-parts.tsx"
import { StageOutput } from "./StageOutput.tsx"
import { stageIcon } from "./StageShell.tsx"
import { decisionWords, firstSentence, settledGates } from "./stage-words.ts"
import "./factory-stages.css"

type FoldView = {
  title: string
  icon: LucideIcon
  count?: number
  takeaway: string
  body: ReactNode
}

const line = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ")

const roundsOf = ({ visit }: StageAttemptRecord) => (visit > 1 ? `round ${visit}` : undefined)

function recordsFold(
  run: ResolvedFactoryRun,
  records: readonly ComponentCheckRecord[],
  head: Pick<FoldView, "title" | "icon">,
  attempt: StageAttemptRecord,
): FoldView[] {
  if (records.length === 0) return []
  return [
    {
      ...head,
      count: records.length,
      takeaway: line(outcomeLine(records), roundsOf(attempt)),
      body: <RecordRows spec={run.pinnedSpec} records={records} />,
    },
  ]
}

function foldsOf(
  run: ResolvedFactoryRun,
  stage: FactoryStageDef,
  attempt: StageAttemptRecord,
): FoldView[] {
  const head = { title: stage.displayName, icon: stageIcon(stage) }
  if (stage.surface === "stage") {
    if (!attempt.output && settledGates(attempt).length === 0) return []
    const decided = settledGates(attempt).map(decisionWords).at(-1)
    return [
      {
        ...head,
        takeaway: line(decided, firstSentence(attempt.output ?? ""), roundsOf(attempt)),
        body: <StageOutput attempt={attempt} />,
      },
    ]
  }
  const records = recordsOf(attempt)
  if (stage.surface === "checks" || stage.surface === "reviews")
    return recordsFold(run, records, head, attempt)
  if (stage.surface !== "verify") return []
  // A factory without a checks stage runs its suite as Verify starts (Bugfix).
  const suite = stage.suite ? run.pinnedSpec.suites?.[stage.suite] : undefined
  const own = records.filter((record) => record.point !== "review")
  const reviews = records.filter((record) => record.point === "review")
  return [
    ...recordsFold(
      run,
      own,
      { title: suite?.label ?? "Factory checks", icon: surfaceIcon("checks") },
      attempt,
    ),
    ...recordsFold(run, reviews, { title: "Reviews", icon: surfaceIcon("reviews") }, attempt),
  ]
}

/** Verify runs the factory's suite once more on the finished change: that run stands for both. */
function runAgain(run: ResolvedFactoryRun, stage: FactoryStageDef): boolean {
  if (stage.surface !== "checks" || !stage.suite) return false
  const last = run.attempts.findLast((each) => each.surface === "verify")
  const verify = last ? run.pinnedSpec.blueprint.stages[last.stageId] : undefined
  return verify?.suite === stage.suite && recordsOf(last).some((each) => each.point !== "review")
}

export function StageFolds({ run }: { run: ResolvedFactoryRun }) {
  const { stages, stageOrder } = run.pinnedSpec.blueprint
  return stageOrder.flatMap((id) => {
    const stage = stages[id]
    const attempt = run.attempts.findLast((each) => each.stageId === id)
    if (!stage || !attempt || runAgain(run, stage)) return []
    return foldsOf(run, stage, attempt).map(({ body, ...fold }) => (
      <IconFold
        key={`${id}:${fold.title}`}
        id={sectionId(fold.title)}
        testId="factory-stage-fold"
        {...fold}
      >
        {body}
      </IconFold>
    ))
  })
}
