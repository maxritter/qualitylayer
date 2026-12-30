// A quick message from where the person marked (Plan text, an artifact, code lines) goes straight into
// the task's own session: the Conversation's composer sends or queues it as if typed there, and a
// session shown as a terminal gets it typed in. Whoever shows the task's session registers a receiver;
// the sender learns whether the words were delivered, queued behind the agent's turn, or failed.

import { useEffect, useRef, useSyncExternalStore } from "react"
import type { FactoryPurpose } from "../../core/run/contracts.ts"
import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import type { RunWindow } from "../run-context.tsx"
import { runTaskId } from "../runs-api.ts"
import { whenReceived } from "./received.ts"

/** Where quick messages to an artifact's own agent go: its scope, owner and file. */
export const artifactAskKey = (artifact: { scope: string; id: string; file: string }): string =>
  `artifact:${JSON.stringify([artifact.scope, artifact.id, artifact.file])}`

/** The same for the agent that changes a factory's draft. */
export const factoryAskKey = (
  factory: Pick<FactoryPurpose, "project" | "checkout" | "factory">,
): string => `factory:${JSON.stringify([factory.project, factory.checkout, factory.factory])}`

/** The key a session takes quick messages under: its task's, or the artifact it works on. */
export function runAskKey(run: RunWindow): string | undefined {
  const task = runTaskId(run)
  if (task !== undefined) return task
  if (run.purpose.kind === "factory") return factoryAskKey(run.purpose)
  return run.purpose.kind === "artifact" ? artifactAskKey(run.purpose) : undefined
}

export type QuickAskResult =
  | { status: "delivered"; where: "conversation" | "terminal" }
  /** `received`: whether the agent got it in the end, for words that stay recorded until then. */
  | { status: "queued"; where: "conversation" | "terminal"; received?: Promise<boolean> }
  /** No agent runs yet: the words wait in its panel, where starting it sends them. */
  | { status: "staged"; where: "panel" }
  /** Kept as a comment at a stop: it goes back with the person's decision, not now. */
  | { status: "kept"; where: "page" }
  | { status: "failed"; reason: string; unavailable?: true }

/** It waits in the App; words that stay recorded where they were written hear what became of them. */
export const queuedInApp = ({ id, recorded }: MessageDraft): QuickAskResult => ({
  status: "queued",
  where: "conversation",
  ...(recorded ? { received: whenReceived(id) } : {}),
})

type Receive = (draft: MessageDraft) => Promise<QuickAskResult>
/** `shown`: the task's native window is on screen now; a hidden receiver remains a fallback
 *  when none is shown. */
type Receiver = { receive: Receive; where: "conversation" | "terminal"; shown: boolean }

const receivers = new Map<string, Receiver[]>()
const waiters = new Map<string, Set<() => void>>()
const watchers = new Set<() => void>()

function register(task: string, entry: Receiver): () => void {
  const list = receivers.get(task) ?? []
  receivers.set(task, [...list, entry])
  for (const wake of waiters.get(task) ?? []) wake()
  for (const watch of watchers) watch()
  return () => {
    const rest = (receivers.get(task) ?? []).filter((other) => other !== entry)
    if (rest.length) receivers.set(task, rest)
    else receivers.delete(task)
    for (const watch of watchers) watch()
  }
}

/** The newest receiver on screen wins: the window that shows the task's session now. */
const entryOf = (task: string): Receiver | undefined => {
  const list = receivers.get(task) ?? []
  return list.filter((entry) => entry.shown).at(-1) ?? list.at(-1)
}
const receiverOf = (task: string): Receive | undefined => entryOf(task)?.receive

/** Where a message sent now would land: the task's Conversation or its Terminal (Conversation by default). */
export function useQuickAskWhere(task: string): "conversation" | "terminal" {
  return useSyncExternalStore(
    (changed) => {
      watchers.add(changed)
      return () => watchers.delete(changed)
    },
    () => entryOf(task)?.where ?? "conversation",
    () => "conversation" as const,
  )
}

// A message just sent: its turn in the Conversation carries an accent edge for a few seconds.
const sentAt = new Map<string, number>()
const FRESH_MS = 6000
const sentKey = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 400)
export function markSent(text: string): void {
  sentAt.set(sentKey(text), Date.now())
  for (const [key, at] of sentAt) if (Date.now() - at > FRESH_MS * 10) sentAt.delete(key)
}
export const sentJustNow = (text: string): boolean =>
  Date.now() - (sentAt.get(sentKey(text)) ?? 0) < FRESH_MS

function waitForReceiver(task: string, ms: number): Promise<Receive | undefined> {
  const now = receiverOf(task)
  if (now || ms <= 0) return Promise.resolve(now)
  return new Promise((resolve) => {
    const set = waiters.get(task) ?? new Set()
    const done = () => {
      clearTimeout(timer)
      set.delete(done)
      if (!set.size) waiters.delete(task)
      resolve(receiverOf(task))
    }
    const timer = setTimeout(done, ms)
    set.add(done)
    waiters.set(task, set)
  })
}

/**
 * Sends `draft` into the task's session. `show` reveals the session's panel first, so a closed sidebar
 * opens and its window mounts; the send waits a moment for it.
 */
export async function sendQuickAsk(
  task: string,
  draft: MessageDraft,
  {
    show,
    wait = 4000,
    validate,
  }: { show?: () => void; wait?: number; validate?: () => boolean } = {},
): Promise<QuickAskResult> {
  const changed: QuickAskResult = {
    status: "failed",
    reason: "The agent session changed. Your request is kept.",
  }
  if (validate && !validate()) return changed
  show?.()
  const receive = await waitForReceiver(task, wait)
  if (validate && !validate()) return changed
  if (!receive)
    return {
      status: "failed",
      reason: "No session is open for this task. Start or continue it, then send again.",
      unavailable: true,
    }
  try {
    return await receive(draft)
  } catch (cause) {
    return {
      status: "failed",
      reason: cause instanceof Error ? cause.message : "The message did not go. Try again.",
    }
  }
}

/** Words no session took are kept where the agent reads next (`leave`); without such a place they failed. */
export async function sentOrLeft(
  sent: QuickAskResult,
  leave: (() => Promise<unknown>) | undefined,
): Promise<QuickAskResult> {
  if (sent.status !== "failed" || leave === undefined) return sent
  try {
    await leave()
    return { status: "queued", where: "conversation" }
  } catch (cause) {
    return {
      status: "failed",
      reason: cause instanceof Error ? cause.message : "The message did not go. Try again.",
    }
  }
}

/** The session's side: `receive` runs for each quick message to this task while enabled. */
export function useQuickAskReceiver(
  task: string | undefined,
  enabled: boolean,
  receive: Receive,
  where: "conversation" | "terminal" = "conversation",
  shown = true,
): void {
  const latest = useRef(receive)
  latest.current = receive
  useEffect(() => {
    if (task === undefined || !enabled) return
    return register(task, { receive: (draft) => latest.current(draft), where, shown })
  }, [task, enabled, where, shown])
}
