import "../../../src/ui/brand/palette.css"
import "../../../src/ui/kit/kit.css"
import "../../../src/ui/shell/shell.css"
import { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import type { ShellSnapshot } from "../../../src/interaction/contracts.ts"
import { type RunIntent, stoppedSentence } from "../../../src/core/run/contracts.ts"
import { STARTUP_PROMPT_LINES } from "../../../src/core/run/startup-prompt.ts"
import { RunIntentNote } from "../../../src/ui/agent-window/RunIntentNote.tsx"
import type { TaskDetail } from "../../../src/ui/api.ts"
import type { RunWindow } from "../../../src/ui/run-context.tsx"
import { StatusPanel } from "../../../src/ui/shell/StatusPanel.tsx"

declare global {
  interface Window {
    QL_PREVIEW_QUERY?: string
    QL_STATUS_RUNS?: RunWindow[]
  }
}

// ── Fixtures ────────────────────────────────────────────────────────────────────────────────
const params = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search)
const initialState = params.get("state") ?? "turn-ended"
const width = params.get("width") === "420" ? 420 : 350
const now = Date.UTC(2026, 9, 23, 12, 30)
const STATES = [
  ["turn-ended", "Turn ended · linked Codex lead"],
  ["no-lead", "Turn ended · no linked terminal"],
  ["working", "Working · linked terminal"],
  ["resumed", "New activity after last turn"],
  ["check", "Working · check running"],
  ["verify-idle", "Verify · no active turn"],
  ["verify-permission", "Verify · permission needed"],
  ["verify-refusal", "Verify · independent review could not start"],
  ["build-waiting", "Build session · waiting for Plan approval"],
  ["outline-build", "Build session · writing the task cards"],
  ["ready-to-implement", "Plan approved · implementation choice"],
  ["startup", "Native startup trust prompt"],
  ["permission", "Permission in agent"],
  ["quiet", "Quiet · process running"],
  ["stopped", "Stopped"],
  ["unknown", "Process unknown"],
  ["refusal", "Plan refusal · for the agent"],
  ["long-refusal", "Long full message · synthetic"],
  ["repeated-refusal", "Repeated refusal · needs you"],
  ["permission-refusal", "Permission + recorded refusal"],
  ["failed", "Other session failed"],
  ["empty", "No App sessions or helpers"],
  ["auto-paused", "Build window · stopped before the step was finished"],
  ["stopped-asked", "Build window · stopped as you asked"],
  ["stopped-answered", "Build window · answered and stopped"],
  ["stopped-error", "Build window · stopped on an error"],
  ["auto-paused-old", "Build window · pause recorded before 12.10"],
  ["intent-error", "Build window · real blocker"],
] as const

// The note the build window shows for a stopped build (production RunIntentNote). A build the guard
// gave up on is a calm note, also when an older record still carries the old words; a real
// blocker stays a red alert.
const blockedIntent = {
  version: 1,
  target: "human-review",
  driver: "hook",
  task: "isolated-status-task",
  nativeSession: "lead-session",
  armedAt: "2026-10-23T12:00:00Z",
  state: "blocked",
} as const satisfies RunIntent
const INTENT_NOTES: Record<string, RunIntent> = {
  "auto-paused": { ...blockedIntent, reason: stoppedSentence("claude-code", { kind: "unfinished" }) },
  "stopped-asked": {
    ...blockedIntent,
    state: "waiting",
    reason: stoppedSentence("claude-code", { kind: "asked" }),
  },
  "stopped-answered": {
    ...blockedIntent,
    state: "waiting",
    reason: stoppedSentence("claude-code", { kind: "answered" }),
  },
  "stopped-error": {
    ...blockedIntent,
    reason: stoppedSentence("claude-code", {
      kind: "error",
      words: "Invalid API key · Fix external API key",
    }),
  },
  "auto-paused-old": {
    ...blockedIntent,
    reason: "No recorded progress since the last continuation. Inspect the blocker before resuming.",
  },
  "intent-error": {
    ...blockedIntent,
    reason: "The task or native lead changed. Continuation was refused.",
  },
}

