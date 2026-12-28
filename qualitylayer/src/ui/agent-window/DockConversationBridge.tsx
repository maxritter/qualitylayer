import type { RefObject } from "react"
import { isNativeAgent } from "../../core/agents/ids.ts"
import type { ConversationSnapshot } from "../../core/conversation/types.ts"
import type { RunSettings } from "../../core/run/contracts.ts"
import type { ViewerState } from "../../core/run/protocol.ts"
import type { RunAction, RunAdapter, RunWindow } from "../run-context.tsx"
import { runTaskId } from "../runs-api.ts"
import { ContextDraftHandoff } from "./conversation/ContextDraftAttachment.tsx"
import {
  Conversation,
  ConversationTurnObserver,
  type MessageDraft,
} from "./conversation/Conversation.tsx"
import { NATIVE_COMPACT } from "./conversation/command-options.ts"
import type { ContextDraftTarget } from "./conversation/context-draft.ts"
import type { RetainedDrafts, RetainedQueue } from "./conversation/draft-handoff.ts"
import { type Held, sameQueue } from "./conversation/queue.ts"
import type { ConversationMore, Pulse } from "./conversation/useConversation.ts"
import { canAnswerPickerNow } from "./dock-helpers.ts"
import type { TaskTurnEnd } from "./task-controls.ts"
import { imagePaste, imagePasteSettles } from "./terminal-images.ts"
import { runFreshHandoff } from "./use-dock-drafts.ts"
import type { TerminalView } from "./view.ts"

export type DockConversationBridgeProps = {
  run: RunWindow
  currentRun: RefObject<RunWindow>
  adapter: RunAdapter
  terminal: RefObject<TerminalView | undefined>
  label: string
  shown: boolean
  conversationShown: boolean
  pendingArtifactLaunch: boolean
  unsupportedContext: boolean
  contextTarget?: ContextDraftTarget | undefined
  active: boolean
  firstTurnStarted: boolean
  attention: RunWindow["attention"]
  readOnly: boolean
  viewer: ViewerState | undefined
  transportStatus?: "live" | "reconnecting" | "disconnected" | undefined
  busy: RunAction | undefined
  canInterrupt: boolean
  headerOwnsSessionControls: boolean
  canContinue: boolean
  configurable: boolean
  sheetRequested: boolean
  interruptRequested: boolean
  hasTaskControls: boolean
  output: Pulse
  more: ConversationMore | undefined
  messageDraft: MessageDraft
  keptDrafts: readonly MessageDraft[]
  draftLimit: boolean
  messageQueue: RetainedQueue | undefined
  entryRef: RefObject<RetainedDrafts>
  readConversation(after?: string): Promise<ConversationSnapshot | undefined>
  observeTurnEnd(end: TaskTurnEnd): void
  type(text: string): boolean
  remember(entry: RetainedDrafts): boolean
  commitEntry(entry: RetainedDrafts, includeQueue?: boolean): boolean
  changeMessageDraft(next: MessageDraft | ((before: MessageDraft) => MessageDraft)): void
  changeMessageQueue(
    items: readonly Held[],
    draft?: MessageDraft,
    kept?: readonly MessageDraft[],
  ): boolean
  changeQuestionDraft(draft: MessageDraft): void
  useKeptDraft?: (() => void) | undefined
  refresh(): Promise<void>
  select(id: string): void
  onSettingsOpened(): void
  onApplySettings(settings: Partial<RunSettings>, confirmBypass?: boolean): Promise<boolean>
  onInterrupt(): Promise<boolean>
  onTakeControl(): void
  onResume(): Promise<boolean | undefined>
  onShowTerminal(): void
  onOpenTaskFile?(task: string, name: string): void
}

