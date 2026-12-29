import { flattenItems } from "../core/items.ts"
import type { Liveness } from "../core/live/liveness.ts"
import type { Need } from "../core/need/need.ts"
import type { Status, StatusInput, StatusMaker, StatusTarget } from "./live-status.ts"
import { questionOf, shortNeed, withoutNeedScope } from "./live-status.ts"
import { agentWaiting, askingYou, decidedGate, fileOf, pendingGate, waitsOnItems } from "./model.ts"

const MIN = 60_000
const minutes = (ms: number) => `${Math.max(1, Math.round(ms / MIN))} min`

function twiceWords(lead: string): string {
  const what = lead.replace(/(?<!\s)\s+refused$/i, "")
  if (what === lead) return `${lead} twice`
  return `${what === "Plan" ? "the Plan" : what} was refused twice`
}

type NeedsMaker = (
  text: string,
  short: string,
  row: string,
  target: StatusTarget | null,
  meta?: string | null,
) => Status

function makeNeedsBuilder(name: string, liveness: Liveness, make: StatusMaker): NeedsMaker {
  return (text, short, row, target, meta = null) =>
    make({
      state: "needs-you",
      kind: "you",
      icon: "go",
      text: `Needs you · ${text}`,
      short: `Needs you · ${short}`,
      meta:
        meta ??
        (["working", "quiet"].includes(liveness.state) ? `${name} ${liveness.state}` : null),
      shortMeta: meta,
      target,
      row: { mark: "you", words: row, tone: "amb", group: "you" },
    })
}

function pendingGateStatus(
  task: StatusInput,
  pending: ReturnType<typeof pendingGate>,
  hasQuestion: boolean,
  needsYou: NeedsMaker,
): Status | null {
  if (pending === null) return null
  const items = task.openItems ?? 0
  return pending === "final"
    ? needsYou(
        "approve the result",
        "approve the result",
        "Approve the result",
        { kind: "view", view: "verify" },
        items > 0 ? `${items} ${items === 1 ? "item" : "items"}` : null,
      )
    : needsYou(
        "review the Plan",
        "review the Plan",
        "Review the Plan",
        hasQuestion ? { kind: "question" } : { kind: "view", view: pending },
        items > 0 ? `${items} ${items === 1 ? "decision" : "decisions"}` : null,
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
      kind: "move",
      icon: "unplug",
      lead: `${name} stopped waiting`,
      text: "your answer is kept",
      short: "Stopped waiting",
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
      kind: "work",
      icon: "spin",
      agent: name,
      text: `looking into question ${question.number}`,
      short: `Looking into question ${question.number}`,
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
      `question ${question.number}`,
      `question ${question.number}`,
      `Q${question.number} · ${ahead !== null && ahead > 0 ? `about ${ahead} to come` : waits}`,
      { kind: "question" },
      waits,
    )
  }
  return pendingGateStatus(task, pending, question !== null, needsYou)
}

function needOrRefusalStatus(opts: {
  task: StatusInput
  now: number
  make: StatusMaker
  needsYou: NeedsMaker
}): Status | null {
  const { task, now, make, needsYou } = opts
  const needs = (task.live?.needs ?? []).filter((n: Need) => n.state !== "resolved")
  const waitedFor = needs.find((n) => n.waiting !== null)
  if (waitedFor !== undefined) {
    const since = minutes(now - (waitedFor.waiting ?? now))
    return make({
      state: "needs-you",
      kind: "you",
      icon: "hour",
      text: `The build waits for you · ${withoutNeedScope(waitedFor.what).replace(/^./, (c) => c.toLowerCase())}`,
      short: `The build waits · ${shortNeed(waitedFor.what)}`,
      meta: since,
      shortMeta: since,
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
      kind: "you",
      icon: "go",
      text: `Needs you · ${need.what.replace(/^./, (c) => c.toLowerCase())}`,
      short: `Needs you · ${shortNeed(need.what)}`,
      meta: "the build goes on",
      shortMeta: "goes on",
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
  return refusal !== null && refusal.count >= 2
    ? needsYou(twiceWords(refusal.lead), "refused twice", "Refused twice · your call", null)
    : null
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
      kind: "move",
      icon: "term",
      lead: "Your move",
      text: `tell ${name} to continue`,
      short: `continue in ${name}`,
      command: resume,
      row: { mark: "you", words: "Your move · continue", tone: "amb", group: "you" },
    })
  }
  if (askingYou(task, now)) {
    return make({
      state: "your-move",
      kind: "move",
      icon: "term",
      lead: "Your move",
      text: `${name} waits for your answer in its window`,
      short: `answer in ${name}`,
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
    `${items} ${items === 1 ? "item" : "items"}`,
    `${items} ${items === 1 ? "item" : "items"}`,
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
  const needsYou = makeNeedsBuilder(opts.name, opts.liveness, opts.make)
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
}): Status | null {
  const { task, name, liveness, resume, make } = opts
  if (liveness.state === "turn-end") {
    return make({
      state: "your-move",
      kind: "move",
      icon: "term",
      lead: "Your move",
      text: `${name} waits for you in its window`,
      short: `open ${name}`,
      row: { mark: "you", words: `Open ${name}`, tone: "amb", group: "you" },
    })
  }
  if (liveness.state === "quiet" && liveness.long) {
    const quiet = minutes(liveness.quietFor)
    return make({
      state: "your-move",
      kind: "move",
      icon: "hour",
      lead: `No news for ${quiet}`,
      text: `check ${name}'s window`,
      short: "",
      command: resume,
      row: { mark: "stop", words: `No news for ${quiet}`, tone: "amb", group: "you" },
    })
  }
  const refusal = task.live?.refusal ?? null
  if (refusal !== null) {
    return make({
      state: "error",
      kind: "err",
      icon: "alert",
      lead: refusal.lead,
      text: refusal.words,
      short: "being fixed",
      meta: "being fixed",
      row: { mark: "err", words: `${refusal.lead} · being fixed`, tone: "red", group: "running" },
    })
  }
  if (liveness.state === "quiet") {
    const quiet = minutes(liveness.quietFor)
    return make({
      state: "quiet",
      kind: "quiet",
      icon: "quiet",
      text: `No news from ${name} for ${quiet}`,
      short: `No news for ${quiet}`,
      meta: liveness.toolRunning ? "a command may still run" : "it may still be thinking",
      row: { mark: "quiet", words: `No news for ${quiet}`, tone: null, group: "running" },
    })
  }
  return liveness.state === "none" && task.session === null
    ? make({
        state: "quiet",
        kind: "quiet",
        icon: "quiet",
        text: "No agent session yet",
        short: "No session yet",
        meta: "ask your agent to use QualityLayer",
        command: resume,
        row: {
          mark: "quiet",
          words: "No session yet",
          tone: null,
          group:
            task.progress !== null && (task.stage === "implement" || task.stage === "verify")
              ? "you"
              : "running",
        },
      })
    : null
}
