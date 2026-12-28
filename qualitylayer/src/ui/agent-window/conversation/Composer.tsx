import { useContext, useEffect, useId, useRef, useState } from "react"
import type { ConversationQuestion } from "../../../core/conversation/types.ts"
import { pickProblem } from "../../../core/interaction-docs/attachment-rules.ts"
import { holdsAntigravityStartup } from "../../../core/run/startup-prompt.ts"
import { usePendingFiles } from "../../docs/Attachments.tsx"
import { runAskKey } from "../../quick-ask/deliver.ts"
import { ConversationActionsContext } from "./actions.ts"
import type { Pending } from "./awaiting.ts"
import { ComposerEnded } from "./ComposerEnded.tsx"
import { ComposerForm } from "./ComposerForm.tsx"
import { ComposerNotices } from "./ComposerNotices.tsx"
import type { ComposerActivity } from "./composer-activity.ts"
import { useComposerDraft } from "./composer-draft.ts"
import { type MessageDraft, nativeAnswerOwner } from "./context-draft.ts"
import { contextMatchesOwner } from "./context-draft-store.ts"
import type { ConversationProps } from "./conversation-types.ts"
import { useMessageDelivery } from "./delivery.ts"
import { Question } from "./Question.tsx"
import { nativeSteering, queueInterrupt } from "./queue.ts"
import { useComposerCommands } from "./use-composer-commands.ts"
import { deliverComposerDraft, useComposerQueue } from "./use-composer-delivery.ts"
import { handleComposerKeyDown, submitComposerDraft } from "./use-composer-submit.ts"

export type ComposerProps = ConversationProps & {
  fileStatus?: React.ReactNode
  working: boolean
  recordLoaded: boolean
  /** The conversation's last finished compaction. */
  compacted?: string | undefined
  activity?: ComposerActivity | undefined
  pending: readonly Pending[]
  onSent(text: string, transmitted: string): void
  onShowUsage?(): void
  nativeQuestion?: ConversationQuestion
  onQuestionDone?(): void
  /** Lets the conversation run a native command the way the composer runs a typed one. */
  commandRunner?: { current: ((action: "compact" | "fresh") => Promise<void>) | undefined }
}

function isComposerLocked(options: {
  setup: boolean
  asking: boolean
  canType: boolean
  uploading: boolean
  busy: boolean
}): boolean {
  const blockedByPrompt = options.setup || options.asking
  const blockedByAction = !options.canType || options.uploading || options.busy
  return blockedByPrompt || blockedByAction
}

function useAutoFocusNewChat(
  on: boolean,
  inputLocked: boolean,
  purpose: ComposerProps["run"]["purpose"],
  field: string,
) {
  const focusedChat = useRef(false)
  useEffect(() => {
    const isNewChat = purpose.kind === "new-task" && purpose.type === "chat"
    if (focusedChat.current || !on || inputLocked || !isNewChat) return
    document.getElementById(field)?.focus({ preventScroll: true })
    focusedChat.current = true
  }, [on, inputLocked, purpose, field])
}

function addPickedFiles(options: {
  picked: FileList | readonly File[] | null
  locked: boolean
  canAttach: boolean
  draft: MessageDraft
  nativeQuestionId: string | undefined
  setProblem(message: string | undefined): void
  change(next: MessageDraft): void
}) {
  if (options.locked || !options.picked?.length || !options.canAttach) return
  const next = [...options.draft.files, ...Array.from(options.picked)]
  const why = pickProblem(next, { allowAnyType: true })?.replace("to a comment", "to a message")
  options.setProblem(why ?? undefined)
  if (!why)
    options.change({
      ...options.draft,
      files: next,
      id: crypto.randomUUID(),
      nativeQuestionId: options.nativeQuestionId,
    })
}

function hasAnyHeldContext(
  retained: MessageDraft | undefined,
  previous: readonly MessageDraft[],
  held: readonly { context?: MessageDraft["context"] }[],
): boolean {
  return (
    Boolean(retained?.context) ||
    previous.some((item) => item.context) ||
    held.some((item) => item.context)
  )
}

