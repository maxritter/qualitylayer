import type { RefObject } from "react"
import type { Attachment } from "../../../core/interaction-docs/attachments.ts"
import type { ViewerState } from "../../../core/run/protocol.ts"
import { prepareCanvasMessage } from "../../quick-ask/canvas-message.ts"
import { markSent, type QuickAskResult, queuedInApp } from "../../quick-ask/deliver.ts"
import { deliverHeld } from "../../quick-ask/received.ts"
import { deliveryWords } from "../../quick-ask/terminal.ts"
import type { RunWindow } from "../../run-context.tsx"
import { nativeImageAttachment } from "../terminal-images.ts"
import {
  type ContextDraftTarget,
  type MessageDraft,
  serializeMessageDraft,
} from "./context-draft.ts"
import { contextMatchesOwner } from "./context-draft-store.ts"
import { followResume } from "./draft-queue.ts"
import type { Held } from "./queue.ts"

export function formatQueueFailure(cause: unknown): string {
  return cause instanceof Error
    ? cause.message.replace(
        /Your draft is kept(; try again)?\./,
        "Your message stays queued. Remove it to edit or try again.",
      )
    : "Could not send your message. It stays queued; remove it to edit or try again."
}

export async function deliverComposerDraft(
  item: MessageDraft,
  options: {
    agentName: string
    messageBlocked: RefObject<boolean>
    mounted: RefObject<boolean>
    deliveryOwner: RefObject<{ target: ContextDraftTarget | undefined; run: RunWindow }>
    attachFiles?: ((draft: string, files: readonly File[]) => Promise<Attachment[]>) | undefined
    pasteImages?: ((paths: readonly string[]) => Promise<boolean>) | undefined
    send(text: string): boolean
    onSent(text: string, transmitted: string): void
  },
): Promise<boolean> {
  const stopped = () =>
    options.messageBlocked.current ||
    !contextMatchesOwner(
      item.context,
      options.deliveryOwner.current.target,
      options.deliveryOwner.current.run,
    )
  if (stopped()) return false
  const attached = item.files.length ? await options.attachFiles?.(item.id, item.files) : []
  if (!options.mounted.current) return false
  if (item.files.length && !attached?.length)
    throw new Error("Could not attach these files. Your draft is kept.")
  const images = attached?.filter(nativeImageAttachment) ?? []
  const message = serializeMessageDraft(item).trim() || "Please review the attached files."
  const words = deliveryWords(item, attached ?? [])
  // The agent reads a pasted image asynchronously: the words and Enter follow only once it drew
  // each image, or they would go without it and the image would join the next message.
  const pasted =
    !images.length || (await options.pasteImages?.(images.map((file) => file.path))) === true
  if (!options.mounted.current || stopped()) return false
  if (pasted && item.context?.canvas) {
    await prepareCanvasMessage(item.context.canvas, words, options.deliveryOwner.current.run)
    if (!options.mounted.current || stopped()) return false
  }
  if (!pasted || !options.send(words))
    throw new Error(`${options.agentName} didn’t get the message. Your draft is kept; try again.`)
  options.onSent(message, words)
  return true
}

export function canAutoReleaseQueue(options: {
  hasNativeQuestion: boolean
  recordLoaded: boolean
  active: boolean
  working: boolean
  answering: boolean
  terminalMenu: boolean
  readOnly: boolean
  locked: boolean
  commandBusy: boolean
  queueFailed: boolean
}): boolean {
  const readyState = !options.hasNativeQuestion && options.recordLoaded && options.active
  const turnOpen = (!options.working || options.answering) && !options.terminalMenu
  const unblocked = !options.readOnly && !options.locked && !options.commandBusy
  return readyState && turnOpen && unblocked && !options.queueFailed
}

export async function drainHeldQueue(options: {
  heldRef: RefObject<readonly Held[]>
  mounted: RefObject<boolean>
  sending: RefObject<boolean>
  setUploading(value: boolean): void
  deliver(item: MessageDraft): Promise<boolean>
  updateHeld(next: (list: readonly Held[]) => readonly Held[]): boolean
  onQueueFailure(cause: unknown): void
}): Promise<void> {
  options.sending.current = true
  options.setUploading(true)
  try {
    while (options.heldRef.current.length > 0) {
      const [item] = options.heldRef.current
      if (!item) break
      try {
        if (!(await deliverHeld(item, options.deliver))) break
        if (!options.updateHeld((list) => list.filter((entry) => entry.id !== item.id))) break
      } catch (cause) {
        if (options.mounted.current) options.onQueueFailure(cause)
        break
      }
    }
  } finally {
    options.sending.current = false
    options.setUploading(false)
  }
}