function scenario(state: string) {
  const verifying = state.startsWith("verify-")
  const ended = ["turn-ended", "resumed", "no-lead", "ready-to-implement", "verify-idle", "verify-refusal"].includes(state)
  const leadAgent = state === "turn-ended" ? "codex" : "claude-code"
  const activityAge =
    state === "resumed" ? 20_000 : state === "quiet" ? 960_000 : state === "check" ? 4_000 : 120_000
  const readyToImplement = state === "ready-to-implement"
  const startup = state === "startup"
  const buildWaiting = state === "build-waiting" || state === "outline-build"
  const stopped = state === "stopped"
  const permission = ["permission", "permission-refusal", "verify-permission"].includes(state)
  const unknown = state === "unknown"
  const quiet = state === "quiet"
  const showRefusal = [
    "turn-ended",
    "no-lead",
    "refusal",
    "long-refusal",
    "repeated-refusal",
    "permission-refusal",
  ].includes(state)
  const taskId = "isolated-status-task"
  const task = {
    id: taskId,
    slug: "isolated-status-task",
    title: "Free-form chat task outside the workflow",
    stage: ["refusal", "long-refusal", "repeated-refusal", "build-waiting"].includes(state)
      ? "plan"
      : state === "check" || verifying
        ? "verify"
        : startup ? "discuss" : "outline",
    gate: state === "build-waiting" ? { decision: "pending", target: "plan" } : null,
    buildWaiting: buildWaiting ? {agent:"codex",since:now - 180_000} : null,
    helpers: [],
    events: verifying ? [{ event: "stage", from: "implement", to: "verify", ts: now - 1_200_000 }] : [],
    ...(verifying ? {
      verifyActivity: {
        projectChecks: {
          at: now - 300_000,
          commands: ["npm run typecheck", "npm run lint", "npm test"].map(command => ({
            command, outcome: "failed", exit: 1,
          })),
        },
        ...(state === "verify-refusal" ? { judgeRefusal: { at: now - 120_000, reason: "The checkout cannot prove the recorded branch history." } } : {}),
      },
    } : {}),
    checkProgress:
      state === "check"
        ? [
            {
              check: "all",
              scope: "all",
              started: now - 11 * 60_000,
              command: "bun run test",
              i: 1,
              of: 3,
              files: { done: 142, total: 372 },
              passed: 1842,
              failed: 0,
              pid: 4242,
              heartbeat: now - 2_000,
              running: true,
            },
          ]
        : undefined,
    live: {
      refusal: showRefusal
        ? {
            lead: "Plan refused",
            words:
              state === "long-refusal"
                ? "Synthetic full-message fixture. The Plan contains a long explanation in its lead sections. Keep the agreed outcome, constraints and acceptance evidence readable, and move supporting implementation notes into the appropriate working sections. Preserve every required decision and boundary while shortening repeated explanation. Rerun the same validation before opening the Plan for approval. This is the complete synthetic message, including this final sentence."
                : "01-plan.md has 1250 words in its lead sections; above 1200 a reviewer stops…",
            count: state === "repeated-refusal" ? 2 : 1,
            errors: 1,
            at: now - 480_000,
            since: now - 480_000,
          }
        : null,
    },
  } as unknown as TaskDetail

  const signals = {
    agent: leadAgent,
    sessionId: "lead-session",
    session: "lead",
    process: stopped ? "gone" : unknown ? "unknown" : "alive",
    stoppedAt: stopped ? now - 120_000 : null,
    hook: {
      at: now - activityAge,
      event: ["turn-ended", "no-lead"].includes(state) ? "Stop" : "PostToolUse",
      words: ["turn-ended", "no-lead"].includes(state)
        ? "Its turn ended"
        : state === "check"
          ? "Running the project checks"
          : ["refusal", "long-refusal", "repeated-refusal"].includes(state)
            ? "Reading the Plan"
            : "Reading the task cards",
    },
    transcript: now - activityAge,
    cli: null,
    question: null,
    tool: state === "resumed" ? { at: now - 30_000, words: "Reading current source" } : null,
    agents: [],
    end: ended
      ? { at: now - 120_000, kind: "turn-end" }
      : permission
        ? { at: now - 60_000, kind: "permission" }
        : stopped
          ? { at: now - 120_000, kind: "session-end" }
          : null,
  } as const
  if (verifying) Object.assign(task.live ?? {}, { signals })
  const shell = {
    status: {
      agent: leadAgent,
      since: now - 1_200_000,
      state: stopped ? "stopped" : readyToImplement ? "step-done" : permission || startup ? "waits-for-you" : quiet ? "quiet" : "working",
      doing: readyToImplement ? "Plan approved · choose how to implement" : startup ? STARTUP_PROMPT_LINES.trust : permission
        ? "Waiting for permission in Claude Code"
        : state === "check"
          ? "checking the change"
          : "writing the task cards",
      lastActivity: now - activityAge,
      openItems: permission || readyToImplement || state === "build-waiting" ? 1 : 0,
      blocked: permission || startup,
      signals,
      resume: stopped || readyToImplement ? "/ql implement isolated-status-task" : null,
    },
    agents:
      state === "empty" || verifying
        ? []
        : [
            { id: "helper-active", parent: null, role: "outline", subject: "Reading the task cards", state: "running", started: now - 60_000, ended: null, doing: "Reading the task cards" },
            { id: "helper-finished", parent: null, role: "research", subject: "Native answer routes and existing conversation hooks", state: "done", started: now - 600_000, ended: now - 300_000, doing: null },
          ],
    signals,
    steps: [],
    nextForYou: null,
  } as unknown as ShellSnapshot

  window.QL_STATUS_RUNS = (
    state === "empty"
      ? []
      : [
          ...(state === "no-lead"
            ? []
            : [{ id: "lead-run", agent: leadAgent, nativeSession: "lead-session", task: taskId, status: stopped ? "stopped" : "running", purpose: { kind: "task", task: taskId } }]),
          { id: "other-run", agent: "claude-code", nativeSession: "other-session", task: taskId, status: state === "failed" ? "failed" : "running", purpose: { kind: "new-task", task: taskId } },
        ]
  ) as unknown as RunWindow[]
  return { task, shell }
}