function ComposerQuestion(options: {
  run: ComposerProps["run"]
  nativeQuestion: ConversationQuestion
  answerQuestion: ComposerProps["answerQuestion"]
  send: ComposerProps["send"]
  readOnly: boolean
  canType: boolean
  onShowTerminal(): void
  onQuestionDone?: (() => void) | undefined
  draft: MessageDraft
  change(next: MessageDraft | ((before: MessageDraft) => MessageDraft)): void
  setNativeReady(ready: boolean): void
  nativeSubmit: React.RefObject<(() => void) | null>
  setNativeSending(busy: boolean): void
  latest: React.RefObject<{
    draft: MessageDraft
    change(next: MessageDraft): void
    blankAnswer: MessageDraft
  }>
}) {
  return (
    <Question
      key={`${nativeAnswerOwner(options.run)}:${options.nativeQuestion.id}`}
      question={options.nativeQuestion}
      answer={options.answerQuestion}
      send={options.send}
      readOnly={options.readOnly || !options.canType}
      onTerminal={options.onShowTerminal}
      onDone={options.onQuestionDone}
      composer={{
        text: options.draft.text,
        change: (value) => options.change((before) => ({ ...before, text: value })),
        choices: options.draft.nativeChoices,
        changeChoices: (choices, clearText) =>
          options.change((before) => ({
            ...before,
            nativeChoices: choices,
            ...(clearText ? { text: "" } : {}),
          })),
        ready: options.setNativeReady,
        submit: options.nativeSubmit,
        files: options.draft.files,
        draftId: options.draft.id,
        nativeQuestionId: options.draft.nativeQuestionId,
        busy: options.setNativeSending,
        accepted: (id) => {
          const current = options.latest.current
          if (current.draft.id === id) current.change(current.blankAnswer)
        },
      }}
    />
  )
}

