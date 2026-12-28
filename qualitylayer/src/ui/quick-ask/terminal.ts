import type { CanvasRequest } from "../../core/artifact/canvas-assignment-types.ts"
// A session shown as a terminal takes a quick message the way its Conversation would send it: the
// files are saved first, pictures pasted into the agent's input, then the words with the context
// block are typed and submitted. The agent's own terminal queues input it gets mid-turn.

import type { Attachment } from "../../core/interaction-docs/attachments.ts"
import {
  type MessageDraft,
  serializeMessageDraft,
} from "../agent-window/conversation/context-draft.ts"
import { nativeImageAttachment } from "../agent-window/terminal-images.ts"
import { markSent, useQuickAskReceiver } from "./deliver.ts"

/** The words that go to the agent: document paths first, then the message and its context. */
export function deliveryWords(item: MessageDraft, attached: readonly Attachment[]): string {
  const documents = attached.filter((file) => !nativeImageAttachment(file))
  const message = serializeMessageDraft(item).trim() || "Please review the attached files."
  return documents.length
    ? `${documents.map((file) => JSON.stringify(file.path)).join("\n")}\n\n${message}`
    : message
}

export type TerminalInput = {
  /** A menu or a request has the keyboard: words typed now would go into it. */
  menu?(): boolean
  attach?: (draft: string, files: readonly File[]) => Promise<Attachment[]>
  paste(paths: readonly string[]): Promise<boolean>
  prepareCanvas?(request: CanvasRequest, words: string): Promise<void>
  type(text: string): boolean
}

export type TerminalReceipt = { place: string; pastedImageCount: number; docCount: number }

export async function typeQuickAsk(
  item: MessageDraft,
  io: TerminalInput,
): Promise<TerminalReceipt | undefined> {
  if (io.menu?.()) throw new Error("A menu is open in the terminal. Close it, then send again.")
  const attached = item.files.length ? await io.attach?.(item.id, item.files) : []
  if (item.files.length && !attached?.length)
    throw new Error("Could not attach these files. Your words and files are kept.")
  const images = (attached ?? []).filter(nativeImageAttachment)
  if (images.length && !(await io.paste(images.map((file) => file.path))))
    throw new Error("The agent did not take the pictures. Your words and files are kept.")
  const words = deliveryWords(item, attached ?? [])
  if (item.context?.canvas) await io.prepareCanvas?.(item.context.canvas, words)
  if (!io.type(words))
    throw new Error("The terminal did not take the message. Your words and files are kept.")
  const place = item.context?.place ?? item.context?.page
  return place
    ? { place, pastedImageCount: images.length, docCount: (attached?.length ?? 0) - images.length }
    : undefined
}

/** The terminal window's side: typed in, never queued by the App. */
export function useQuickAskTerminal(
  task: string | undefined,
  enabled: boolean,
  io: TerminalInput,
  onTyped?: (receipt: TerminalReceipt) => void,
): void {
  useQuickAskReceiver(
    task,
    enabled,
    async (item) => {
      const receipt = await typeQuickAsk(item, io)
      if (receipt) onTyped?.(receipt)
      markSent(item.text)
      return { status: "delivered", where: "terminal" }
    },
    "terminal",
  )
}
