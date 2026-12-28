// The Conversation view's contract: one agent session read from the agent's own record and drawn as messages,
// thinking, tool calls with results, usage and context. Every native agent maps into these events; the terminal
// stays the engine, so a record this reads incompletely degrades to an unknown event, never to a broken session.
import type { NativeAgent } from "../agents/ids.ts"

/** What a tool call does, independent of each agent's own tool names. */
export type ToolKind =
  | "read"
  | "write"
  | "edit"
  | "search"
  | "list"
  | "shell"
  | "web"
  | "subagent"
  | "todo"
  | "qualitylayer"
  | "mcp"
  | "other"

type Base = {
  /** Stable across reads of the same record, so the client can merge without duplicates. */
  id: string
  /** ISO time when the record has one. */
  at?: string
  /** A subagent's events point at the tool call that started it. */
  parent?: string
  /** The wire shortened this event's text, output, input or patch; GET `conversation?event=<id>` returns it whole. */
  more?: true
}

export type DiffSummary = {
  path: string
  added: number
  removed: number
  /** Unified diff text, bounded by CONVERSATION_LIMITS.diffBytes. */
  patch?: string
}

/** Bytes remain in the native record or the run's private uploaded files, never in event pages. */
export type ConversationAttachmentSource =
  | { kind: "inline"; digest: string; offset?: number; pointer?: string[] }
  | { kind: "file"; path: string; digest?: string }
  | { kind: "database"; digest: string; session: string; seq: number; pointer: string[] }

export type ConversationAttachment = {
  name: string
  type: string
  size?: number
  url?: string
  /** Server-side locator; wire pages replace it with their authenticated local URL. */
  source?: ConversationAttachmentSource
}

export type ConversationEvent =
  | (Base & {
      kind: "user"
      text: string
      attachments?: ConversationAttachment[]
      /** A command the agent ran by itself (`/compact`, `/model`, `! git status`): no turn follows it. */
      local?: true
    })
  | (Base & { kind: "assistant"; text: string })
  | (Base & { kind: "thinking"; text: string; seconds?: number })
  | (Base & {
      kind: "tool"
      callId: string
      /** The agent's own tool name, e.g. `Read`, `exec_command`, `bash`. */
      name: string
      tool: ToolKind
      /** The main argument shown in the row: a path, a pattern, a command, a URL, a subagent's task. */
      target?: string
      /**
       * For `qualitylayer`: the subcommand (`plan validate`); for `subagent`: its type; for `todo`, when
       * the call changes one task: what it did (`created`, `started`, `completed`, `removed`, `reopened`,
       * `updated`) or `read`.
       */
      detail?: string
      /** Bounded JSON of the call's input. */
      input?: string
    })
  | (Base & {
      kind: "tool-result"
      callId: string
      ok: boolean
      /** A short result for the row: `126 lines`, `14 matches`, `exit 1`. */
      summary?: string
      /** Bounded output text. */
      output?: string
      diff?: DiffSummary
    })
  | (Base & { kind: "compaction"; before?: number; after?: number })
  | (Base & { kind: "error"; text: string })
  | (Base & { kind: "turn-end"; durationMs?: number; tokens?: number })
  /** A record entry this reader does not draw; the view offers the terminal instead. */
  | (Base & { kind: "unknown"; label: string })

export type ConversationUsage = {
  model?: string
  /** The model the latest recorded call ran on, when it can differ from the selected `model` (Copilot's Auto/Fusion routes). */
  observedModel?: string
  /** The native session's observed reasoning effort; absent when its record does not say. */
  effort?: string
  /** Native settings were changed but their effective values have not been reported yet. */
  settingsUnknown?: ("model" | "effort")[]
  /** Each selected field's native record time, used to reject selections older than Terminal edits. */
  settingsAt?: Partial<Record<"model" | "effort", string>>
  /** The model's context window in tokens, when the record or a known model says it. */
  contextWindow?: number
  /** Tokens in the context at the latest model call. */
  contextUsed?: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** Only when the agent reports a price of its own. */
  costUsd?: number
  /** What the session has cost so far, estimated at list prices; absent while a model in it has no price. */
  estimatedUsd?: number
  turns: number
}