export function Composer(props: ComposerProps) {
  const {
    run,
    on,
    agentName,
    active,
    readOnly,
    waiting,
    working,
    recordLoaded,
    activity,
    viewer,
    busy,
    canInterrupt,
    showInterruptControl = true,
    canResume,
    pending,
    send,
    pasteImages,
    draft: retained,
    onDraft,
    contextTarget,
    onQuestionDraft,
    queued,
    onQueued,
    attachFiles,
    onSent,
    onInterrupt,
    onTakeControl,
    onResume,
    onShowTerminal,
    onShowUsage,
    task,
    nativeQuestion,
    answerQuestion,
    onQuestionDone,
  } = props
  const holdOrdinary = !nativeQuestion && active && (run.terminalPrompt === "permission" || waiting)
  const [localPrevious, setLocalPrevious] = useState<readonly MessageDraft[]>([])
  const previous = props.keptDrafts ?? localPrevious
  const { draft, change, blankAnswer } = useComposerDraft({
    retained,
    kept: previous,
    question: nativeQuestion?.id,
    onDraft,
    onQuestionDraft,
    permission: holdOrdinary,
    nativeOwner: nativeAnswerOwner(run),
  })
  const { text, files } = draft
  const contextReady = contextMatchesOwner(draft.context, contextTarget, run)
  const deliveryOwner = useRef({ target: contextTarget, run })
  deliveryOwner.current = { target: contextTarget, run }
  const [uploading, setUploading] = useState(false)
  const sending = useRef(false)
  const picker = useRef<HTMLInputElement>(null)
  const pendingFiles = usePendingFiles(files)
  const [problem, setProblem] = useState<string>()
  const field = useId()
  const nativeSubmit = useRef<(() => void) | null>(null)
  const [nativeReady, setNativeReady] = useState(false)
  const [nativeSending, setNativeSending] = useState(false)
  const actions = useContext(ConversationActionsContext)
  // While a question or a review waits on the person, what they type answers it: it goes to the
  // agent at once (which takes it in at its next step), never into the queue behind a turn that
  // only ends when the answer arrives.
  const answering =
    nativeQuestion !== undefined || (task !== undefined && actions.awaitingYou?.(task) === true)
  // A task from before the three steps opens as files only: its ended session offers no way to continue it.
  const earlierTask = task !== undefined && actions.earlier?.(task) === true
  const delivery = useMessageDelivery()
  // An open menu in the terminal has the keyboard: every message waits until it closes.
  const terminalMenu = active && run.terminalPrompt === "menu"
  const queueing =
    terminalMenu || (working && !answering && (delivery === "queue" || !nativeSteering(run.agent)))
  const latest = useRef({ draft, change, blankAnswer })
  latest.current = { draft, change, blankAnswer }
  // An interrupt would close the menu, not stop the agent.
  const sendable = queueInterrupt(run.agent, agentName, canInterrupt && !terminalMenu)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  // What a person types now would answer the agent's question, so it waits for the terminal.
  const asking = active && (run.terminalPrompt === "permission" || (waiting && !nativeQuestion))
  const setup = active && holdsAntigravityStartup(run.agent, run.startupPrompt)
  const messageBlocked = useRef(false)
  messageBlocked.current = Boolean(nativeQuestion || asking || setup)
  const locked = isComposerLocked({
    setup,
    asking,
    canType: viewer?.canType === true,
    uploading,
    busy,
  })
  const cmds = useComposerCommands({
    run,
    on,
    active,
    readOnly,
    busy,
    working,
    locked,
    nativeSending,
    hasNativeQuestion: Boolean(nativeQuestion),
    viewer,
    draft,
    compacted: props.compacted,
    loadCommands: props.loadCommands,
    command: props.command,
    supportsCommands: props.supportsCommands,
    onChangeDraft: change,
    onShowTerminal,
    onShowUsage,
    setProblem,
  })
  if (props.commandRunner) props.commandRunner.current = (action) => cmds.executeCommand(action)
  useAutoFocusNewChat(on, cmds.inputLocked, run.purpose, field)
  const deliver = (item: MessageDraft) =>
    deliverComposerDraft(item, {
      agentName,
      messageBlocked,
      mounted,
      deliveryOwner,
      attachFiles,
      pasteImages,
      send,
      onSent,
    })
  const queue = useComposerQueue({
    run,
    task: task ?? runAskKey(run),
    agentName,
    on,
    active,
    readOnly,
    recordLoaded,
    working,
    answering,
    terminalMenu,
    hasNativeQuestion: Boolean(nativeQuestion),
    locked,
    commandBusy: cmds.commandBusy,
    busy,
    queueing,
    canResume,
    earlierTask,
    interruptible: sendable.ok,
    viewer,
    draft,
    keptDrafts: props.keptDrafts,
    localPrevious,
    setLocalPrevious,
    queued,
    onQueued,
    onUseKeptDraft: props.onUseKeptDraft,
    change,
    deliver,
    onInterrupt,
    onResume,
    mounted,
    messageBlocked,
    sending,
    uploading,
    setUploading,
    setProblem,
  })
  if (readOnly) return null
  if (!active) {
    return (
      <ComposerEnded
        run={run}
        agentName={agentName}
        text={text}
        files={files}
        problem={problem}
        busy={busy}
        commandBusy={cmds.commandBusy}
        canResume={canResume}
        earlierTask={earlierTask}
        hasCommand={Boolean(props.command)}
        viewer={viewer}
        onResume={onResume}
        onRetryFresh={() => void cmds.executeCommand("fresh", true)}
        onTakeControl={onTakeControl}
        onShowTerminal={onShowTerminal}
      />
    )
  }
  const addFiles = (picked: FileList | readonly File[] | null) =>
    addPickedFiles({
      picked,
      locked,
      canAttach: Boolean(attachFiles),
      draft,
      nativeQuestionId: nativeQuestion?.id,
      setProblem,
      change,
    })
  const submit = () =>
    submitComposerDraft({
      hasNativeQuestion: Boolean(nativeQuestion),
      nativeSubmit,
      locked,
      sending,
      commandSending: cmds.commandSending,
      draft,
      agent: run.agent,
      working,
      catalog: cmds.discovered.catalog,
      selectedSkill: cmds.selectedSkill,
      command: props.command,
      supportsCommands: props.supportsCommands,
      queueing,
      heldRef: queue.heldRef,
      closeCommands: cmds.closeCommands,
      confirmCommand: cmds.confirmCommand,
      onShowTerminal,
      updateHeld: queue.updateHeld,
      deliver,
      change,
      setUploading,
      setProblem,
    })
  const hasHeldContext = hasAnyHeldContext(retained, previous, queue.held)
  const answeringOverlay = Boolean(nativeQuestion || asking)
  return (
    <div className="cv-compose">
      {nativeQuestion ? (
        <ComposerQuestion
          run={run}
          nativeQuestion={nativeQuestion}
          answerQuestion={answerQuestion}
          send={send}
          readOnly={readOnly}
          canType={viewer?.canType === true}
          onShowTerminal={onShowTerminal}
          onQuestionDone={onQuestionDone}
          draft={draft}
          change={change}
          setNativeReady={setNativeReady}
          nativeSubmit={nativeSubmit}
          setNativeSending={setNativeSending}
          latest={latest}
        />
      ) : null}
      <ComposerNotices
        answeringOverlay={answeringOverlay}
        hasHeldContext={hasHeldContext}
        pending={pending}
        held={queue.held}
        sendable={sendable}
        menuOpen={terminalMenu}
        locked={locked}
        draftLimit={props.draftLimit}
        previousMessages={previous.filter((item) => !item.nativeQuestionId)}
        switchDraft={queue.switchDraft}
        commandNotice={cmds.commandNotice}
        commandConfirm={cmds.commandConfirm}
        commandBusy={cmds.commandBusy}
        working={working}
        problem={problem}
        contextReady={contextReady}
        onInterruptAndSend={(item) => void queue.interruptAndSend(item)}
        onRemoveHeld={queue.removeHeld}
        onCancelCommand={() => cmds.confirmCommand(undefined)}
        onExecuteCommand={() => void cmds.executeCommand()}
      />
      <ComposerForm
        field={field}
        menuId={`${field}-commands`}
        picker={picker}
        run={run}
        agentName={agentName}
        draft={draft}
        pendingFiles={pendingFiles}
        answeringOverlay={answeringOverlay}
        hasNativeQuestion={Boolean(nativeQuestion)}
        nativeReady={nativeReady}
        locked={locked}
        inputLocked={cmds.inputLocked}
        busy={busy}
        uploading={uploading}
        contextReady={contextReady}
        canAttach={Boolean(attachFiles)}
        menuOpen={cmds.menuOpen}
        catalog={cmds.discovered.catalog}
        entries={cmds.entries}
        commandSelected={cmds.commandSelected}
        commandLoading={cmds.discovered.loading}
        commandError={cmds.discovered.error}
        activity={activity}
        fileStatus={props.fileStatus}
        viewer={viewer}
        showMessageInterrupt={
          !messageBlocked.current && showInterruptControl && working && sendable.ok
        }
        queueing={queueing}
        delivery={delivery}
        onChangeDraft={change}
        onClearProblem={() => setProblem(undefined)}
        onTextChange={(value) => {
          cmds.closeCommands(false)
          cmds.selectCommand(0)
          if (cmds.selectedSkill && !value.startsWith(cmds.selectedSkill))
            cmds.selectSkill(undefined)
          change({ ...draft, text: value })
        }}
        onAddFiles={addFiles}
        onSelectCommand={cmds.chooseCommand}
        onRefreshCommands={cmds.discovered.refresh}
        onShowTerminal={onShowTerminal}
        onTakeControl={onTakeControl}
        onInterrupt={() => void onInterrupt()}
        onKeyDown={(event) =>
          handleComposerKeyDown(event, {
            menuOpen: cmds.menuOpen,
            entries: cmds.entries,
            commandSelected: cmds.commandSelected,
            going: working,
            interruptible: sendable.ok,
            closeCommands: () => cmds.closeCommands(true),
            selectCommand: cmds.selectCommand,
            chooseCommand: cmds.chooseCommand,
            onSubmit: () => void submit(),
            onInterrupt: () => void onInterrupt(),
          })
        }
        onSubmit={() => void submit()}
      />
    </div>
  )
}
