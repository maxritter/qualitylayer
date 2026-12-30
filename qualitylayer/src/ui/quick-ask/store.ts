import type { CanvasRequest } from "../../core/artifact/canvas-assignment-types.ts"
import type { ArtifactAnchor } from "../../core/artifact/format.ts"
// The one open quick field: where the person marked and how to describe it to the agent. Plan text, an
// artifact spot or region, and code lines all open it through `openQuickAsk`; the task's QuickAsk host
// draws it.

import { useSyncExternalStore } from "react"
import type { ContextualRequest, MessageDraft } from "../agent-window/conversation/context-draft.ts"
import type { QuickAskResult } from "./deliver.ts"

export type ScreenBox = { x: number; y: number; width: number; height: number }

/** The words of a comment that waits on its page until the person finishes editing it. */
export type NoteField = {
  save(words: { text: string; files: readonly File[]; variation: boolean }): void
  /** Where it is stored it can hold words only: no file can be put with it. */
  wordsOnly?: boolean
  /** The comment that stands here already, opened again, and the way to take it away. */
  was?: { text: string; files: readonly File[]; variation: boolean }
  remove?(): void
}

export type QuickAskMark = {
  kind: "passage" | "artifact" | "code"
  /** "Plan › Summary", "Plan and limits › Limit", "billing.ts › Lines 10–11". */
  place: string
  quote: string
  /** Where the field opens: just below the mark, in viewport pixels. */
  at: { x: number; y: number }
  /** What stays highlighted while the field is open, in viewport pixels. */
  boxes?: readonly ScreenBox[]
  /** Every chosen place, in viewport pixels: the field opens below them all, or above, never on one. */
  avoid?: readonly ScreenBox[]
  /** A spot clicked on an artifact: the pin's point. */
  pin?: { x: number; y: number }
  /** An area dragged on an artifact: its one box is drawn as a region. */
  region?: boolean
  /** Builds the full context once the person sends (hashes the shown source, names the target). */
  context(): Promise<ContextualRequest>
  canvas?: CanvasRequest
  /** Called when the field closes, sent or not (code lines drop their highlight). */
  onClose?(): void
  /** One selection on an artifact: the field keeps its words while the places change under it. */
  id?: string
  /** The place and the named parts around it, outermost first; a part widens the place to it. */
  path?: readonly string[]
  onWiden?(depth: number): void
  /** The other places chosen with Shift-click, numbered 1, 2, … before this one. */
  others?: readonly { key: string; name: string; onRemove(): void }[]
  /** Adds a place: the next click on the artifact adds instead of replacing. */
  onAddPlace?(): void
  /** + was pressed and no new place came yet. */
  adding?: boolean
  /** The change can go into a new variation instead of the page: shows where it lands. */
  onVariation?(): void
  /** Words the field starts with ("Add a state: "). */
  prefill?: string
  /** A field drawn in its own layer (the Plan's artifact preview dialog), not over the page. */
  surface?: string
  /** On a page being edited the words stay there as a comment, and Done takes them all. */
  note?: NoteField
  /** At a stop the words are kept as a comment that goes back with the decision, and not sent now. */
  keep?(draft: MessageDraft): Promise<QuickAskResult>
  /** Beside `keep` or a `note`: the person may send the words to the open session at once instead. */
  now?(draft: MessageDraft): Promise<QuickAskResult>
  /** Another way to the agent than the open session's composer (a line of the code: stored, then sent). */
  send?(draft: MessageDraft): Promise<QuickAskResult>
  /** Keep an artifact request once the selected agent receives it. */
  recordDelivery?(draft: MessageDraft, sent: QuickAskResult): Promise<QuickAskResult>
  /** No session took them (the agent works in its own window): keeps them on the task for its next read. */
  leave?(draft: MessageDraft): Promise<unknown>
  /** The place on an artifact, as a comment kept there stores it. */
  anchor?: ArtifactAnchor
  /** The words leave for the agent; then where they went: to the agent, into its panel, or nowhere. */
  onSending?(): void
  onSettled?(outcome: SendOutcome): void
}

export type SendOutcome = "sent" | "staged" | "failed"

let current: QuickAskMark | null = null
const listeners = new Set<() => void>()
const notify = () => {
  for (const listen of listeners) listen()
}

const listenTo = (listen: () => void) => {
  listeners.add(listen)
  return () => {
    listeners.delete(listen)
  }
}

export function openQuickAsk(mark: QuickAskMark): void {
  const before = current
  current = mark
  // A new mark of the same kind already replaced the old highlight (a Shift-click extends the lines,
  // a new selection replaces the text); clearing it now would drop the new one.
  if (before && before !== mark && before.kind !== mark.kind) before.onClose?.()
  notify()
}

export function closeQuickAsk(mark?: QuickAskMark): void {
  if (mark && current !== mark) return
  const before = current
  current = null
  before?.onClose?.()
  notify()
}

/** Closes the open field when it belongs to this layer (`undefined`: the page's own). */
export function closeQuickAskOn(surface: string | undefined): void {
  if (current && current.surface === surface) closeQuickAsk(current)
}

/** Words written and not sent: closing the field keeps them for the next mark, until they are sent. */
type KeptDraft = { text: string; files: readonly File[]; variation?: boolean }
let kept: KeptDraft | null = null
const setKept = (next: KeptDraft | null) => {
  const news = (next === null) !== (kept === null)
  kept = next
  if (news) notify()
}
export function keepDraft(text: string, files: readonly File[], variation = false): void {
  setKept(text.trim() || files.length ? { text, files, ...(variation ? { variation } : {}) } : null)
}
export function takeDraft(): KeptDraft | null {
  return kept
}
export function dropDraft(): void {
  setKept(null)
}

/** Whether there are words that were written and not sent, whatever they are about. */
export const useHasDraft = (): boolean =>
  useSyncExternalStore(
    listenTo,
    () => kept !== null,
    () => false,
  )

export function useQuickAskMark(): QuickAskMark | null {
  return useSyncExternalStore(
    listenTo,
    () => current,
    () => null,
  )
}

/** "sha256:…" of the source the mark was made on, so the agent knows which revision it was. */
export async function sourceRevision(source: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source))
  return `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`
}

export const clip = (text: string, n: number): string => {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat
}
