import { FLOW_STEPS } from "../core/flow.ts"
import type { Item } from "../core/items.ts"
import type { TaskDetail } from "./api.ts"
import { positionOf, stepIndex, stepLabel, stepPhase, viewedStep } from "./model-core.ts"
import { needsYou } from "./model-lists.ts"
import { baseStep } from "./model-step-base.ts"
import {
  type Advice,
  adviceOf,
  approvalLockReason,
  type RunningRow,
  reviewLine,
  reviewRows,
  runningRow,
  runView,
} from "./model-step-runs.ts"
import { defaultDoc } from "./model-views.ts"

export { type Advice, adviceOf, approvalLockReason, type RunningRow, runView }

export type NextAction =
  | { kind: "approve"; label: string; disabled?: boolean; title?: string }
  | { kind: "changes"; label: string; disabled: boolean }
  | { kind: "comment"; label: string }
  | { kind: "open"; label: string; view: string }
  | { kind: "copy"; label: string; text: string; note: string }
  | { kind: "diff"; label: string }
  | { kind: "archive"; label: string }

export type NextStep = {
  tone: "you" | "agent" | "done" | "bad" | "quiet"
  title: string
  text: string
  fact?: string
  note?: string
  primary: NextAction | null
  secondary: NextAction | null
  command: string | null
  progress: number | null
  lines?: string[]
  runs?: RunningRow[]
  advice?: Advice[]
  resume?: { command: string; where: string }
  elsewhere?: { link: string; view: string }
  starting?: true
}

function revisionSettledLine(
  items: readonly Item[],
  settled: readonly Item[],
  decided: Item | undefined,
): string | undefined {
  const kept: string[] = []
  if (settled.some((item) => item.kind === "mockup")) kept.push("the mockup")
  const engineering = settled.filter(
    (item) => item.kind === "decision" && item.kindLabel.startsWith("Engineering"),
  ).length
  if (engineering > 0)
    kept.push(
      engineering === 1 ? "the engineering decision" : `${engineering} engineering decisions`,
    )
  if (decided !== undefined) kept.push(`the agent's ${decided.count ?? 0} decisions`)
  const extra = settled.find((item) => item.kind === "extra-review")
  if (extra !== undefined)
    kept.push(extra.what.startsWith("None") ? "no extra review" : "the extra review")
  if (settled.some((item) => item.kind === "done")) kept.push("how we prove it")
  if (
    items.some((item) => item.state === "settled" && item.kindLabel.startsWith("Decided with you"))
  )
    kept.push("what you decided with the agent")
  return kept.length > 0 ? `Kept from your first review: ${kept.join(", ")}.` : undefined
}

export function settledLineFor(
  items: readonly Item[],
  revision: boolean,
  decision: "approved" | "changes" = "approved",
): string | undefined {
  const settled = items.filter(
    (item) =>
      item.state === "settled" &&
      (item.settledAt !== undefined || (revision && item.kind === "decision")),
  )
  if (settled.length === 0) return undefined
  const decided = settled.find((item) => item.kind === "decided")
  if (revision) return revisionSettledLine(items, settled, decided)
  const at = Math.max(...settled.map((item) => item.settledAt ?? 0))
  const time = new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
  const counted = settled.filter((item) => !item.kindLabel.startsWith("Decided with you"))
  return [
    decision === "changes" ? `You sent changes at ${time}` : `Approved by you at ${time}`,
    `${counted.length} ${counted.length === 1 ? "item" : "items"} settled`,
    ...(decided !== undefined ? [`the agent's ${decided.count ?? 0} decisions kept`] : []),
  ].join(" · ")
}

export function stepLineFor(
  task: TaskDetail,
  view: string,
  drafts: number,
  now = Date.now(),
  changesAsked = 0,
): NextStep {
  const phase = stepPhase(task, view)
  const viewed = viewedStep(view)
  const quiet: NextStep = {
    tone: "quiet",
    title: "",
    text: "",
    primary: null,
    secondary: null,
    command: null,
    progress: null,
  }
  if (phase === "now" || viewed === null) return nextStep(task, view, drafts, now, changesAsked)
  if (phase === "future") {
    return { ...quiet, title: "Not started", text: FLOW_STEPS[stepIndex(viewed)]?.caption ?? "" }
  }
  const at = positionOf(task)
  const where = task.stage === "shipped" ? "Verify" : stepLabel(FLOW_STEPS[at]?.id ?? viewed)
  return {
    ...quiet,
    tone: "done",
    title: `${stepLabel(viewed)} is done`,
    text:
      task.stage === "shipped"
        ? "The task shipped."
        : needsYou(task, now)
          ? `${where} waits for you.`
          : `The task is on ${where} now.`,
    elsewhere: { link: `Go to ${where}`, view: defaultDoc(task) },
  }
}

export function nextStep(
  task: TaskDetail,
  view: string,
  drafts: number,
  now = Date.now(),
  changesAsked = 0,
): NextStep {
  const advice = adviceOf(task, now)
  let step = baseStep(task, view, drafts, now, changesAsked)
  const reviews = reviewRows(task)
  const locked = task.gate?.locked ?? null
  if (step.primary?.kind === "approve" && locked !== null && locked !== "") {
    step = {
      ...step,
      primary: { ...step.primary, disabled: true, title: approvalLockReason(task) ?? locked },
    }
  }
  if (reviews.length > 0) {
    step = {
      ...step,
      lines: [
        ...(step.lines ?? []),
        ...reviews
          .filter((r) => r.state !== "running" && !(r.id === "review-plan" && r.state === "done"))
          .map((r) => reviewLine(r, now)),
      ],
      runs: [
        ...(step.runs ?? []),
        ...reviews
          .filter((r) => r.state === "running")
          .map((r) => runningRow(r, r.label ?? "Review")),
      ],
    }
  }
  return advice.length > 0 ? { ...step, advice } : step
}
