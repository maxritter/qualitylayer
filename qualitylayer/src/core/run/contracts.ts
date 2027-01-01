import type { FactoryLaunchSelection } from "../../factory-contracts.ts"
import { AGENT_NAMES, isNativeAgent, type NativeAgent } from "../agents/ids.ts"
import type { ArtifactAgentBinding } from "../artifact/agent-context.ts"
import type {
  CanvasAssignment,
  CanvasPending,
  CanvasPoint,
  CanvasRequest,
} from "../artifact/canvas-assignment-types.ts"
import type { PendingApproval } from "../conversation/types.ts"
import type { Attachment } from "../interaction-docs/attachments.ts"
import type { ExtraPlanner } from "../review/planners.ts"
import type { FreshState } from "./fresh-state.ts"
import type { LaunchDiagnostic } from "./launch-diagnostics.ts"
import type { StartupPrompt } from "./startup-prompt.ts"
import type { TerminalPrompt } from "./terminal-menu.ts"

export {
  needsTheirWords,
  PROTECTED_SETTINGS,
  touchesProtectedSettings,
} from "./protected-settings.ts"
export { isRunPurpose } from "./purpose-check.ts"

export const PROTOCOL_VERSION = 1
export type AgentKind = NativeAgent | "other"
/** A native agent, or `other` for an agent QualityLayer knows only by its command. */
export const isAgentKind = (value: unknown): value is AgentKind =>
  isNativeAgent(value) || value === "other"
export type TerminalContext =
  | { kind: "task"; task: string }
  | { kind: "artifact"; scope: "task" | "project"; id: string; file: string; revision: string }
  | { kind: "agent-setup"; agent: NativeAgent; operation: "install" | "sign-in" }
export type FactoryPurpose = {
  kind: "factory"
  project: string
  checkout: string
  factory: string
  /** The stage the request is about. */
  stage?: string
  request: string
}
export type RunPurpose =
  | { kind: "task"; task: string; phase?: "planning" }
  | {
      kind: "new-task"
      request: string
      title?: string
      type?: "feature" | "bugfix" | "chat" | "review"
      /** The ticket link the task starts from; `request` holds the person's words beside it, or nothing. */
      from?: string
      /**
       * The task starts from the person's own plan: the name of the launch file that holds it (one
       * Markdown or text file; a pasted plan travels as `pasted-plan.md`). The server adopts it when it
       * allocates the task (task/adoption.ts); the other launch files stay context.
       */
      fromPlan?: string
      /**
       * The task builds from another page someone shared: the name of the launch file that holds it. The
       * task keeps it as an artifact of its own (server/task-design.ts).
       */
      design?: string
      /** No factory is chosen: the agent puts the new task on the one that fits (`task start --why`). */
      automatic?: true
    }
  | {
      kind: "artifact"
      scope: "task" | "project"
      id: string
      file: string
      revision: string
      request: string
      canvas?: CanvasRequest
    }
  /** A factory changed by asking: the agent works on the App's draft of it, never on the live files. */
  | FactoryPurpose
  /** A plain session from New terminal: the agent or a login shell, in a known checkout, no task. */
  | { kind: "terminal"; shell?: true; context?: TerminalContext }
export type RunStatus = "validated" | "starting" | "running" | "stopping" | "stopped" | "failed"

export function canRecoverRun(
  run: Pick<RunRecord, "agent" | "purpose" | "settings" | "intent">,
): boolean {
  return (
    run.agent !== "other" &&
    ["task", "new-task", "artifact", "factory"].includes(run.purpose.kind) &&
    run.settings?.onQuit !== "stop" &&
    (!run.intent || !["paused", "blocked", "complete"].includes(run.intent.state))
  )
}
export type StartPhase =
  | "validated"
  | "task-created"
  | "branch-made"
  | "launch-written"
  | "host-started"
  | "ready"
