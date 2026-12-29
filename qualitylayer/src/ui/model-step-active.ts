import { openCount } from "../core/items.ts"
import type { Stage } from "../core/task/stages.ts"
import type { TaskDetail } from "./api.ts"
import { type AgentInfo, personVerify } from "./model-core.ts"
import type { NextStep } from "./model-step.ts"
import { runningRow } from "./model-step-runs.ts"

const RECENT_MS = 30 * 60_000

function implementRunningStep(task: TaskDetail, now: number, base: NextStep): NextStep {
  const picked = (task.comments ?? []).some(
    (c) => c.pickedAfter !== undefined && now - (c.pickedAt ?? c.created) < RECENT_MS,
  )
  return {
    ...base,
    title: "Agents are building",
    text: `${picked ? "Your feedback was picked up." : "The build is under way."} Nothing needs you.`,
    progress: null,
  }
}

const verifyStageStep = (base: NextStep): NextStep => ({
  ...base,
  title: "Agents are checking",
  text: "Checks and review cover every point. Nothing needs you yet.",
  secondary: null,
})

function planHelpersRunningStep(task: TaskDetail, base: NextStep): NextStep | null {
  const helpers = (task.helpers ?? []).filter((h) => h.kind !== "review")
  const atWork = helpers.filter((h) => h.state !== "done").length
  if (atWork === 0) return null
  return {
    ...base,
    title:
      atWork === 1
        ? "An agent that did not write it is reading the code"
        : `${atWork} agents that did not write it are reading the code`,
    text: "Each answers questions about the code as it is, with the files it read.",
    runs: helpers.map((h, i) =>
      runningRow(h, helpers.length > 1 ? `Agent ${i + 1}` : "Agent", h.line ?? "Starting…"),
    ),
  }
}

export function activeRunningStep(
  task: TaskDetail,
  agent: AgentInfo,
  now: number,
  base: NextStep,
): NextStep {
  const waiting = task.session?.state === "waiting"
  if (personVerify(task)) {
    const waitingItems = openCount(task.items ?? [], "verify")
    return {
      ...base,
      tone: "you",
      title: "Waits for your review",
      text:
        waitingItems > 0
          ? `${waitingItems} ${waitingItems === 1 ? "item needs" : "items need"} you before it ships.`
          : "Read the change and decide.",
    }
  }
  if (task.stage === "implement") return implementRunningStep(task, now, base)
  if (task.stage === "plan" && !waiting) {
    const helpersStep = planHelpersRunningStep(task, base)
    if (helpersStep !== null) return helpersStep
  }
  if (task.stage === "verify") return verifyStageStep(base)
  const words: Partial<Record<Stage, [string, string]>> = {
    plan: [
      waiting ? `${agent.name} is waiting for your answer` : `${agent.name} is writing the Plan`,
      task.type === "bugfix"
        ? "Reproduction first, then the cause and the fix. Another agent reads it before your review."
        : "What you want, what done means, the decisions and the checks that prove them. Another agent reads it before your review.",
    ],
  }
  const [title, text] = words[task.stage] ?? [
    `${agent.name} is working`,
    "Its progress shows here as it goes.",
  ]
  return { ...base, tone: waiting ? "you" : "agent", title, text }
}
