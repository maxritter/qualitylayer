// Control and start helpers for the demo run adapter (agent-window.ts).

import type { RunControlRequest, RunStart, RunWindow } from "../run-context.tsx"
import { authority, demoRun } from "./agent-window-runs.ts"

function assertControlAllowed(run: RunWindow, action: RunControlRequest["action"]): void {
  const viewer = run.viewer
  const allowed =
    action === "stop"
      ? viewer?.canStop
      : action === "take-control"
        ? viewer?.canTakeControl
        : action === "resume"
          ? run.canResume
          : viewer?.canType
  if (!allowed) throw new Error("This browser can only watch this window.")
}

function buildPendingSettings(run: RunWindow, request: RunControlRequest): RunWindow {
  return {
    ...run,
    pendingSettings: {
      id: "illustrative-settings",
      generation: run.generation,
      nativeSession: run.nativeSession ?? "illustrative-session",
      requestedAt: new Date().toISOString(),
      requestedStatus: "running",
      authorityProof: "illustrative",
      waiting: "turn",
      settings: request.settings ?? {},
      ...(request.confirmBypass ? { confirmBypass: true } : {}),
    },
  }
}

function restartOrResume(
  run: RunWindow,
  request: RunControlRequest,
  settingsReady: boolean,
  restart: boolean,
): RunWindow {
  if (restart && !run.canRestart)
    throw new Error("The turn has not ended. Stop it, then choose Continue here.")
  return {
    ...run,
    generation: run.generation + 1,
    status: restart && settingsReady ? "running" : "starting",
    settings: { ...run.settings, ...request.settings } as RunWindow["settings"],
    ...(restart ? { pendingSettings: undefined } : {}),
    firstPromptAt: restart && settingsReady ? run.firstPromptAt : undefined,
    viewer: authority(run.generation + 1, false),
  }
}

type ControlHandler = (
  run: RunWindow,
  request: RunControlRequest,
  settingsReady: boolean,
) => RunWindow

const CONTROL_HANDLERS: Record<RunControlRequest["action"], ControlHandler> = {
  configure: (run, request, settingsReady) =>
    run.canRestart || run.status === "stopped" || run.status === "failed"
      ? restartOrResume(run, request, settingsReady, run.status === "running")
      : buildPendingSettings(run, request),
  stop: (run) => ({ ...run, status: "stopped", attention: "clear" }),
  move: (run) => ({ ...run, status: "stopped", attention: "clear" }),
  interrupt: (run) => ({ ...run, canRestart: false, attention: "clear" }),
  "take-control": (run) => ({ ...run, viewer: authority(run.generation, false) }),
  "send-request": (run) => {
    if (run.requestSent) throw new Error("The request was already sent.")
    return { ...run, requestSent: true }
  },
  restart: (run, request, settingsReady) => restartOrResume(run, request, settingsReady, true),
  resume: (run, request, settingsReady) => restartOrResume(run, request, settingsReady, false),
}

export function applyRunControl(
  run: RunWindow | undefined,
  request: RunControlRequest,
  settingsReady: boolean,
): RunWindow {
  if (!run || run.generation !== request.generation)
    throw new Error("This agent window has changed. Open it again.")
  assertControlAllowed(run, request.action)
  return CONTROL_HANDLERS[request.action](run, request, settingsReady)
}

function startedTitle(purpose: RunStart["purpose"], fallback: string): string {
  if (purpose.kind === "new-task") return purpose.title ?? purpose.request
  if (purpose.kind === "factory") return purpose.factory
  if (purpose.kind === "terminal") return purpose.shell ? "zsh" : "payments"
  return fallback
}

export function buildStartedRun(
  request: RunStart,
  task: string,
  allocateTask?: (request: RunStart) => string,
): RunWindow {
  const allocated =
    request.allocateTask && request.purpose.kind === "new-task"
      ? allocateTask?.(request)
      : undefined
  const run = demoRun(
    request.agent === "other" ? "other" : "starting",
    request.purpose.kind === "task" ? request.purpose.task : task,
  )
  const isTerminal = request.purpose.kind === "terminal"
  const facts = [
    request.settings?.model,
    request.settings?.effort ? `${request.settings.effort} effort` : undefined,
    (request.settings?.perm ?? "own") === "own" ? "Your agent's own settings" : undefined,
    isTerminal ? "This checkout" : "Your checkout",
  ]
    .filter(Boolean)
    .join(" · ")
  return {
    ...run,
    id: `synthetic-${request.idempotencyKey}`,
    agent: request.agent,
    purpose: request.purpose,
    ...(isTerminal ? { request: undefined, requestSent: undefined } : {}),
    task: request.purpose.kind === "task" ? request.purpose.task : allocated,
    ...(request.purpose.kind === "factory"
      ? { nativeSession: `factory-${request.idempotencyKey}` }
      : {}),
    ...(allocated ? { allocatedTask: true } : {}),
    cwd: request.cwd ?? run.cwd,
    idempotencyKey: request.idempotencyKey,
    title: startedTitle(request.purpose, run.title),
    settings: {
      ...run.settings,
      model: undefined,
      effort: undefined,
      perm: "own",
      ...request.settings,
    } as RunWindow["settings"],
    facts,
    status: "running",
    startPhase: "ready",
    firstPromptAt: isTerminal || request.agent === "other" ? undefined : new Date().toISOString(),
    // The request was typed into the agent as its first prompt, as the App's server records it, so
    // words staged with a place (point and ask on an artifact) move into its conversation.
    ...(isTerminal || request.agent === "other"
      ? {}
      : { lastPrompt: { generation: run.generation, sequence: 1 } }),
  }
}
