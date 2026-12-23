// Private in-memory drafts survive question switches and optimistic card unmounts.
import { useSyncExternalStore } from "react"
import type { AnswerKind } from "../../core/items.ts"
export type QuestionDraft = {
  words: string
  files: File[]
  writing: boolean
  more: boolean
  error: string | null
  answerKind?: AnswerKind | null
  /** The choices ticked so far on a question that takes several. */
  picks: number[]
  /** The answer this draft started from (its `at`), when the person went back to it. */
  from?: number
  /** That answer's files, once they are here: the draft's `files` until the person changes them. */
  fromFiles?: File[]
}
const empty: QuestionDraft = {
  words: "",
  files: [],
  writing: false,
  more: false,
  error: null,
  picks: [],
}
const drafts = new Map<string, QuestionDraft>()
const listeners = new Set<() => void>()
const notify = () => {
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const draftFor = (key: string) => drafts.get(key) ?? empty
export function writeDraft(key: string, patch: Partial<QuestionDraft>) {
  drafts.set(key, { ...draftFor(key), ...patch })
  notify()
}
export function toggleDraftPick(key: string, index: number) {
  const { picks } = draftFor(key)
  const next = picks.includes(index) ? picks.filter((i) => i !== index) : [...picks, index]
  writeDraft(key, { picks: next.sort((a, b) => a - b), error: null })
}
export function clearDraft(key: string, expected?: QuestionDraft) {
  if (!expected || draftFor(key) === expected) {
    drafts.delete(key)
    notify()
  }
}
export function clearQuestionDrafts() {
  drafts.clear()
  notify()
}
export function useQuestionDraft(key: string) {
  return useSyncExternalStore(
    subscribe,
    () => draftFor(key),
    () => empty,
  )
}
