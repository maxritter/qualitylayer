// Validating Cockpit review actions into typed ReviewEvents.

import { randomUUID } from "node:crypto"
import { err, ok, type Result } from "../../ctx.ts"
import { ownValue } from "../own-value.ts"
import {
  DECISIONS,
  REVIEW_KINDS,
  type ReviewAction,
  type ReviewEvent,
  type ReviewSource,
} from "./threads.ts"
import { reviewAnchor } from "./threads-wire.ts"

const MAX_TEXT = 4000
const VERDICT_STATES = new Set(["approved", "changes", "commented"])

const bad = (message: string) => err({ code: "bad_args" as const, message })
const words = (value: unknown) => (typeof value === "string" ? value.trim() : "")

const refFrom = (action: { ref?: string }) =>
  typeof action.ref === "string" && action.ref !== "" && action.ref.length <= 200
    ? { ref: action.ref }
    : {}

/** A name for a thread that two people starting one at once will not share. */
export const newThreadId = () => `t${randomUUID().slice(0, 8)}`

type EventMeta = { id: string; by: string; at: number; src: ReviewSource }

function threadEvent(
  action: Extract<ReviewAction, { t: "thread" }>,
  at: EventMeta,
  thread: () => string,
): Result<ReviewEvent> {
  const anchor = reviewAnchor(action.anchor)
  const said = words(action.text)
  if (anchor === undefined)
    return bad(`expected an anchor { kind: ${REVIEW_KINDS.join(" | ")}, id }`)
  if (said === "" || said.length > MAX_TEXT)
    return bad("a thread needs words, 4000 characters at most")
  return ok({
    ...at,
    t: "thread",
    thread: action.thread ?? thread(),
    anchor,
    text: said,
    ...refFrom(action),
  })
}

function replyEvent(
  action: Extract<ReviewAction, { t: "reply" }>,
  at: EventMeta,
  known: (thread: string) => boolean,
): Result<ReviewEvent> {
  const said = words(action.text)
  if (!known(action.thread)) return bad(`the review has no thread "${action.thread}"`)
  if (said === "" || said.length > MAX_TEXT)
    return bad("a reply needs words, 4000 characters at most")
  return ok({ ...at, t: "reply", thread: action.thread, text: said, ...refFrom(action) })
}

function decisionEvent(
  action: Extract<ReviewAction, { t: "decision" }>,
  at: EventMeta,
  known: (thread: string) => boolean,
): Result<ReviewEvent> {
  if (!known(action.thread)) return bad(`the review has no thread "${action.thread}"`)
  if (!(DECISIONS as readonly unknown[]).includes(action.kind))
    return bad(`a decision is one of ${DECISIONS.join(", ")}`)
  return ok({
    ...at,
    t: "decision",
    thread: action.thread,
    kind: action.kind,
    note: words(action.note).slice(0, MAX_TEXT),
    round: typeof action.round === "number" ? action.round : 0,
    head: typeof action.head === "string" ? action.head : "",
  })
}

function verdictEvent(
  action: Extract<ReviewAction, { t: "verdict" }>,
  at: EventMeta,
): Result<ReviewEvent> {
  if (!VERDICT_STATES.has(action.state)) return bad("unknown verdict")
  const note = words(action.text)
  return ok({
    ...at,
    t: "verdict",
    state: action.state,
    ...(note !== "" ? { text: note.slice(0, MAX_TEXT) } : {}),
  })
}

/** Check what the Cockpit sent and give it its ids; the thread it names must exist. */
export function eventFrom(
  action: ReviewAction,
  made: { id: string; now: number; by: string; src: ReviewSource },
  known: (thread: string) => boolean,
  thread: () => string,
): Result<ReviewEvent> {
  const at: EventMeta = { id: made.id, by: made.by, at: made.now, src: made.src }
  const handlers: Record<ReviewAction["t"], () => Result<ReviewEvent>> = {
    thread: () => threadEvent(action as Extract<ReviewAction, { t: "thread" }>, at, thread),
    reply: () => replyEvent(action as Extract<ReviewAction, { t: "reply" }>, at, known),
    resolve: () => {
      const a = action as Extract<ReviewAction, { t: "resolve" }>
      return known(a.thread)
        ? ok({ ...at, t: "resolve", thread: a.thread })
        : bad(`the review has no thread "${a.thread}"`)
    },
    reopen: () => {
      const a = action as Extract<ReviewAction, { t: "reopen" }>
      return known(a.thread)
        ? ok({ ...at, t: "reopen", thread: a.thread })
        : bad(`the review has no thread "${a.thread}"`)
    },
    verdict: () => verdictEvent(action as Extract<ReviewAction, { t: "verdict" }>, at),
    rereview: () => {
      const to = words((action as Extract<ReviewAction, { t: "rereview" }>).to)
      return to === "" ? bad("name who to ask again") : ok({ ...at, t: "rereview", to })
    },
    decision: () => decisionEvent(action as Extract<ReviewAction, { t: "decision" }>, at, known),
  }
  const handle = ownValue(handlers, action.t)
  return handle ? handle() : bad("unknown review action")
}