export async function interruptAndDeliverHeld(
  item: Held,
  options: {
    sending: RefObject<boolean>
    locked: boolean
    interruptible: boolean
    messageBlocked: RefObject<boolean>
    mounted: RefObject<boolean>
    onInterrupt(): Promise<boolean | undefined> | boolean | undefined
    setUploading(value: boolean): void
    deliver(draft: MessageDraft): Promise<boolean>
    updateHeld(next: (list: readonly Held[]) => readonly Held[]): boolean
    onQueueFailure(cause: unknown): void
  },
): Promise<void> {
  if (
    options.sending.current ||
    options.locked ||
    !options.interruptible ||
    options.messageBlocked.current
  )
    return
  options.sending.current = true
  try {
    // The interrupt goes first; only an interrupt that went through lets the words follow it.
    if ((await options.onInterrupt()) === false || !options.mounted.current) return
    options.setUploading(true)
    try {
      if (await deliverHeld(item, options.deliver))
        options.updateHeld((list) => list.filter((entry) => entry.id !== item.id))
    } catch (cause) {
      if (options.mounted.current) options.onQueueFailure(cause)
    }
  } finally {
    options.sending.current = false
    options.setUploading(false)
  }
}

type Resuming = {
  run: Pick<RunWindow, "id">
  onResume(): Promise<boolean | undefined> | undefined
  hold(draft: Omit<Held, "key">): boolean
}
const FULL: QuickAskResult = {
  status: "failed",
  reason: "The draft limit is full. Send or remove a draft first.",
}

function quickAskWhileStopped(
  item: MessageDraft,
  options: Resuming & {
    canResume: boolean
    earlierTask: boolean
    task: string | undefined
    agentName: string
  },
): QuickAskResult {
  if (!options.canResume || options.earlierTask || options.task === undefined)
    return {
      status: "failed",
      reason: `${options.agentName} stopped. Continue the task, then send again.`,
    }
  // The planner (or builder) wakes by being sent the message: the session resumes and takes it.
  if (!options.hold({ ...item, resumes: true })) return FULL
  followResume(options.run.id, options.onResume())
  return queuedInApp(item)
}

async function deliverQuickAskNow(
  item: MessageDraft,
  options: {
    agentName: string
    sending: RefObject<boolean>
    setUploading(value: boolean): void
    deliver(draft: MessageDraft): Promise<boolean>
  },
): Promise<QuickAskResult> {
  options.sending.current = true
  options.setUploading(true)
  try {
    if (!(await options.deliver(item)))
      return {
        status: "failed",
        reason: `${options.agentName} didn’t get the message. Try again.`,
      }
    markSent(item.text)
    return { status: "delivered", where: "conversation" }
  } finally {
    options.sending.current = false
    options.setUploading(false)
  }
}

export async function receiveQuickAskMessage(
  item: MessageDraft,
  options: Resuming & {
    active: boolean
    canResume: boolean
    earlierTask: boolean
    task: string | undefined
    agentName: string
    viewer: ViewerState | undefined
    queueing: boolean
    messageBlocked: RefObject<boolean>
    sending: RefObject<boolean>
    uploading: boolean
    busy: boolean
    setUploading(value: boolean): void
    deliver(draft: MessageDraft): Promise<boolean>
  },
): Promise<QuickAskResult> {
  if (!options.active) return quickAskWhileStopped(item, options)
  if (options.viewer?.canType !== true)
    return {
      status: "failed",
      reason: "Another window controls this session. Take control, then send.",
    }
  const waitingToSend = options.queueing || options.messageBlocked.current
  const busySending = options.sending.current || options.uploading || options.busy
  if (waitingToSend || busySending) {
    return options.hold(item) ? queuedInApp(item) : FULL
  }
  return deliverQuickAskNow(item, options)
}