function buildAnswerQuestion(props: DockConversationBridgeProps) {
  const ready = canAnswerPickerNow({
    hasAdapter: Boolean(props.adapter.answerPicker),
    active: props.active,
    runGeneration: props.run.generation,
    viewer: props.viewer,
  })
  if (!ready) return undefined
  return async (
    answer: Parameters<NonNullable<RunAdapter["answerPicker"]>>[1],
    upload?: Parameters<NonNullable<RunAdapter["answerPicker"]>>[3],
  ) => {
    const proof = props.viewer?.pickerProof
    const answerPicker = props.adapter.answerPicker
    if (!proof || !answerPicker) throw new Error("Take control to answer this question.")
    const result = await answerPicker(props.currentRun.current, answer, proof, upload)
    props.output.notify()
    return result
  }
}

/** Typing the agent's own `/compact` needs a live session this window may type into. */
export function canCompactRun(
  props: Pick<DockConversationBridgeProps, "run" | "active" | "readOnly" | "viewer">,
): boolean {
  const agent = props.run.agent
  const compacts = isNativeAgent(agent) && NATIVE_COMPACT.includes(agent)
  const typing = props.active && !props.readOnly && props.viewer?.canType === true
  return compacts && typing
}

export function supportedCommands(
  props: Pick<DockConversationBridgeProps, "run" | "active" | "readOnly" | "viewer">,
): ("compact" | "fresh")[] {
  return [
    ...(canCompactRun(props) ? (["compact"] as const) : []),
    ...(props.run.canFresh ? (["fresh"] as const) : []),
  ]
}

/**
 * Types the agent's own `/compact` into its session the way a message goes (pasted, then Enter):
 * Codex takes a raw `/compact\r` burst as a paste and leaves it unsent, the pasted form runs in
 * Claude Code and Codex alike (checked in both TUIs, 20 December 2026).
 */
function sendCompact(props: DockConversationBridgeProps): boolean {
  return props.currentRun.current.generation === props.run.generation && props.type("/compact")
}

export function buildCommandHandler(props: DockConversationBridgeProps) {
  const supported = supportedCommands(props)
  if (supported.length === 0) return undefined
  return async (action: "compact" | "fresh") => {
    if (!supported.includes(action)) {
      props.onShowTerminal()
      return false
    }
    if (action === "compact") return sendCompact(props)
    return runFreshHandoff({
      source: props.currentRun.current,
      terminal: props.terminal.current,
      entry: props.entryRef.current,
      remember: props.remember,
      refresh: props.refresh,
      select: props.select,
      resetDrafts: (empty) => props.commitEntry(empty, true),
    })
  }
}

function buildPasteImagesHandler(props: DockConversationBridgeProps) {
  const { currentRun, run, terminal } = props
  return async (paths: readonly string[]) => {
    if (currentRun.current.generation !== run.generation) return false
    const ok = imagePasteSettles(run.agent)
      ? ((await terminal.current?.pasteImages?.(paths)) ?? false)
      : (terminal.current?.sendInput?.(paths.map(imagePaste).join("")) ?? false)
    return ok && currentRun.current.generation === run.generation
  }
}

function buildLoadCommandsHandler(props: DockConversationBridgeProps) {
  const catalogLoader = props.adapter.commandCatalog
  if (!catalogLoader) return undefined
  return async (refresh?: boolean) => {
    const catalog = await catalogLoader(props.currentRun.current, refresh)
    if (!catalog) throw new Error("Skill discovery is unavailable.")
    return catalog
  }
}

function buildAdapterCallbacks(props: DockConversationBridgeProps) {
  const { adapter, currentRun } = props
  return {
    answerQuestion: buildAnswerQuestion(props),
    load: adapter.conversation ? props.readConversation : undefined,
    loadCommands: buildLoadCommandsHandler(props),
    command: buildCommandHandler(props),
    pasteImages: buildPasteImagesHandler(props),
    loadChanges: adapter.turnChanges
      ? async () => adapter.turnChanges?.(currentRun.current)
      : undefined,
    loadWorker: adapter.conversationWorker
      ? (worker: string, after?: string) =>
          adapter.conversationWorker?.(currentRun.current, worker, after) ??
          Promise.resolve(undefined)
      : undefined,
    answer: adapter.answerApproval
      ? (
          approval: { id: string },
          decision: Parameters<NonNullable<RunAdapter["answerApproval"]>>[2],
        ) =>
          adapter.answerApproval?.(currentRun.current, approval.id, decision) ?? Promise.resolve()
      : undefined,
    attachFiles: adapter.attachFiles
      ? (draft: string, files: readonly File[]) =>
          adapter.attachFiles?.(currentRun.current, draft, files) ?? Promise.resolve([])
      : undefined,
  }
}

