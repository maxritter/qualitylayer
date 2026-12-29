// What a factory says of one of its own stages, as the rows of its card: what it has to deliver, who works
// on it, what checks it, whether it waits for the person and what comes next. Read from the pinned
// factory and the run's records, for a built-in, a repository's and a personal factory alike. Pure.

import {
  ArrowRightIcon,
  BadgeCheckIcon,
  BotIcon,
  type LucideIcon,
  PencilLineIcon,
  TargetIcon,
} from "lucide-react"
import { agentName } from "../../../core/live/liveness.ts"
import type {
  DeterministicEdgeFact,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../../factory-contracts.ts"
import { surfaceIcon } from "../../factory/factory-icons.ts"
import { runsWithoutAgent, stageRunner } from "../../factory/factory-words.ts"
import { waitsForPerson } from "../../new-task-factory.ts"
import type { FactoryPlace } from "../progress/place.ts"

export type StageFact = {
  key: string
  icon: LucideIcon
  label: string
  words: string
  /** The agent whose mark stands before the words. */
  agent?: string
  /** What stands at the right end: a role, how a check ended. */
  end?: string
}

/** The ways out of a stage that do not lead on. */
const BACK: ReadonlySet<DeterministicEdgeFact> = new Set<DeterministicEdgeFact>([
  "gate.changes-requested",
  "suite.failed",
  "suite.incomplete",
  "reviews.blocking",
  "publish.declined",
])

type Stages = ResolvedFactoryRun["pinnedSpec"]["blueprint"]["stages"]

function stageAfter(stages: Stages, { to }: FactoryStageDef): FactoryStageDef | undefined {
  const on = to.find(({ fact }) => fact === undefined || !BACK.has(fact))
  return on && Object.hasOwn(stages, on.stage) ? stages[on.stage] : undefined
}

/** The checks and reviews right behind a stage, and the stage the change goes to after them. */
function whatFollows(stages: Stages, stage: FactoryStageDef) {
  const checks: FactoryStageDef[] = []
  let next = stageAfter(stages, stage)
  while (
    next &&
    (next.surface === "checks" || next.surface === "reviews") &&
    !checks.includes(next)
  ) {
    checks.push(next)
    next = stageAfter(stages, next)
  }
  return { checks, next }
}

/** How a check ended for this round of the stage; nothing while it has not. */
function endedWords(
  attempts: readonly StageAttemptRecord[],
  after: StageAttemptRecord | undefined,
  check: FactoryStageDef,
): string {
  const from = after === undefined ? -1 : attempts.indexOf(after)
  if (from < 0) return ""
  const status = attempts.slice(from + 1).find(({ stageId }) => stageId === check.id)?.status
  return status === "passed" || status === "failed" ? status : ""
}

/** The agent at work or bound to the stage; null where no agent runs it or none is known. */
export function stageAgent({ run, stage, attempt }: FactoryPlace): string | null {
  if (runsWithoutAgent(stage)) return null
  const bound = run.bindings?.[attempt?.workerId ?? stage.worker]?.resolvedAgent
  return attempt?.resolvedAgent ?? bound ?? null
}

function workerFact(place: FactoryPlace): StageFact {
  const role = stageRunner(place.stage, place.run.pinnedSpec.workers)
  const agent = stageAgent(place)
  const shown = { key: "worker", icon: BotIcon, label: "Worker" }
  return agent === null
    ? { ...shown, words: role }
    : { ...shown, words: agentName(agent), agent, end: role }
}

function approvalFact({ run, stage }: FactoryPlace): StageFact {
  const gate = stage.gates[stage.gateOrder[0] ?? ""]
  const asked = gate && !run.pinnedSpec.background
  const off = gate?.kind === "approve" && !waitsForPerson(gate, (key) => run.parameters[key]?.value)
  return {
    key: "approval",
    icon: BadgeCheckIcon,
    label: "Your approval",
    words: !asked ? "Not needed" : off ? "Switched off" : gate.prompt,
  }
}

function checkFacts(place: FactoryPlace, checks: readonly FactoryStageDef[]): StageFact[] {
  const { run, stage, attempt } = place
  const suite = stage.suite ? run.pinnedSpec.suites[stage.suite] : undefined
  const own: StageFact[] = suite
    ? [
        {
          key: "suite",
          icon: surfaceIcon("checks"),
          label: "Checked by",
          words: suite.label ?? suite.id,
        },
      ]
    : []
  return [
    ...own,
    ...checks.map((check) => ({
      key: `check-${check.id}`,
      icon: surfaceIcon(check.surface),
      label: check.surface === "reviews" ? "Reviewed by" : "Checked by",
      words: check.displayName,
      end: endedWords(run.attempts, attempt, check),
    })),
  ]
}

/**
 * The rows of a stage. What it has to deliver is a promise: it goes once the result stands above it. Who
 * worked, the approval and the way on are said by the card's heading, the header and the tabs then.
 */
export function stageFacts(
  place: FactoryPlace,
  state: "ahead" | "waits" | "over",
  written: boolean,
): StageFact[] {
  const { run, stage } = place
  const { checks, next } = whatFollows(run.pinnedSpec.blueprint.stages, stage)
  const line = (key: string, icon: LucideIcon, label: string, words: string | undefined) =>
    words ? [{ key, icon, label, words }] : []
  const nextLabel = state === "waits" ? "After your approval" : "Next"
  return [
    ...(written ? [] : line("does", PencilLineIcon, "Work", stage.description)),
    ...(written ? [] : line("delivers", TargetIcon, "To deliver", stage.outputs)),
    ...(state === "ahead" ? [workerFact(place)] : []),
    ...checkFacts(place, checks),
    ...(state === "ahead" ? [approvalFact(place)] : []),
    ...(state === "over" ? [] : line("next", ArrowRightIcon, nextLabel, next?.displayName)),
  ]
}
