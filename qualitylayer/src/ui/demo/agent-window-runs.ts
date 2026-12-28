// Synthetic RunWindow builders and initial run state for the demo (agent-window.ts).

import type { ViewerState } from "../../core/run/protocol.ts"
import type { RunWindow } from "../run-context.tsx"
import { demoApproval } from "./approval.ts"
import { demoSessionModel } from "./conversation.ts"
import { DEMO_TASK_ID } from "./identity.ts"
import { nativeAgentFrom } from "./route.ts"

const RUN_DEMO_MOMENTS = [
  "starting",
  "asking",
  "plan-ready",
  "plan-asking",
  "artifact-working",
  "folded",
  "running",
  "settings",
  "waiting",
  "menu",
  "watching",
  "stopped",
  "other",
  "truncated",
  "error",
  "renderer-error",
  "attention",
] as const

export type RunDemoMoment = (typeof RUN_DEMO_MOMENTS)[number]

export function runMomentFrom(search: string): RunDemoMoment | undefined {
  const moment = new URLSearchParams(search).get("run")
  return RUN_DEMO_MOMENTS.find((entry) => entry === moment)
}

export const authority = (generation: number, watching: boolean): ViewerState => ({
  type: "viewer-state",
  generation,
  controller: !watching,
  canType: !watching,
  canStop: true,
  canResize: !watching,
  canTakeControl: !watching,
  ...(!watching ? { pickerProof: "a".repeat(64) } : {}),
})

const CLAUDE_MOMENTS = new Set<RunDemoMoment>([
  "plan-ready",
  "plan-asking",
  "artifact-working",
  "asking",
  "menu",
])

function demoPurpose(
  moment: RunDemoMoment,
  task: string,
  galleryArtifact: boolean,
): RunWindow["purpose"] {
  if (moment !== "artifact-working") return { kind: "task", task }
  return {
    kind: "artifact",
    scope: "task",
    id: task,
    file: galleryArtifact ? "artifacts/queue-console.html" : "artifacts/queue-routing.html",
    revision: galleryArtifact ? "illustrative-queue-console" : "illustrative-queue-routing",
    request: galleryArtifact
      ? "Draw the queue migration console before we build it."
      : "Refine the queue-routing console.",
  }
}

function demoTitle(moment: RunDemoMoment, galleryArtifact: boolean): string {
  if (moment === "artifact-working") return galleryArtifact ? "Queue migration" : "Queue routing"
  return moment === "plan-asking" ? "Reliable webhook delivery" : "Usage-based billing"
}

function demoStatus(moment: RunDemoMoment): RunWindow["status"] {
  if (moment === "starting" || moment === "asking") return "starting"
  return moment === "stopped" ? "stopped" : "running"
}

const nativeOf = (claude: boolean) => (claude ? "claude-code" : "codex")

export function demoRun(moment: RunDemoMoment, task = DEMO_TASK_ID): RunWindow {
  const galleryArtifact =
    typeof location !== "undefined" &&
    new URLSearchParams(location.search).get("gallery") === "artifact"
  const watching = moment === "watching"
  const claude = CLAUDE_MOMENTS.has(moment)
  const starting = moment === "starting" || moment === "asking"
  return {
    id: "synthetic-run",
    agent: moment === "other" ? "other" : nativeOf(claude),
    cwd: "~/code/qualitylayer-demo",
    purpose: demoPurpose(moment, task, galleryArtifact),
    task,
    title: demoTitle(moment, galleryArtifact),
    generation: 1,
    status: demoStatus(moment),
    startedAt: "2026-10-12T12:00:00Z",
    updatedAt: "2026-10-12T12:00:00Z",
    idempotencyKey: "synthetic-demo",
    startPhase: "ready",
    nativeSession: "synthetic-session",
    resumeLine: claude ? "claude --resume synthetic-session" : "codex resume synthetic-session",
    settings: {
      perm: "fewer",
      typeFrom: "keyPaired",
      onQuit: "keep",
      model: claude ? "opus" : "gpt-6.3-astra",
      effort: "high",
    },
    viewer: authority(1, watching),
    canConfigure: !watching,
    canResume: !watching,
    canRestart: false,
    settingsOpen: moment === "settings",
    firstPromptAt: starting ? undefined : "2026-10-12T12:00:01Z",
    ...(moment === "asking" ? { startupPrompt: "trust" as const } : {}),
    ...(moment === "menu" ? { terminalPrompt: "menu" as const } : {}),
    attention: moment === "waiting" ? "waiting" : moment === "attention" ? "attention" : "clear",
    ...(moment === "waiting" ? { pendingApproval: demoApproval(nativeOf(claude)) } : {}),
    truncated: moment === "truncated",
    error: moment === "error" ? "The agent's window disconnected." : undefined,
    request: moment === "other" ? "Build the synthetic demonstration" : undefined,
    facts: `${claude ? "Opus 5.6" : "GPT-6.3 Astra"} · High effort · Fewer prompts · This checkout · session synthetic-session`,
  }
}

export function backgroundRuns(): RunWindow[] {
  const agents = ["codex", "claude-code", "codex", "claude-code"] as const
  return agents.map((agent, index) => ({
    id: `background-${index + 1}`,
    agent,
    cwd: "~/code/qualitylayer-demo",
    purpose: { kind: "terminal" as const },
    generation: 1,
    status: "running" as const,
    startedAt: "2026-10-12T12:00:00Z",
    updatedAt: "2026-10-12T12:00:00Z",
    idempotencyKey: `synthetic-background-${index + 1}`,
    startPhase: "ready" as const,
    title: "billing",
    resumeLine: "",
    viewer: authority(1, true),
    attention: "clear" as const,
  }))
}

function queuedChange(generation: number, nativeSession: string | undefined, failed: boolean) {
  return {
    id: "illustrative-settings",
    generation,
    nativeSession: nativeSession ?? "illustrative-session",
    requestedAt: "2026-10-12T12:05:00Z",
    requestedStatus: "running" as const,
    authorityProof: "illustrative",
    settings: { effort: "medium" },
    ...(failed
      ? { error: "The session stopped before this change; apply again when you want to resume" }
      : { waiting: "turn" as const }),
  }
}

function applyNativeAgentOverride(run: RunWindow, search: string): RunWindow {
  const agent = nativeAgentFrom(search)
  if (!agent) return run
  const model = demoSessionModel(agent)
  const prefix =
    agent === "claude-code"
      ? "claude --resume"
      : agent === "codex"
        ? "codex resume"
        : `${agent} --session`
  return {
    ...run,
    agent,
    ...(run.settings
      ? { settings: { ...run.settings, model, effort: agent === "cursor" ? undefined : "high" } }
      : {}),
    facts: `${model} · High effort · This checkout · session synthetic-session`,
    resumeLine: `${prefix} synthetic-session`,
  }
}

export function buildInitialRuns(
  initial: RunDemoMoment | undefined,
  task: string,
  sessionSettings: string | null,
): RunWindow[] {
  if (!initial) return backgroundRuns()
  const demo = demoRun(initial, task)
  const withSettings: RunWindow = {
    ...demo,
    ...(sessionSettings === "ready" ? { canRestart: true, canChangePermission: true } : {}),
    ...(sessionSettings === "pending" || sessionSettings === "failed"
      ? {
          pendingSettings: queuedChange(
            demo.generation,
            demo.nativeSession,
            sessionSettings === "failed",
          ),
        }
      : {}),
  }
  const search = typeof location === "undefined" ? "" : location.search
  return [applyNativeAgentOverride(withSettings, search)]
}
