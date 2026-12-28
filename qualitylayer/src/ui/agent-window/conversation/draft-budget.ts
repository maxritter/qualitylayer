// What the App keeps of unsent messages, and how much of it at most.

import { type MessageDraft, sameDraftContent } from "./context-draft.ts"
import type { Held } from "./queue.ts"

export type RetainedQueue = {
  generation: number
  nativeSession?: string
  items: readonly Held[]
}
export type RetainedDrafts = {
  current: MessageDraft
  previous: readonly MessageDraft[]
  queue?: RetainedQueue
}
export const DRAFT_BUDGET = {
  sessions: 16,
  drafts: 32,
  textBytes: 1024 * 1024,
  fileBytes: 128 * 1024 * 1024,
} as const
const nonempty = (draft: MessageDraft) =>
  Boolean(draft.context) ||
  Object.keys(draft.nativeChoices ?? {}).length > 0 ||
  draft.text.length > 0 ||
  draft.files.length > 0
const contextText = (draft: MessageDraft) => (draft.context ? JSON.stringify(draft.context) : "")
export const all = (entry: RetainedDrafts): MessageDraft[] =>
  [entry.current, ...entry.previous, ...(entry.queue?.items ?? [])].filter(nonempty)
export function usage(values: Map<string, RetainedDrafts>) {
  const unique: MessageDraft[] = [],
    files = new Set<File>(),
    texts = new Set<string>()
  for (const entry of values.values())
    for (const draft of all(entry)) {
      if (!unique.some((value) => sameDraftContent(value, draft))) unique.push(draft)
      texts.add(draft.text)
      if (draft.context) texts.add(contextText(draft))
      if (draft.nativeChoices) texts.add(JSON.stringify(draft.nativeChoices))
      for (const file of draft.files) files.add(file)
    }
  return {
    sessions: values.size,
    drafts: unique.length,
    textBytes: [...texts].reduce((sum, text) => sum + new TextEncoder().encode(text).byteLength, 0),
    fileBytes: [...files].reduce((sum, file) => sum + file.size, 0),
  }
}
export const fits = (value: ReturnType<typeof usage>) =>
  Object.entries(DRAFT_BUDGET).every(([key, max]) => value[key as keyof typeof value] <= max)
