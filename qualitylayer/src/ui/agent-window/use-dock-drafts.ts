import { type RefObject, useCallback, useEffect, useRef, useState } from "react"
import { letGo } from "../quick-ask/received.ts"
import type { RunWindow } from "../run-context.tsx"
import { runTaskId } from "../runs-api.ts"
import { withExternalMessage, withQuestionDraft } from "./conversation/composer-draft.ts"
import {
  type ContextDraftTarget,
  emptyMessageDraft,
  type MessageDraft,
} from "./conversation/context-draft.ts"
import { useContextDraftHandoff } from "./conversation/context-draft-store.ts"
import {
  completeDraftHandoff,
  onDraftBudget,
  onDraftHandoff,
  type RetainedDrafts,
  type RetainedQueue,
  releaseDraftHandoff,
  reserveDraftHandoff,
  retainDrafts,
  retainedDrafts,
} from "./conversation/draft-handoff.ts"
import { followSession } from "./conversation/draft-queue.ts"
import type { Held } from "./conversation/queue.ts"
import { useConversationSay } from "./conversation-say.ts"
import type { TerminalView } from "./view.ts"

export async function runFreshHandoff(options: {
  source: RunWindow
  terminal: TerminalView | undefined
  entry: RetainedDrafts
  remember(entry: RetainedDrafts): boolean
  refresh(): Promise<void>
  select(id: string): void
  resetDrafts(empty: RetainedDrafts): void
}): Promise<boolean> {
  const { source, terminal, entry } = options
  const sequence =
    source.acceptedStopSequence ??
    (source.fresh?.generation === source.generation ? source.fresh.sequence : undefined)
  if (!sequence || !terminal?.fresh)
    throw new Error("This session has no verified fresh boundary. Use Terminal instead.")
  if (!options.remember(entry))
    throw new Error(
      "The draft cache is full. Send or remove a draft before starting fresh; this conversation stays open.",
    )
  const reservation = reserveDraftHandoff(entry)
  if (!reservation)
    throw new Error(
      "The draft cache is full. Send or remove a saved draft before starting fresh; this conversation stays open.",
    )
  try {
    const result = await terminal.fresh(sequence)
    await options.refresh()
    if (result.status !== "started") throw new Error(result.message)
    completeDraftHandoff(reservation, result.run, {
      current: {
        ...entry.current,
        id: crypto.randomUUID(),
        text: /^\/[^\s]*$/.test(entry.current.text.trim()) ? "" : entry.current.text,
        files: [...entry.current.files],
      },
      previous: [...entry.previous, ...letGo(entry.queue?.items)],
    })
    const empty = { current: emptyMessageDraft(), previous: [] }
    options.resetDrafts(empty)
    options.select(result.run)
    return true
  } finally {
    releaseDraftHandoff(reservation)
  }
}

function nextKeptDraftEntry(entry: RetainedDrafts): RetainedDrafts | undefined {
  const next = entry.previous.find((item) => !item.nativeQuestionId)
  if (!next) return undefined
  const remaining = entry.previous.filter((item) => item !== next)
  const current = entry.current
  const previous = [...remaining, ...(current.text || current.files.length ? [current] : [])]
  return { ...entry, current: next, previous }
}

function nextQueuedEntry(options: {
  run: RunWindow
  currentRun: RunWindow
  entry: RetainedDrafts
  items: readonly Held[]
  draft?: MessageDraft | undefined
  kept: readonly MessageDraft[]
}): RetainedDrafts | undefined {
  if (
    options.currentRun.generation !== options.run.generation ||
    options.currentRun.nativeSession !== options.run.nativeSession
  )
    return undefined
  const queue = options.items.length
    ? {
        generation: options.run.generation,
        nativeSession: options.run.nativeSession,
        items: options.items,
      }
    : undefined
  return {
    ...options.entry,
    queue,
    current: options.draft ?? options.entry.current,
    previous: [...options.entry.previous, ...options.kept],
  }
}

function useDraftLifecycleSync(options: {
  run: RunWindow
  readOnly: boolean
  messageQueue: RetainedQueue | undefined
  applyIncoming(incoming: RetainedDrafts): void
  clearBudgetLimit(): void
  changeMessageDraft(next: MessageDraft | ((before: MessageDraft) => MessageDraft)): void
}) {
  const { run, readOnly, messageQueue, applyIncoming, clearBudgetLimit } = options
  const { changeMessageDraft } = options

  useEffect(() => {
    if (readOnly) return
    const offBudget = onDraftBudget(clearBudgetLimit)
    const offHandoff = onDraftHandoff(run.id, applyIncoming)
    return () => {
      offBudget()
      offHandoff()
    }
  }, [run.id, readOnly, applyIncoming, clearBudgetLimit])

  const { id, generation, nativeSession, status } = run
  // biome-ignore lint/correctness/useExhaustiveDependencies: another queue is looked at again
  useEffect(() => {
    if (!readOnly) followSession({ id, generation, nativeSession, status })
  }, [messageQueue, readOnly, id, generation, nativeSession, status])

  const draftGeneration = useRef(run.generation)
  useEffect(() => {
    if (draftGeneration.current === run.generation) return
    draftGeneration.current = run.generation
    changeMessageDraft((before) => ({ ...before, id: crypto.randomUUID() }))
  }, [run.generation, changeMessageDraft])
}

