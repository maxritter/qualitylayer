import { openCount } from "../core/items.ts"
import type { Stage } from "../core/task/stages.ts"
import type { TaskDetail } from "./api.ts"
import { type AgentInfo, personVerify } from "./model-core.ts"
import type { NextStep } from "./model-step.ts"
import { runningRow } from "./model-step-runs.ts"
import { environmentBlockedChecks } from "./model-views.ts"

function runningSlices(task: TaskDetail): number[] {
  const reported = task.timeline?.builder?.task ?? null
  return reported === null
    ? []
    : (task.timeline?.slices ?? [])
        .filter((s) => s.tasks.some((t) => t.id === reported && !t.checked))
        .map((s) => s.n)
}

function slicesWords(slices: number[], capital = false): string {
  const list =
    slices.length <= 1
      ? String(slices[0] ?? "")
      : `${slices.slice(0, -1).join(", ")} and ${slices.at(-1)}`
  return `${capital ? "Step" : "step"}${slices.length === 1 ? "" : "s"} ${list}`
}

function implementRunningStep(task: TaskDetail, now: number, base: NextStep): NextStep {
  const built = runningSlices(task)
  const runs =
    built.length === 0
      ? "The build is under way"
      : built.length === 1
        ? `Step ${built[0]} runs`
        : `${slicesWords(built, true)} run side by side`
  const picked = (task.comments ?? [])
    .filter(
      (c) =>
        c.build !== undefined &&
        c.pickedAfter !== undefined &&
        now - (c.pickedAt ?? c.created) < 30 * 60_000,
    )
    .at(-1)
  return {
    ...base,
    title: "Agents are building",
    text:
      picked !== undefined
        ? `${runs}; your feedback was picked up after ${picked.pickedAfter}.`
        : `${runs}. Nothing needs you.`,
    progress: null,
  }
}

function verifyStageStep(task: TaskDetail, agent: AgentInfo, base: NextStep): NextStep {
  const failed = task.checklist?.failed ?? 0
  if (environmentBlockedChecks(task.checklist)) {
    return {
      ...base,
      title: "Waiting for the environment",
      text: "After the environment works, a fresh judge can re-check the blocked scenarios without another full run.",
      secondary: null,
    }
  }
  if (failed > 0 && (task.checklist?.rounds ?? 0) > 0) {
    return {
      ...base,
      title: `Fixing ${failed} failed ${failed === 1 ? "check" : "checks"}`,
      text: `The agent writes a failing test and fixes the code, then checks ${failed === 1 ? "this point" : "these points"} and what the fix touched.`,
      secondary: null,
    }
  }
  if (task.quality.some((r) => r.state === "fixing")) {
    return {
      ...base,
      title: `${agent.name} fixes what the Security review found`,
      text: "Each finding is fixed test first before the checks start. It goes on by itself.",
      secondary: null,
    }
  }
  if (task.quality.some((r) => r.state === "running" || r.state === "waiting")) {
    return {
      ...base,
      title: "Before checking · Security review",
      text: "An agent reads the finished change for what an attacker could use before the checks start. Nothing needs you yet.",
      secondary: null,
    }
  }
  const reviewed = task.quality.some((r) => r.step === "security" && r.state === "done")
  return {
    ...base,
    title: "Agents are checking",
    text: reviewed
      ? "The change crosses a trust boundary, so a security review ran first."
      : "Checks and review cover every point. Nothing needs you yet.",
    secondary: null,
  }
}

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
  if (task.stage === "verify") return verifyStageStep(task, agent, base)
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
