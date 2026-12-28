import type { PickerResult } from "../../../core/conversation/codex-picker.ts"
import type { CommandCatalog } from "../../../core/conversation/commands/types.ts"
import type {
  ApprovalAnswer,
  ConversationSnapshot,
  PendingApproval,
} from "../../../core/conversation/types.ts"
import type { Usage, UsagePeriod } from "../../../core/cost/usage.ts"
import type { Attachment } from "../../../core/interaction-docs/attachments.ts"
import type { AgentLimits } from "../../../core/limits/index.ts"
import type { RunSettings } from "../../../core/run/contracts.ts"
import type { ViewerState } from "../../../core/run/protocol.ts"
import type { TurnChanges } from "../../../core/run/turn-snapshots.ts"
import type { RunWindow } from "../../run-context.tsx"
import type { TaskTurnEnd } from "../task-controls.ts"
import type { ContextDraftTarget, MessageDraft } from "./context-draft.ts"
import type { NativeAnswer, NativeAnswerUpload } from "./Question.tsx"
import type { Held } from "./queue.ts"
import type { ConversationMore, Pulse } from "./useConversation.ts"

export type ConversationProps = {
  /** Outside hooks cannot accept a message after their pending picker ends. */
  outside?: boolean
  run: RunWindow
  /** The agent's name as the window labels it. */
  agentName: string
  load?: (after?: string) => Promise<ConversationSnapshot | undefined>
  loadWorker?: (worker: string, after?: string) => Promise<ConversationSnapshot | undefined>
  /** Reads what a read leaves out: older turns, and a shortened output whole. */
  more?: ConversationMore
  /** What the session's turns changed in the worktree; absent when the server cannot say. */
  loadChanges?: () => Promise<readonly TurnChanges[] | undefined>
  /** The window's menu asked for the session sheet to open; `onSettingsOpened` spends the request. */
  openSettings?: boolean
  onSettingsOpened?(): void
  /** The agents' plan limits; absent when the server cannot say. */
  loadLimits?: () => Promise<readonly AgentLimits[] | undefined>
  /** Reads what the agents used in a period: how this session's agent is billed comes from it. */
  loadUsage?: (period: UsagePeriod) => Promise<Usage | undefined>
  /** The attached terminal printed something: the record may have moved. */
  output?: Pulse
  /** The view is no longer open on the session (closed, switched to the terminal, off screen). */
  onClosed?(): void
  /** Sends the person's answer to a permission; rejects with a plain message when it did not go. */
  answer?(approval: PendingApproval, decision: ApprovalAnswer): Promise<void>
  /** The view is on screen: only then is the record read. */
  on: boolean
  /** The session is running (not stopped or failed). */
  active: boolean
  /** The agent has had its first prompt. */
  started: boolean
  waiting: boolean
  readOnly: boolean
  viewer: ViewerState | undefined
  transportStatus?: "live" | "reconnecting" | "disconnected" | undefined
  /** A control action is in flight. */
  busy: boolean
  canInterrupt: boolean
  showInterruptControl?: boolean
  onTurnEnd?(end: TaskTurnEnd): void
  interruptPending?: boolean
  canResume: boolean
  /** Types the message into the agent's window; false when it could not go. */
  send(text: string): boolean
  /** Pastes image paths into the agent's input; true once the agent drew each one. */
  pasteImages?(paths: readonly string[]): Promise<boolean>
  draft?: MessageDraft
  onDraft?(draft: MessageDraft): void
  contextTarget?: ContextDraftTarget
  /** Native answers have their own identity and never replace an incoming ordinary message. */
  onQuestionDraft?(draft: MessageDraft): void
  queued?: readonly Held[]
  onQueued?(items: readonly Held[], draft?: MessageDraft, kept?: readonly MessageDraft[]): boolean
  attachFiles?(draft: string, files: readonly File[]): Promise<Attachment[]>
  canConfigure?: boolean
  applySettings?(settings: Partial<RunSettings>, confirmBypass?: boolean): Promise<boolean>
  loadCommands?(refresh?: boolean): Promise<CommandCatalog>
  command?(action: "compact" | "fresh"): Promise<boolean>
  supportsCommands?: readonly ("compact" | "fresh")[]
  keptDrafts?: readonly MessageDraft[]
  draftLimit?: boolean
  onUseKeptDraft?(): void
  /** Interrupts the agent; false when it did not go through (nothing is sent after it). */
  onInterrupt(): Promise<boolean | undefined> | boolean | undefined
  onTakeControl(): void
  /** False when the session did not continue. */
  onResume(): Promise<boolean | undefined> | undefined
  onShowTerminal(): void
  onOpenTaskFile?(task: string, name: string): void
  task?: string
  answerQuestion?(answer: NativeAnswer, upload?: NativeAnswerUpload): Promise<PickerResult>
}