function useRetainedDraftStore(runId: string, readOnly: boolean) {
  const cached = !readOnly ? retainedDrafts(runId) : undefined
  const [messageDraft, setMessageDraft] = useState(() => cached?.current ?? emptyMessageDraft())
  const [keptDrafts, setKeptDrafts] = useState<readonly MessageDraft[]>(
    () => cached?.previous ?? [],
  )
  const [draftLimit, setDraftLimit] = useState(false)
  const [messageQueue, setMessageQueue] = useState<RetainedQueue | undefined>(cached?.queue)
  const entryRef = useRef<RetainedDrafts>({
    current: messageDraft,
    previous: keptDrafts,
    queue: messageQueue,
  })
  entryRef.current = { current: messageDraft, previous: keptDrafts, queue: messageQueue }
  const draftRef = useRef(messageDraft)
  draftRef.current = messageDraft

  const remember = useCallback(
    (entry: RetainedDrafts) => {
      if (readOnly) return true
      const saved = retainDrafts(runId, entry)
      setDraftLimit(!saved)
      return saved
    },
    [runId, readOnly],
  )

  const commitEntry = useCallback(
    (entry: RetainedDrafts, includeQueue = false): boolean => {
      const ok = remember(entry)
      if (ok) {
        entryRef.current = entry
        draftRef.current = entry.current
        setMessageDraft(entry.current)
        setKeptDrafts(entry.previous)
        if (includeQueue) setMessageQueue(entry.queue)
      }
      return ok
    },
    [remember],
  )

  const applyIncoming = useCallback(
    (incoming: RetainedDrafts) => {
      entryRef.current = incoming
      draftRef.current = incoming.current
      setMessageDraft(incoming.current)
      setKeptDrafts(incoming.previous)
      setMessageQueue(incoming.queue)
      remember(incoming)
    },
    [remember],
  )

  const changeMessageDraft = useCallback(
    (next: MessageDraft | ((before: MessageDraft) => MessageDraft)) => {
      const value = typeof next === "function" ? next(entryRef.current.current) : next
      const entry = { ...entryRef.current, current: value }
      if (remember(entry)) {
        draftRef.current = value
        entryRef.current = entry
        setMessageDraft(value)
      }
    },
    [remember],
  )

  return {
    messageDraft,
    keptDrafts,
    draftLimit,
    setDraftLimit,
    messageQueue,
    entryRef,
    draftRef,
    remember,
    commitEntry,
    applyIncoming,
    changeMessageDraft,
  }
}

export function useDockDrafts(options: {
  run: RunWindow
  currentRun: RefObject<RunWindow>
  contextTarget?: ContextDraftTarget | undefined
  visible: boolean
  readOnly: boolean
  plainShell: boolean
  onContextOpened(): void
}) {
  const { run, currentRun, contextTarget, visible, readOnly, plainShell, onContextOpened } = options
  const store = useRetainedDraftStore(run.id, readOnly)
  const { commitEntry, setDraftLimit } = store

  const takeExternalMessage = useCallback(
    (text: string) => commitEntry(withExternalMessage(store.entryRef.current, text)),
    [commitEntry, store.entryRef],
  )
  useConversationSay(runTaskId(run), visible && !readOnly, takeExternalMessage)

  const clearBudgetLimit = useCallback(() => setDraftLimit(false), [setDraftLimit])
  useDraftLifecycleSync({
    run,
    readOnly,
    messageQueue: store.messageQueue,
    applyIncoming: store.applyIncoming,
    clearBudgetLimit,
    changeMessageDraft: store.changeMessageDraft,
  })

  const contextLimited = useCallback(() => setDraftLimit(true), [setDraftLimit])
  useContextDraftHandoff(
    contextTarget,
    run,
    visible && !readOnly && !plainShell,
    onContextOpened,
    contextLimited,
  )

  const changeMessageQueue = (
    items: readonly Held[],
    draft?: MessageDraft,
    kept: readonly MessageDraft[] = [],
  ): boolean => {
    const entry = nextQueuedEntry({
      run,
      currentRun: currentRun.current,
      entry: store.entryRef.current,
      items,
      draft,
      kept,
    })
    return entry ? commitEntry(entry, true) : false
  }

  const changeQuestionDraft = (draft: MessageDraft) => {
    commitEntry(withQuestionDraft(store.entryRef.current, draft))
  }

  const useKeptDraft = () => {
    const entry = nextKeptDraftEntry(store.entryRef.current)
    if (entry) commitEntry(entry)
  }

  return {
    messageDraft: store.messageDraft,
    keptDrafts: store.keptDrafts,
    draftLimit: store.draftLimit,
    messageQueue: store.messageQueue,
    entryRef: store.entryRef,
    draftRef: store.draftRef,
    remember: store.remember,
    commitEntry,
    changeMessageDraft: store.changeMessageDraft,
    changeMessageQueue,
    changeQuestionDraft,
    useKeptDraft: store.keptDrafts.length ? useKeptDraft : undefined,
  }
}