function Preview() {
  const [state, setState] = useState(initialState)
  const { task, shell } = scenario(state)
  const [message, setMessage] = useState("")
  const [closed, setClosed] = useState(false)
  useEffect(() => {
    const act = (event: Event) => setMessage((event as CustomEvent<string>).detail)
    window.addEventListener("ql:status-preview-action", act)
    return () => window.removeEventListener("ql:status-preview-action", act)
  }, [])
  useEffect(() => {
    const apply = (theme?: string) => {
      if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme
    }
    const change = (event: Event) => apply((event as CustomEvent<{ theme?: string }>).detail?.theme)
    window.addEventListener("ql:artifact-mode", change)
    apply(
      document.documentElement.dataset.theme ??
        (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
    )
    return () => window.removeEventListener("ql:artifact-mode", change)
  }, [])
  const Panel = StatusPanel
  return (
    <>
      <div className="status-study-controls">
        <label>
          State{" "}
          <select
            value={state}
            onChange={(e) => {
              setState(e.target.value)
              setClosed(false)
              setMessage("")
            }}
          >
            {STATES.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <span>
          Production source · {width}px
        </span>
      </div>
      {INTENT_NOTES[state] ? (
        <div className="status-study-popover" style={{ width }} data-testid="intent-note">
          <RunIntentNote
            intent={INTENT_NOTES[state]}
            fallback="The agent is blocked. Inspect this conversation before continuing."
            framed
          />
        </div>
      ) : null}
      {closed ? (
        <button type="button" className="q-btn" onClick={() => setClosed(false)}>
          Reopen agent activity
        </button>
      ) : (
        <div
          className="status-study-popover"
          style={{ width }}
        >
          <Panel
            task={task}
            shell={shell}
            now={now}
            onCopy={() => setMessage("Copy command — simulated")}
            onClose={() => setClosed(true)}
          />
        </div>
      )}
      <p className="status-study-action" role="status">
        {message}
      </p>
    </>
  )
}
createRoot(document.getElementById("status-root")!).render(<Preview />)
