import { type RefObject, useEffect, useRef, useState } from "react"
import type { ViewerState } from "../../../core/run/protocol.ts"
import { useQuickAskReceiver } from "../../quick-ask/deliver.ts"
import { settle } from "../../quick-ask/received.ts"
import type { RunWindow } from "../../run-context.tsx"
import {
  canAutoReleaseQueue,
  deliverComposerDraft,
  drainHeldQueue,
  formatQueueFailure,
  interruptAndDeliverHeld,
  receiveQuickAskMessage,
} from "./composer-delivery-ops.ts"
import type { MessageDraft } from "./context-draft.ts"
import { retainDrafts } from "./draft-handoff.ts"
import { restoreHeld } from "./draft-queue.ts"
import type { Held } from "./queue.ts"

export { deliverComposerDraft }

function persistLocalHeld(options: {
  run: RunWindow
  draft: MessageDraft
  localPrevious: readonly MessageDraft[]
  items: readonly Held[]
  nextDraft?: MessageDraft | undefined
  kept: readonly MessageDraft[]
  setHeld(items: readonly Held[]): void
  setLocalPrevious(next: readonly MessageDraft[]): void
  change(next: MessageDraft): void
}): boolean {
  const mergedPrevious = [...options.localPrevious, ...options.kept]
  const saved = retainDrafts(options.run.id, {
    current: options.nextDraft ?? options.draft,
    previous: mergedPrevious,
    queue: {
      generation: options.run.generation,
      nativeSession: options.run.nativeSession,
      items: options.items,
    },
  })
  if (!saved) return false
  options.setHeld(options.items)
  options.setLocalPrevious(mergedPrevious)
  if (options.nextDraft) options.change(options.nextDraft)
  return true
}

function switchLocalStoredDraft(options: {
  run: RunWindow
  draft: MessageDraft
  localPrevious: readonly MessageDraft[]
  held: readonly Held[]
  setLocalPrevious(next: readonly MessageDraft[]): void
  change(next: MessageDraft): void
}): void {
  const next = options.localPrevious.find((item) => !item.nativeQuestionId)
  if (!next) return
  const nextPrevious = [...options.localPrevious.filter((item) => item !== next), options.draft]
  const saved = retainDrafts(options.run.id, {
    current: next,
    previous: nextPrevious,
    queue: {
      generation: options.run.generation,
      nativeSession: options.run.nativeSession,
      items: options.held,
    },
  })
  if (!saved) return
  options.setLocalPrevious(nextPrevious)
  options.change(next)
}

export function useComposerQueue(options: {
  run: RunWindow
  task: string | undefined
  agentName: string
  on: boolean
  active: boolean
  readOnly: boolean
  recordLoaded: boolean
  working: boolean
  answering: boolean
  terminalMenu: boolean
  hasNativeQuestion: boolean
  locked: boolean
  commandBusy: boolean
  busy: boolean
  queueing: boolean
  canResume: boolean
  earlierTask: boolean
  interruptible: boolean
  viewer: ViewerState | undefined
  draft: MessageDraft
  keptDrafts?: readonly MessageDraft[] | undefined
  localPrevious: readonly MessageDraft[]
  setLocalPrevious(next: readonly MessageDraft[]): void
  queued?: readonly Held[] | undefined
  onQueued?:
    | ((items: readonly Held[], draft?: MessageDraft, kept?: readonly MessageDraft[]) => boolean)
    | undefined
  onUseKeptDraft?: (() => void) | undefined
  change(next: MessageDraft): void
  deliver(item: MessageDraft): Promise<boolean>
  onInterrupt(): Promise<boolean | undefined> | boolean | undefined
  onResume(): Promise<boolean | undefined> | undefined
  mounted: RefObject<boolean>
  messageBlocked: RefObject<boolean>
  sending: RefObject<boolean>
  uploading: boolean
  setUploading(value: boolean): void
  setProblem(message: string | undefined): void
}) {
  const { localPrevious, setLocalPrevious } = options
  const [localHeld, setHeld] = useState<readonly Held[]>([])
  const [queueFailed, setQueueFailed] = useState(false)
  const previous = options.keptDrafts ?? localPrevious
  const held = options.queued ?? localHeld
  const heldRef = useRef(held)
  heldRef.current = held

  const updateHeld = (
    next: (list: readonly Held[]) => readonly Held[],
    nextDraft?: MessageDraft,
    kept: readonly MessageDraft[] = [],
  ): boolean => {
    const items = next(heldRef.current)
    const saved = options.onQueued
      ? options.onQueued(items, nextDraft, kept)
      : persistLocalHeld({
          run: options.run,
          draft: options.draft,
          localPrevious,
          items,
          nextDraft,
          kept,
          setHeld,
          setLocalPrevious,
          change: options.change,
        })
    if (saved) heldRef.current = items
    return saved
  }

  const onQueueFailure = (cause: unknown) => {
    setQueueFailed(true)
    options.setProblem(formatQueueFailure(cause))
  }

  const mayRelease = canAutoReleaseQueue({ ...options, queueFailed })

  // biome-ignore lint/correctness/useExhaustiveDependencies: the release reads the latest props; only the turn's end and a new held message start it.
  useEffect(() => {
    if (mayRelease && held.length > 0 && !options.sending.current) {
      void drainHeldQueue({
        heldRef,
        mounted: options.mounted,
        sending: options.sending,
        setUploading: options.setUploading,
        deliver: options.deliver,
        updateHeld,
        onQueueFailure,
      })
    }
  }, [mayRelease, held])

  const interruptAndSend = (item: Held) =>
    interruptAndDeliverHeld(item, {
      ...options,
      updateHeld,
      onQueueFailure,
    })

  const removeHeld = (item: Held) => {
    // Words that are still where they were written do not come into the composer too.
    const restored = item.recorded ? undefined : restoreHeld(options.draft, [item])
    if (
      updateHeld(
        (list) => list.filter((entry) => entry.key !== item.key),
        restored?.current,
        restored?.previous,
      )
    ) {
      settle(item.id, false)
      options.setProblem(undefined)
      setQueueFailed(false)
    }
  }

  const hold = (item: Omit<Held, "key">): boolean => {
    const key = (heldRef.current.at(-1)?.key ?? 0) + 1
    return updateHeld((list) => [...list, { ...item, key }])
  }

  useQuickAskReceiver(
    options.task,
    !options.readOnly && options.recordLoaded,
    (item) => receiveQuickAskMessage(item, { ...options, hold }),
    "conversation",
    options.on,
  )

  const switchLocalDraft = () =>
    switchLocalStoredDraft({
      run: options.run,
      draft: options.draft,
      localPrevious,
      held: heldRef.current,
      setLocalPrevious,
      change: options.change,
    })

  const switchDraft =
    options.onUseKeptDraft ?? (options.keptDrafts === undefined ? switchLocalDraft : undefined)

  return { previous, held, heldRef, updateHeld, interruptAndSend, removeHeld, switchDraft }
}
