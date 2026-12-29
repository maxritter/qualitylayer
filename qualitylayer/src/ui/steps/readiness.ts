import { shellStatus } from "../../core/interaction-shell/status.ts"
import { agoShort } from "../../core/live/liveness.ts"
import type { TaskDetail } from "../api.ts"
import { stripHtmlComments } from "../step-page/strip-comments.ts"

const QUIET_THINKING_MS = 15_000
const GENERIC_HOOK_WORDS = new Set(["you wrote to it", "its turn ended", "the session ended"])

/** A draft names work only while an attached agent is actually working or quietly thinking. */
export function stepIsWorking(task: TaskDetail, now = Date.now()): boolean {
  const attached =
    task.session != null ||
    task.live?.signals != null ||
    task.helpers.some((helper) => helper.state === "running")
  if (!attached) return false
  const status = shellStatus(task, now)
  if (status.state === "working") return true
  return (
    status.state === "quiet" && status.doing !== "No active turn" && status.signals?.limit == null
  )
}

function quietThinkingText(task: TaskDetail, now: number): string | null {
  const signals = task.live?.signals
  if (signals?.modelWaiting !== true || signals.tool != null) return null
  const last = shellStatus(task, now).lastActivity
  if (last === null) return null
  const age = Math.max(0, now - last)
  return age >= QUIET_THINKING_MS ? `Thinking for ${agoShort(age)}` : null
}

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1)

function fallbackActivity(task: TaskDetail): string | undefined {
  const hook = task.live?.signals?.hook
  const words = hook?.event !== "SessionEnd" ? hook?.words?.trim() || null : null
  if (words !== null && !GENERIC_HOOK_WORDS.has(words)) return sentence(words)
  return task.helpers.find((one) => one.state === "running")?.line?.trim() || undefined
}

/** The tool that runs, how long the model thinks, or what it did last. */
export const doingWords = (task: TaskDetail, now: number): string | undefined =>
  task.live?.signals?.tool?.words?.trim() || quietThinkingText(task, now) || fallbackActivity(task)

/** Concise live activity line for a step still being written, or undefined when none is active. */
export function stepActivity(task: TaskDetail, now = Date.now()): string | undefined {
  if (!stepIsWorking(task, now)) return undefined
  const todo = task.live?.signals?.todo?.items.find((item) => item.state === "now")?.text.trim()
  if (!todo) return doingWords(task, now)
  const detail = task.live?.signals?.tool?.words?.trim() || quietThinkingText(task, now)
  return detail && detail !== todo ? `${todo} · ${detail}` : todo
}

/** The words name something: a step or card still being written has only its number. */
export const isNamed = (title: string, fallback: string): boolean => {
  const label =
    stripHtmlComments(title, true)
      .replace(/[`*_~]/g, "")
      .match(/[\p{L}\p{N}](?:[\s\S]*[\p{L}\p{N}])?/u)?.[0] ?? ""
  return (
    /[\p{L}\p{N}]/u.test(label) &&
    label.toLowerCase() !== fallback.toLowerCase() &&
    !/^(?:untitled|(?:slice\s*|task\s*)?(?:T\d+|\d+))$/i.test(label)
  )
}