export function DockConversationBridge(props: DockConversationBridgeProps) {
  const { run, currentRun, adapter, conversationShown } = props
  const showConversation =
    conversationShown && run.agent !== "other" && !props.pendingArtifactLaunch
  const showHandoff =
    conversationShown &&
    (props.unsupportedContext || props.pendingArtifactLaunch) &&
    props.contextTarget
  const callbacks = buildAdapterCallbacks(props)
  const queued =
    props.messageQueue && sameQueue(props.messageQueue, run) ? props.messageQueue.items : []
  return (
    <>
      {!conversationShown && props.interruptRequested ? (
        <ConversationTurnObserver
          key={`${run.id}:${run.generation}:${run.nativeSession ?? ""}:interrupt`}
          run={run}
          load={callbacks.load}
          on={props.shown}
          output={props.output}
          onTurnEnd={props.observeTurnEnd}
          onClosed={() => void adapter.conversationClosed?.(run)}
        />
      ) : null}
      {showConversation ? (
        <Conversation
          key={`${run.id}:${run.generation}:${run.nativeSession ?? ""}`}
          run={run}
          agentName={props.label}
          task={runTaskId(run)}
          answerQuestion={callbacks.answerQuestion}
          load={callbacks.load}
          onTurnEnd={props.hasTaskControls ? props.observeTurnEnd : undefined}
          interruptPending={props.interruptRequested}
          output={props.output}
          loadCommands={callbacks.loadCommands}
          supportsCommands={supportedCommands(props)}
          command={callbacks.command}
          keptDrafts={props.keptDrafts}
          draftLimit={props.draftLimit}
          onUseKeptDraft={props.useKeptDraft}
          more={props.more}
          loadChanges={callbacks.loadChanges}
          loadLimits={adapter.limits}
          loadUsage={adapter.usage}
          openSettings={props.sheetRequested}
          onSettingsOpened={props.onSettingsOpened}
          loadWorker={callbacks.loadWorker}
          onClosed={() => void adapter.conversationClosed?.(run)}
          answer={callbacks.answer}
          on={props.shown}
          active={props.active}
          started={props.firstTurnStarted}
          waiting={props.attention === "waiting"}
          readOnly={props.readOnly}
          viewer={props.viewer}
          transportStatus={props.transportStatus}
          busy={!!props.busy}
          canInterrupt={props.canInterrupt}
          showInterruptControl={!props.headerOwnsSessionControls}
          canResume={props.canContinue}
          send={(text) => currentRun.current.generation === run.generation && props.type(text)}
          pasteImages={callbacks.pasteImages}
          draft={props.messageDraft}
          onDraft={props.changeMessageDraft}
          contextTarget={props.contextTarget}
          onQuestionDraft={props.changeQuestionDraft}
          queued={queued}
          onQueued={props.changeMessageQueue}
          attachFiles={callbacks.attachFiles}
          canConfigure={props.configurable}
          applySettings={props.onApplySettings}
          onInterrupt={props.onInterrupt}
          onTakeControl={props.onTakeControl}
          onResume={props.onResume}
          onShowTerminal={props.onShowTerminal}
          onOpenTaskFile={props.onOpenTaskFile}
        />
      ) : null}
      {showHandoff && props.contextTarget ? (
        <ContextDraftHandoff
          target={props.contextTarget}
          unsupported={props.unsupportedContext}
          onTerminal={props.onShowTerminal}
        />
      ) : null}
    </>
  )
}
