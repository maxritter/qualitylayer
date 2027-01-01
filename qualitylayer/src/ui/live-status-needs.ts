import { flattenItems } from "../core/items.ts"
import type { Liveness } from "../core/live/liveness.ts"
import type { Need } from "../core/need/need.ts"
import type { Status, StatusInput, StatusMaker, StatusTarget } from "./live-status.ts"
import { questionOf, shortNeed } from "./live-status.ts"
import { agentWaiting, askingYou, decidedGate, fileOf, pendingGate, waitsOnItems } from "./model.ts"

const MIN = 60_000
const minutes = (ms: number) => `${Math.max(1, Math.round(ms / MIN))} min`

type NeedsMaker = (row: string, target: StatusTarget | null) => Status

const needsBuilder =
  (make: StatusMaker): NeedsMaker =>
  (row, target) =>
    make({
      state: "needs-you",
      target,
      row: { mark: "you", words: row, tone: "amb", group: "you" },
    })

function pendingGateStatus(
  pending: ReturnType<typeof pendingGate>,
  hasQuestion: boolean,
  needsYou: NeedsMaker,
): Status | null {
  if (pending === null) return null
  return pending === "final"
    ? needsYou("Approve the result", { kind: "view", view: "verify" })
    : needsYou(
        "Review the Plan",
        hasQuestion ? { kind: "question" } : { kind: "view", view: pending },
      )
}

function questionOrGateStatus(opts: {
  task: StatusInput
  name: string
  liveness: Liveness
  resume: string
  make: StatusMaker
  needsYou: NeedsMaker
}): Status | null {
  const { task, name, liveness, resume, make, needsYou } = opts
  const question = questionOf(task)
  if (question !== null && question.stopped !== null) {
    return make({
      state: "stopped",
      target: { kind: "question" },
      command: resume,
      row: {
        mark: "you",
        words: `Q${question.number} · ${name} stopped waiting`,
        tone: "amb",
        group: "you",
      },
    })
  }
  if (question !== null && question.looking === true) {
    return make({
      state: "working",
      row: {
        mark: "agent",
        words: `Looking into Q${question.number}`,
        tone: null,
        group: "running",
      },
    })
  }
  const pending = pendingGate(task)
  if (question !== null && question.gate === null && pending === null) {
    const ahead = question.ahead
    const waits = liveness.state === "stopped" ? "waits for you" : `${name} waits`
    return needsYou(
      `Q${question.number} · ${ahead !== null && ahead > 0 ? `about ${ahead} to come` : waits}`,
      { kind: "question" },
    )
  }
  return pendingGateStatus(pending, question !== null, needsYou)
}

function needOrRefusalStatus(opts: {
  task: StatusInput
  make: StatusMaker
  needsYou: NeedsMaker
}): Status | null {
  const { task, make, needsYou } = opts
  const needs = (task.live?.needs ?? []).filter((n: Need) => n.state !== "resolved")
  const waitedFor = needs.find((n) => n.waiting !== null)
  if (waitedFor !== undefined) {
    return make({
      state: "needs-you",
      target: { kind: "need", for: waitedFor.for },
      row: {
        mark: "you",
        words: `The build waits · ${shortNeed(waitedFor.what)}`,
        tone: "amb",
        group: "you",
      },
    })
  }
  const need = needs[0]
  if (need !== undefined) {
    return make({
      state: "needs-you",
      target: { kind: "need", for: need.for },
      row: {
        mark: "you",
        words: `${shortNeed(need.what)} · build goes on`,
        tone: "amb",
        group: "you",
      },
    })
  }
  const refusal = task.live?.refusal ?? null
  return refusal !== null && refusal.count >= 2 ? needsYou("Refused twice · your call", null) : null
}

function decisionOrItemStatus(opts: {
  task: StatusInput
  name: string
  now: number
  resume: string
  make: StatusMaker
  needsYou: NeedsMaker
}): Status | null {
  const { task, name, now, resume, make, needsYou } = opts
  if (decidedGate(task) !== null && !agentWaiting(task, now)) {
    return make({
      state: "your-move",
      command: resume,
      row: { mark: "you", words: "Your move · continue", tone: "amb", group: "you" },
    })
  }
  if (askingYou(task, now)) {
    return make({
      state: "your-move",
      row: { mark: "you", words: `Answer in ${name}`, tone: "amb", group: "you" },
    })
  }
  if (!waitsOnItems(task)) return null
  const items = task.openItems ?? 0
  const point =
    "items" in task && Array.isArray(task.items)
      ? flattenItems(task.items ?? []).find(
          (item) => /^plan:done:1:\d+$/.test(item.id) && item.state === "open",
        )
      : undefined
  return needsYou(
    `${items} ${items === 1 ? "item waits" : "items wait"}`,
    point !== undefined ? { kind: "item", id: point.id, view: fileOf(task, "plan") } : null,
  )
}

export function needsOrWaitingStatus(opts: {
  task: StatusInput
  name: string
  liveness: Liveness
  now: number
  resume: string
  make: StatusMaker
}): Status | null {
  const needsYou = needsBuilder(opts.make)
  return (
    questionOrGateStatus({ ...opts, needsYou }) ??
    needOrRefusalStatus({ ...opts, needsYou }) ??
    decisionOrItemStatus({ ...opts, needsYou })
  )
}

export function quietOrIdleStatus(opts: {
  task: StatusInput
  name: string
  liveness: Liveness
  resume: string
  make: StatusMaker
  held: boolean
}): Status | null {
  const { task, name, liveness, resume, make, held } = opts
  if (liveness.state === "turn-end" && !held) {
    return make({
      state: "your-move",
      row: { mark: "you", words: `Open ${name}`, tone: "amb", group: "you" },
    })
  }
  if (liveness.state === "quiet" && liveness.long) {
    const quiet = minutes(liveness.quietFor)
    return make({
      state: "your-move",
      command: resume,
      row: { mark: "stop", words: `No news for ${quiet}`, tone: "amb", group: "you" },
    })
  }
  const refusal = task.live?.refusal ?? null
  if (refusal !== null) {
    return make({
      state: "error",
      row: { mark: "err", words: `${refusal.lead} · being fixed`, tone: "red", group: "running" },
    })
  }
  if (liveness.state === "quiet") {
    const quiet = minutes(liveness.quietFor)
    return make({
      state: "quiet",
      row: { mark: "quiet", words: `No news for ${quiet}`, tone: null, group: "running" },
    })
  }
  return liveness.state === "none" && task.session === null
    ? make({
        state: "quiet",
        command: resume,
        row: {
          mark: "quiet",
          words: "No session yet",
          tone: null,
          group: task.stage === "implement" || task.stage === "verify" ? "you" : "running",
        },
      })
    : null
}
