// A factory's own stage (Bugfix's Reproduce, Delivery's Simplify): what it wrote, the pictures or
// panels its component draws, and what the person said when they decided on it.

import type { ReactElement } from "react"
import { stageGateHold } from "../../../core/factory-runtime/stage-hold.ts"
import type {
  ComponentIntent,
  ComponentSectionView,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../../factory-contracts.ts"
import { LiveComponent } from "../../components-protocol/index.ts"
import { metaLine } from "../../step-page/bands/Gist.tsx"
import { ReviewDrafts } from "./ReviewDrafts.tsx"
import { parseDrafts } from "./review-drafts.ts"
import { StageOutput } from "./StageOutput.tsx"
import { type StagePageProps, StageShell } from "./StageShell.tsx"
import { decisionWords, settledGates, statusWords } from "./stage-words.ts"

export function StageComponents({
  sections,
  run,
  theme,
  approvalActive,
  onIntent,
}: {
  sections: readonly ComponentSectionView[]
  run: ResolvedFactoryRun
  theme: "light" | "dark"
  approvalActive?: boolean
  onIntent?: (intent: ComponentIntent) => void
}) {
  return sections.map((section) => (
    <LiveComponent
      key={`${section.component}:${section.componentDigest}`}
      section={section}
      theme={theme}
      approvalActive={approvalActive}
      onIntent={onIntent}
      componentKind="stage"
      scope={{ projectId: run.projectId, checkoutId: run.checkoutId }}
      runId={run.runId}
    />
  ))
}

/** `done · approved by you`; a stage not reached yet says what it is for. */
function metaOf(
  attempt: StageAttemptRecord | undefined,
  waiting: boolean,
  about: string,
  idle: boolean,
): string {
  if (!attempt) return about
  const decided = settledGates(attempt).map(decisionWords).at(-1)
  return metaLine(waiting ? "waits for you" : statusWords(attempt, idle), decided, undefined)
}

export function OwnStagePage({
  componentSections,
  theme,
  approvalActive,
  onIntent,
  ...props
}: StagePageProps & {
  componentSections: readonly ComponentSectionView[]
  theme: "light" | "dark"
  approvalActive?: boolean
  onIntent?: (intent: ComponentIntent) => void
}): ReactElement {
  const { run, stage, attempt } = props
  const waiting = attempt != null && stageGateHold(run)?.attempt.attemptId === attempt.attemptId
  const about = stage.description ?? stage.outputs ?? "not reached yet"
  const over = attempt?.endedAt != null
  const drafts = run.pinnedSpec.kind === "review" ? parseDrafts(attempt?.output ?? "") : null
  const empty =
    attempt !== undefined && !attempt.output && componentSections.length === 0 && !waiting
  return (
    <StageShell
      {...props}
      testId="factory-stage-generic"
      meta={metaOf(attempt, waiting, about, props.idle === true)}
    >
      <StageComponents
        sections={componentSections}
        run={run}
        theme={theme}
        approvalActive={approvalActive}
        onIntent={onIntent}
      />
      <StageOutput attempt={attempt}>
        {drafts ? <ReviewDrafts task={props.task} drafts={drafts} api={props.api} /> : undefined}
      </StageOutput>
      {empty ? (
        <p className="fs-quiet">
          {attempt.error ?? (over ? "This stage wrote nothing down." : (stage.outputs ?? about))}
        </p>
      ) : null}
    </StageShell>
  )
}