export type ProcessIdentity = {
  windowsJob?: string
  pid: number
  pgid?: number
  processStart: string
  pidDomain: string
  knownBy: "lead" | "descendant" | "host" | "inherited"
  parent?: number
  nativeStart?: string
  ownerHash?: string
}
export type CleanupResult = {
  complete: boolean
  remaining: ProcessIdentity[]
  unverified: ProcessIdentity[]
  errors: string[]
  at: string
}
export type TerminalColors = { fg: number; bg: number; cursor: number }
export type LaunchRecord = {
  argv: string[]
  cwd: string
  env: Record<string, string>
  cols: number
  rows: number
  colors: TerminalColors
}
export type RunSettings = {
  answers?: "app" | "terminal"
  /** This run's initial presentation; later window switches remain local to that window. */
  agentView?: "conversation" | "terminal"
  perm: "own" | "fewer" | "bypass"
  /** The agent's permission mode (an id from its `permissionModes`); `perm` is its level. Unset: the level's first mode, or the agent's own setting at `own`. */
  permMode?: string
  typeFrom: "keyPaired" | "anyPaired"
  onQuit: "keep" | "stop"
  model?: string
  effort?: string
  /** Server-derived native subagent default, retained for this run's later generations. */
  subagentModel?: string
  /** Legacy records may contain this field; launches ignore it and keep native speed settings. */
  fastMode?: boolean
}
export type RunEvent = {
  generation: number
  sequence: number
  at: string
  nativeSession: string
  event: string
  turn?: string
  permissionMode?: string
  notificationType?: string
  caller: ProcessIdentity
  lead: boolean
  accepted?: boolean
  interrupted?: boolean
}
export type RunIntent = {
  version: 1
  target: "human-review"
  driver: "hook"
  task: string
  nativeSession: string
  armedAt: string
  state: "active" | "waiting" | "paused" | "blocked" | "complete"
  reason?: string
  attemptedProgress?: string
  waitSince?: string
  continuation?: { generation: number; sequence: number; stage: string }
}
/** Why a build stopped before its step was finished, with nothing recorded to wait on. */
export type StopCause =
  /** The stop guard gave up: its caps are reached. */
  | { kind: "unfinished" }
  /** The person told it to stop. */
  | { kind: "asked" }
  /** The person asked something, and the agent answered. */
  | { kind: "answered" }
  /** The turn died on an error of the agent's own (its service, the network, the login). */
  | { kind: "error"; words: string }
/** The short label beside a stopped build in a list. */
export const STOPPED_LABEL = "Stopped"
const GO_ON = "Send it a message to go on."
const UNFINISHED = "stopped before this step was finished"
const ASKED = "stopped as you asked"
const ANSWERED = "answered and stopped"
/** What the App records and shows for a stopped build, and the agent's own window says. */
export function stoppedSentence(agent: string | null, cause: StopCause): string {
  const name = isNativeAgent(agent) ? AGENT_NAMES[agent] : "The agent"
  if (cause.kind === "error")
    return `${name} stopped on an error${cause.words ? `: ${cause.words}` : ""}. ${GO_ON}`
  const said = { unfinished: UNFINISHED, asked: ASKED, answered: ANSWERED }
  return `${name} ${said[cause.kind]}. ${GO_ON}`
}
/** A stop at the guard's caps as releases before 16 recorded it; a run of theirs still carries it. */
const UNFINISHED_BEFORE = [
  "Auto-continue paused: the task documents did not change since the last continuation. Send a message to keep going.",
  "No recorded progress since the last continuation. Inspect the blocker before resuming.",
]
/** The guard gave up. It ends the automatic continuation; it does not say the task failed. */
export const isNoProgressHalt = (intent: RunIntent | undefined): boolean =>
  intent?.state === "blocked" &&
  (UNFINISHED_BEFORE.includes(intent.reason ?? "") ||
    intent.reason?.endsWith(`${UNFINISHED}. ${GO_ON}`) === true)
/** The sentence of a stopped build, null for any other. The person's next message ends it. */
export function stoppedReason(intent: RunIntent | undefined): string | null {
  if (intent?.reason?.endsWith(GO_ON)) return intent.reason
  return isNoProgressHalt(intent) ? stoppedSentence(null, { kind: "unfinished" }) : null
}
/** The person's own message ended the build, so its stop is what they wanted and no alarm. */
export const stoppedByPerson = (reason: string | null | undefined): boolean =>
  [ASKED, ANSWERED].some((said) => reason?.endsWith(`${said}. ${GO_ON}`) === true)