export function nativeEffort(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const effort = value.trim().toLowerCase()
  return ["none", "off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(effort)
    ? effort
    : undefined
}

/** A native worker still running under a subagent tool call. Unknown telemetry stays absent. */
export type ConversationWorker = {
  id: string
  callId: string
  name: string
  task?: string
  startedAt?: string
  updatedAt?: string
  activity?: string
  usage?: ConversationUsage
}

/** What an agent's record can fail to give the Conversation; `agents.json` names each agent's gaps. */
export type ConversationPart = "thinking" | "tools" | "results" | "usage" | "context" | "approvals"

export type ConversationSnapshot = {
  question: ConversationQuestion | null
  checklist: ConversationChecklist | null
  agent: NativeAgent
  /** What this agent's record does not give, so the view can say so; absent when it gives everything. */
  missing?: ConversationPart[]
  /** Where it was read from; `none` until the record exists. */
  source: "transcript" | "database" | "none"
  events: ConversationEvent[]
  usage?: ConversationUsage
  /** The latest native state the record shows; the run's own status stays authoritative. */
  state?: "working" | "idle"
  /** Opaque; pass back as `after` to receive only newer events. */
  cursor: string
  /** Older events were dropped to stay within CONVERSATION_LIMITS.events. */
  truncated: boolean
  /** More complete records remain on disk; the view should continue a bounded catch-up. */
  hasMore?: boolean
  /** Permissions waiting for the person while this view is open; absent when none. */
  approvals?: PendingApproval[]
  /** These events are the whole page: the reader drops what it held before (a first read, a cursor from
   * another cache, or more news than one update may carry). Without it they merge into what it holds. */
  reset?: true
  /** Older turns remain before the first event sent; `before` is that event's id, `messages` the person's
   * and the agent's messages in them. Read them with `conversation?before=<id>`. */
  earlier?: EarlierTurns
  /** Active native workers, repeated on every snapshot; an empty array clears the list. */
  workers?: ConversationWorker[]
  /** The worker limit was exceeded: omitted lifecycles are unknown until the reader resets.
   * Do not interpret an empty worker list as proof that the agent is ready. */
  workersIncomplete?: boolean
}

export type EarlierTurns = {
  before: string
  messages: number
  /** When the oldest event the server holds happened, for the length of the session. */
  since?: string
}

/** Older turns on demand: the turns before an event, in record order, and what remains before them. */
export type ConversationPage = { events: ConversationEvent[]; earlier?: EarlierTurns }

/** A permission the agent asks for while the Conversation view shows its session. */
export type PendingApproval = {
  /** Unique per request; names the decision file. */
  id: string
  agent: NativeAgent
  /** The agent's tool name and kind, as for a tool event. */
  name: string
  tool: ToolKind
  /** The command, path or URL the person decides on. */
  target?: string
  /** The folder the call runs in, as the agent says it. */
  cwd?: string
  /** Whether a part of the request is not shown here, as where `target` is only its beginning; absent in a request an older version left. */
  cut?: boolean
  /** A file change whose words stand in `target`; without it only the files are named there. */
  changeShown?: true
  /** Bounded JSON of the tool input. */
  input?: string
  /** The agent can remember an allow; what it then allows is in `remembers`. */
  canAllowSession: boolean
  /**
   * What happens when nobody answers here: the agent's own dialog `asks` the person, the call is `denied`,
   * or the automatic `reviewer` decides that the person chose for the session (approvals-reviewer.ts).
   */
  unanswered?: "asks" | "denied" | "reviewer"
  /** The rules it would remember, each whole: `bun test:*`, `Edit(*)`. Absent, nobody knows them. */
  remembers?: string[]
  createdAt: string
}

export type ApprovalDecision = {
  behavior: "allow" | "deny"
  /** `session`: allow this kind of call for the rest of the session, when canAllowSession. */
  scope?: "once" | "session"
  /** For a deny: the reason the agent reads. */
  message?: string
}

/** What the App sends: a decision, or `terminal`, which hands the request back to the agent's own window. */
export type ApprovalAnswer = ApprovalDecision | { behavior: "terminal" }

/**
 * Whether the person cannot read all of what they would allow, so that it can only be denied here. A request
 * without the mark counts as cut at the length older versions cut at (a subagent's words at 200).
 */
export const approvalCut = ({
  cut,
  target,
  tool,
}: Pick<PendingApproval, "cut" | "target" | "tool">): boolean =>
  cut ?? target?.length === (tool === "subagent" ? 200 : 2_000)

/** Whether the request can be handed to the terminal: only where the agent is sure to ask the person there. */
export const asksInTerminal = ({ unanswered }: Pick<PendingApproval, "unanswered">): boolean =>
  unanswered === "asks"

/** What an allow that is remembered would cover; null where the App cannot say it, so it is not offered. */
export const rememberedRules = (approval: PendingApproval): readonly string[] | null =>
  approval.canAllowSession && approval.remembers?.length && !approvalCut(approval)
    ? approval.remembers
    : null

/** How long an agent remembers it: OpenCode saves the rule for the project, the others for the session. */
export const rememberedFor = ({ agent }: Pick<PendingApproval, "agent">): string =>
  agent === "opencode" ? "always in this project" : "for this session"

/** Whether an allow would cover a change to files that is not on the card. */
export const changeHidden = (approval: PendingApproval): boolean =>
  (approval.tool === "edit" || approval.tool === "write") &&
  approval.changeShown !== true &&
  !approvalCut(approval)

/** Why an answer was not taken; a request that did not reach the terminal says that first. */
export const refusedWords = ({ behavior }: ApprovalAnswer, cause: unknown): string => {
  const why = cause instanceof Error && cause.message ? cause.message : "It didn’t go through."
  return behavior === "terminal" ? `The terminal did not get this request. ${why}` : why
}

const WITHOUT_ANSWER = {
  asks: "Read it in the terminal.",
  denied: "This session would not ask you in the terminal, so you can only deny it.",
  reviewer: "Deny it, or this session’s automatic reviewer decides.",
}

/** Said in the place of what was cut. */
export const tooLongWords = ({
  tool,
  unanswered = "denied",
}: Pick<PendingApproval, "tool" | "unanswered">): string =>
  `This ${tool === "shell" ? "command" : "request"} is too long to show here. ${WITHOUT_ANSWER[unanswered]}`

/** What the agent reads when a call did not run because nobody allowed it. */
export const nobodyAllowed = (
  approval: Pick<PendingApproval, "cut" | "target" | "tool">,
): string =>
  approvalCut(approval)
    ? "This did not run: it is too long for the person to read in QualityLayer. Do it in smaller steps."
    : "This did not run: nobody allowed it in QualityLayer. Ask again if it is still needed."

/** A reader keeps its own parse state between incremental reads of the same record. */
export type MapResult<S> = {
  question?: ConversationQuestion | null
  checklist?: ConversationChecklist | null
  events: ConversationEvent[]
  /** null explicitly withdraws usage that cannot be accounted for within the reader's bounds. */
  usage?: ConversationUsage | null
  workers?: ConversationWorker[]
  workersIncomplete?: boolean
  state: S
}

export type ConversationChecklist = {
  scope: string
  revision: string
  coverage: "snapshot" | "observed" | "incomplete"
  items: { id: string; text: string; status: "pending" | "in_progress" | "completed" }[]
}

export type ConversationQuestion = {
  id: string
  agent: "claude-code" | "codex"
  answerable: boolean
  availability?: "ready" | "catching-up" | "read-only" | "unsupported" | "expired"
  submitted?: { questionId: string; picks: string[] | { own: string } }[]
  questions: {
    id: string
    header: string
    question: string
    multiSelect: boolean
    options: { label: string; description?: string }[]
  }[]
}

export const CONVERSATION_LIMITS = {
  /** Events kept per run; older ones drop and the snapshot says `truncated`. */
  events: 1500,
  /** Active worker metadata retained and returned per run. Overflow is explicit, never silent. */
  workers: 32,
  /** Characters of any one text, input or output. */
  textChars: 16_000,
  outputChars: 8_000,
  inputChars: 4_000,
  diffBytes: 24_000,
  /** Bytes read from a record per request, so a huge transcript never blocks the server. */
  readBytes: 4 * 1024 * 1024,
} as const

/** Cut a text to its limit, marking the cut. */
export function bounded(text: string, limit: number): string {
  return text.length <= limit
    ? text
    : `${text.slice(0, limit)}\n… ${text.length - limit} more characters`
}
