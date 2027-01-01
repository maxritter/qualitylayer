// The third line of a detailed task row: the current step's mark (Home's and the header's), the factory
// when it is not Standard, the branch as its mark, the pull request with the state of its checks, and the agent's mark at the end. The branch's
// name is its tooltip, and shows beside the mark only when the sidebar is wide enough for it.

import { cn } from "cn"
import {
  CircleCheckIcon,
  CircleXIcon,
  FactoryIcon,
  GitBranchIcon,
  GitPullRequestIcon,
  ScanEyeIcon,
} from "lucide-react"
import type { FlowStepId } from "../../core/flow.ts"
import { agentName } from "../../core/live/liveness.ts"
import type { RowTone } from "../home-rows.ts"
import { AgentMark } from "../kit/marks/index.ts"
import type { PrFacts, RowFacts } from "./row-facts.ts"
import { StepMark } from "./StepMark.tsx"
import "./rows.css"

function PrChip({ pr }: { pr: PrFacts }) {
  return (
    <span
      className={cn("tm-pr", pr.state)}
      title={pr.title}
      role="img"
      aria-label={pr.title}
      data-testid="task-item-pr"
    >
      <GitPullRequestIcon className="size-3" aria-hidden="true" />#{pr.number}
      {pr.state === "pass" ? <CircleCheckIcon className="size-[11px]" aria-hidden="true" /> : null}
      {pr.state === "fail" ? <CircleXIcon className="size-[11px]" aria-hidden="true" /> : null}
      {pr.state === "run" ? <i className="tm-dot" aria-hidden="true" /> : null}
    </span>
  )
}

/** Where a task stands in the three steps: its step (none once shipped), and whose move it is. */
export type RowStrip = {
  step: FlowStepId | null
  tone: RowTone
  label: string
  /** The stage another factory ended with, in Verify's place. */
  name?: string
}

const TONE_WORD: Record<RowTone, string> = {
  you: "needs you",
  work: "agent working",
  quiet: "quiet",
  stop: "stopped",
  wait: "waiting",
  done: "done",
}

/** The current step's ring and name, in its states; a shipped task wears Verify's, full and checked. */
function StepOf({ strip }: { strip: RowStrip }) {
  const tone = strip.step === null ? "done" : strip.tone
  return (
    <span className="tm-step" data-testid="task-item-step">
      <StepMark
        step={strip.step ?? "verify"}
        tone={tone}
        size="sm"
        named={strip.step === null ? (strip.name ?? true) : strip.label}
        label={`${strip.label}, ${TONE_WORD[tone]}`}
      />
    </span>
  )
}

export function RowMeta({
  facts,
  stage,
  strip,
  factory,
}: {
  facts: RowFacts
  /** The step as a word, for a task the strip cannot draw (a chat, an archived or handed-back task). */
  stage?: string
  strip?: RowStrip
  /** The factory the task runs on, when it is not Standard. */
  factory?: string
}) {
  return (
    <span className="tmeta" data-testid="task-item-meta">
      {strip !== undefined ? <StepOf strip={strip} /> : null}
      {stage !== undefined ? (
        <span className="tm-stage" data-testid="task-item-stage">
          {/* A review wears its own icon, as on Home and in the header (App Model: task.review). */}
          {stage === "Review" ? <ScanEyeIcon aria-hidden="true" /> : null}
          {stage}
        </span>
      ) : null}
      {factory !== undefined ? (
        <span className="tm-fac" title={`Factory: ${factory}`} data-testid="task-item-factory">
          <FactoryIcon className="size-3 flex-none" aria-hidden="true" />
          <span>{factory}</span>
        </span>
      ) : null}
      {facts.branch !== null ? (
        <span
          className="tm-br"
          title={`Branch ${facts.branch}`}
          role="img"
          aria-label={`Branch ${facts.branch}`}
          data-testid="task-item-branch"
        >
          <GitBranchIcon className="size-3 flex-none" aria-hidden="true" />
          <span aria-hidden="true">{facts.branch}</span>
        </span>
      ) : null}
      {facts.pr !== null ? <PrChip pr={facts.pr} /> : null}
      {facts.agent !== null ? (
        <AgentMark
          agent={facts.agent}
          size={12}
          title={agentName(facts.agent)}
          className="tm-agent"
        />
      ) : null}
    </span>
  )
}