/** The words a recorded intent shows. */
export const intentReasonText = (intent: RunIntent | undefined): string | undefined =>
  stoppedReason(intent) ?? intent?.reason
/**
 * Why a queued settings change has not been applied yet. A change restarts the native session, so it
 * waits for the turn to end (`turn`), for the subagents running in the session (`subagents`; a
 * restart would end them) and for the session's record to be read to its end (`record`).
 */
export type SettingsWait = "turn" | "subagents" | "record"
export type PlanHandoverPending = {
  mode: "continue" | "fresh"
  task: string
  gateId?: string
  requestedAt: string
  error?: string
}
export type RunRecord = {
  pendingHandover?: PlanHandoverPending
  /** Set when a planning run promoted in-place to build so plannedPlace retains its App provenance. */
  plannedInApp?: true
  pendingSettings?: {
    id: string
    generation: number
    nativeSession: string
    requestedAt: string
    requestedStatus: "running" | "stopped" | "failed"
    authorityProof: string
    settings: Partial<Pick<RunSettings, "model" | "effort" | "perm" | "permMode">>
    confirmBypass?: boolean
    /** What the change waits for now; the App shows it beside the requested value. */
    waiting?: SettingsWait
    error?: string
    missing?: ("model" | "effort")[]
  }
  workflowHandoff?: {
    task: string
    nativeSession: string
    generation: number
    type: "feature" | "bugfix"
    status: "pending" | "sent" | "uncertain"
    message?: string
  }
  previousRun?: { id: string; generation: number; nativeSession: string }
  fresh?: FreshState
  id: string
  agent: AgentKind
  cwd: string
  /** Server-recorded checkout before an explicit branch/worktree start; never supplied by a client. */
  sourceCheckout?: string
  purpose: RunPurpose
  /** Server-saved files supplied with this launch; clients cannot choose these paths. */
  launchFiles?: Attachment[]
  /** The launch file named `SHARED_PLAN_FILE` is the plan someone shared, which this run starts from. */
  sharedPlan?: true
  /** What the agent is told of the shared page this run's task builds from (core/share/task-design.ts). */
  sharedDesign?: string
  /** Durable starter identity and mutation boundary; ambiguous boundaries are never retired. */
  launchOwner?: {
    generation: number
    identity: ProcessIdentity
    phase: "preparing" | "mutating" | "prepared" | "starting-host"
  }
  generation: number
  status: RunStatus
  startedAt: string
  /** The current launch generation's boundary for native mode-change evidence. */
  generationStartedAt?: string
  updatedAt: string
  idempotencyKey: string
  startPhase: StartPhase
  task?: string
  taskRuntimeDir?: string
  /** Optional v16 factory run/stage bindings (absent for v15 runs). */
  factoryRunId?: string
  factoryStageId?: string
  /** Optional v16 factory launch selection persisted onto the run for task allocation & retry idempotency. */
  factory?: FactoryLaunchSelection
  /** The App allocated this planning task before native launch. */
  allocatedTask?: true
  artifactBinding?: ArtifactAgentBinding
  nativeSession?: string
  branch?: string
  worktreePath?: string
  binary?: { path: string; version: string }
  settings?: RunSettings
  lead?: ProcessIdentity
  host?: ProcessIdentity
  error?: string
  /** Fixed-enum observations from the latest failed Start, without paths or command output. */
  launchDiagnostic?: LaunchDiagnostic
  launchDiagnosticAt?: string
  cleanup?: CleanupResult
  stoppedAt?: string
  permissionMode?: string
  runEvents?: RunEvent[]
  eventSequence?: number
  canvasPending?: CanvasPending
  canvasAssignment?: CanvasAssignment
  canvasPoint?: CanvasPoint
  lastPrompt?: { generation: number; sequence: number; turn?: string }
  firstPromptAt?: string
  /** The agent waits on its own start-up question (trust this folder, …) in its terminal; see startup-prompt.ts. */
  startupPrompt?: StartupPrompt
  /**
   * What the agent's terminal shows that only the terminal answers: a permission dialog with no
   * supported reply transport, or a menu the person opened (/model), which App messages wait for.
   */
  terminalPrompt?: TerminalPrompt
  waitSince?: string
  attention?: "waiting" | "attention" | "clear"
  intent?: RunIntent
  guardedRestart?: { sequence: number; valid: boolean }
  /**
   * A planning session whose build a session outside the App picked up (handoff/outside.ts): who took
   * it, when, the run's event sequence then, and whether it was told in its window. Its host closes it
   * at the first turn that ends after that sequence; the App shows it as read-only history.
   */
  handedOff?: { agent: string | null; session: string; at: string; sequence: number; told: boolean }
  /** A pending startup claim may resume; a failed attempt or explicit stop requires Resume. */
  recovery?: { generation: number; state: "pending" | "attempted" | "cancelled"; at: string }
}
export type HostRecord = {
  permissionRestart?: boolean
  windowsJob?: string
  protocol: number
  guardedRestart?: boolean
  /** The host listens again on SIGUSR2 when its socket file was removed. Older hosts would die. */
  socketRevive?: boolean
  run: string
  generation: number
  pid: number
  processStart: string
  pidDomain: string
  socket: string
  tokenHash: string
  ownerHash?: string
  agent: AgentKind
  cwd: string
  startedAt: string
  lead?: ProcessIdentity
  descendants?: ProcessIdentity[]
  status: RunStatus
  exitCode?: number
  stoppedAt?: string
  lastScreen?: string
  /** When anyone last typed into the session (ms); written at most once a second. */
  lastInputAt?: number
  cleanup?: CleanupResult
  error?: string
}
export type RunControl = "interrupt" | "stop" | "move" | "take-control"
/** Browser requests carry choices, never process, recipient or attachment authority. */
export type StartRequest = {
  agent: AgentKind
  purpose: RunPurpose
  cwd?: string
  idempotencyKey: string
  /** Allocate the canonical task before launching its native planning session. */
  allocateTask?: boolean
  /**
   * A feature task's extra planners (agent · model · effort, at most two): kept for the task when
   * this start allocates it, or starts its planning while it has none yet (review/planners.ts).
   */
  planners?: ExtraPlanner[]
  settings?: Partial<RunSettings>
  works?: "checkout" | "branch" | "worktree"
  /** Ignored: every session starts plain; an older App's `goal` is accepted and dropped. */
  mode?: "plain"
  branch?: string
  worktreePath?: string
  cols?: number
  rows?: number
  colors?: TerminalColors
  confirmBypass?: boolean
  startAnyway?: boolean
  workers?: string
  /**
   * A task's build session continues here in the agent's own conversation from outside the App: the
   * native session id the outside session ran. The start resumes it once nothing else holds it.
   */
  resumeNative?: string
  /** Optional v16 factory launch selection (absent defaults to ql/standard or v15 flow). */
  factory?: FactoryLaunchSelection
}
export type ControlRequest = {
  action: RunControl | "restart" | "resume" | "send-request" | "configure"
  generation: number
  settings?: Partial<RunSettings>
  mode?: "open" | "continue"
  confirmBypass?: boolean
}
/** List metadata applies to the session; controller state arrives only on its mounted socket. */
export type RunSummary = Omit<RunRecord, "canvasPending" | "canvasAssignment"> & {
  taskLifecycle?: { stage: string; archived: boolean }
  title: string
  resumeLine: string
  canConfigure: boolean
  /** Why this session's model, effort and permissions cannot be changed from the App now; absent when they can. */
  settingsLocked?: string
  canStart: boolean
  canResume: boolean
  canRestart: boolean
  canChangePermission?: boolean
  /** New server-side fresh transaction; never implies native compact support. */
  canFresh?: boolean
  pendingFresh?: boolean
  acceptedStopSequence?: number
  firstPromptAt?: string
  attention?: "waiting" | "attention" | "clear"
  pendingApproval?: PendingApproval
  request?: string
  requestSent?: boolean
  facts: string
  lastScreen?: string
  truncated?: boolean
}

/** A current permission wait, from a native dialog or the existing callback queue projection. */
export function runPermissionWaiting(
  run: Pick<RunRecord, "status" | "terminalPrompt" | "attention" | "waitSince">,
): boolean {
  return (
    (run.status === "running" || run.status === "starting") &&
    (run.terminalPrompt === "permission" ||
      (run.attention === "waiting" && run.waitSince !== undefined))
  )
}
