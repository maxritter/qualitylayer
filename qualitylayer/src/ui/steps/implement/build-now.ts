// What the page of a step says first: what the agent is at, in its own words where it gave any, or where
// one stands that nobody works on. Plain data, so every state is tested without a page.

import { AGENT_NAMES, NATIVE_AGENTS } from "../../../core/agents/ids.ts"
import {
  requestOf,
  sentBackByPerson,
  stageGateHold,
} from "../../../core/factory-runtime/stage-hold.ts"
import { unnamedWork } from "../../../core/interaction-shell/background-agents.ts"
import { runningHelpers, shellStatus } from "../../../core/interaction-shell/status.ts"
import { UNSAID_REQUEST } from "../../../core/items.ts"
import { agentName, atNow } from "../../../core/live/liveness.ts"
import { stopWhy } from "../../../core/run/stop-why.ts"
import { drawsPage, rechecks } from "../../../core/stop/drawing.ts"
import { approvedThere } from "../../../core/task/asked-there.ts"
import { type FactoryStageDef, STANDARD_FACTORY_ID } from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { metaLine } from "../meta-line.ts"
import { agentsOn, isCurrent, type StagePlace } from "../progress/place.ts"
import { clockWords } from "../progress/work-facts.ts"
import { asksPermission, quietWords } from "../readiness.ts"
import { approvalAsked, planApproval, resultPending } from "../stop/plan-approval.ts"

export type BuildNow = {
  agent: string | null
  state: "working" | "waiting" | "stopped"
  title: string
  words: string
  /** It waits for a permission: that leads every page, also over a result or a plan. */
  asks?: true
  /** The agent's own sentences since the step began, oldest first. */
  said: readonly SaidLine[]
}

export type SaidLine = { line: string; at: number }

type Status = ReturnType<typeof shellStatus>

/** Why it stands still and what happens next; a reason nobody recorded is left out. */
function haltWords(task: TaskDetail, { signals }: Status, now: number): string {
  const limit = signals?.limit
  if (limit?.resumeAt != null)
    return metaLine(
      "Paused at its usage limit",
      `goes on by itself at ${clockWords(limit.resumeAt, now)}`,
      undefined,
    )
  const at = limit ? limit.at : (signals?.stoppedAt ?? signals?.end?.at ?? null)
  const why = limit
    ? limit.resetsAt === null
      ? "it reached its usage limit"
      : `its usage limit resets at ${clockWords(limit.resetsAt, now)}`
    : stopWhy(task.stopped)
  return metaLine(
    at === null ? "Stopped" : `Stopped at ${clockWords(at, now)}`,
    why ?? undefined,
    "the work so far is kept",
  )
}

/** What stands in for the agent's own words, by what the stage does. */
const WORDS = {
  plan: {
    works: "is working on the plan",
    halted: "planned until here",
    idle: "The plan",
    below: "The plan opens here when it is ready",
  },
  build: {
    works: "is building the change",
    halted: "built until here",
    idle: "The build",
    below: "",
  },
  verify: {
    works: "is checking the change",
    halted: "checked until here",
    idle: "The checks",
    below: "",
  },
  stage: {
    works: "is working on this step",
    halted: "worked until here",
    idle: "This step",
    below: "",
  },
  review: {
    works: "is reading the change",
    halted: "read until here",
    idle: "The review",
    below: "",
  },
} as const

/** What the person decides when the stage is done. Its author's words tell the agent what to hand over. */
const decidesAfter = ({ gateOrder }: FactoryStageDef): string =>
  gateOrder.length > 0 ? "It asks for your approval at the end" : ""

/** Until the agent says something: Verify also takes up what the person asked to change. */
function wordsOf({ surface, run, stage }: StagePlace) {
  const kind = surface in WORDS ? WORDS[surface as keyof typeof WORDS] : WORDS.stage
  const own = {
    ...kind,
    // A factory's stage goes by its name, also where it stands for the Plan, the build or Verify.
    ...(stage && run?.factoryId !== STANDARD_FACTORY_ID
      ? { works: `is working on “${stage.displayName}”` }
      : {}),
    ...(kind === WORDS.stage && stage ? { below: decidesAfter(stage) } : {}),
  }
  const sent = surface === "verify" && run ? sentBackByPerson(run) : null
  if (sent === null) return own
  const remark = requestOf(sent)?.remark
  const below = remark && remark !== UNSAID_REQUEST ? `You asked: ${remark}` : own.below
  return { ...own, works: "is working on what you asked for", below }
}

/** A stage only this factory has. */
const isOwn = ({ surface }: StagePlace): boolean => !(surface in WORDS) || surface === "stage"

/** What a gate of the factory on this very stage asks of the person. */
function asksApproval({ run, stage }: StagePlace): Pick<BuildNow, "title" | "words"> | null {
  const hold = run?.executingStageId === stage?.id ? stageGateHold(run) : null
  if (hold === null) return null
  return {
    title: "Waits for your approval",
    words: hold.def?.prompt ?? "Look at what was built, then approve it or ask for changes",
  }
}

/** When the person last answered or decided: what the agent said before it is over, a question above all. */
const lastAnswer = ({ answeredQuestions = [], gate }: TaskDetail): number =>
  Math.max(0, gate?.decided ?? 0, ...answeredQuestions.map(({ at }) => at))

/** `starting`: an agent is on its way and has not given a sign yet. `null` once the stage is over. */
export function buildNow(
  task: TaskDetail,
  place: StagePlace,
  now: number,
  starting: boolean,
): BuildNow | null {
  if (!isCurrent(task, place)) return null
  const status = shellStatus(task, now)
  const { agent, signals } = status
  const name = agentName(agent)
  const own = wordsOf(place)
  const since = Math.max(place.attempt?.startedAt ?? 0, lastAnswer(task))
  const said = (task.taskProgress?.lines ?? []).filter((each) => each.at >= since)
  const at = atNow(signals?.todo, said.at(-1), since)
  if (agentsOn(task, place, now).active)
    return {
      agent,
      said,
      state: "working",
      // A stage of the factory's own leads with its name: the agent's words alone would not say where it is.
      title: isOwn(place) || at === undefined ? `${name} ${own.works}` : at,
      words: quietWords(task, now) ?? (at === undefined || isOwn(place) ? own.below : ""),
    }
  if (asksPermission(task, now))
    return {
      agent,
      said: [],
      asks: true,
      state: "waiting",
      title: `${name} asks for your permission`,
      words: "It goes on once you answer in its window",
    }
  if (status.state === "stopped" || signals?.limit)
    return {
      agent,
      said,
      state: "stopped",
      title: at ?? `${name} ${own.halted}`,
      words: haltWords(task, status, now),
    }
  const idle = {
    title: at ?? own.idle,
    words: status.state === "waits-for-you" ? "Waits for your answer" : "Nobody works on it now",
  }
  const start = starting ? { title: `${name} is starting`, words: own.below } : null
  return { agent, said, state: "waiting", ...(asksApproval(place) ?? start ?? idle) }
}

/** Who reads the plan now. */
const readersOf = (task: TaskDetail): string[] =>
  task.helpers
    .filter(({ kind, state }) => state === "running" && kind === "review")
    .map(({ label }) => label?.replace(/^Panel review · | review$/g, "") ?? "Another agent")

/** Where the person approves what they read; null when the App asks, whose first row holds the decision itself. */
function approveThere(task: TaskDetail, what: "plan" | "result", now: number): BuildNow | null {
  if (!approvedThere(task, task.live?.signals, now)) return null
  const { agent } = shellStatus(task, now)
  return {
    agent,
    state: "waiting",
    title: `The ${what} is ready for your approval`,
    words: `Approve it or ask for changes in ${agent === null ? "your own agent" : agentName(agent)}`,
    said: [],
  }
}

/** Over a page that can be read already the page is the news; what the agent says of its work is the line below. */
const overPage = (at: BuildNow, what: "plan" | "result", words: string): BuildNow => ({
  ...at,
  state: "working",
  title: `${agentName(at.agent)} is still working on the ${what}`,
  words: at.said.at(-1)?.line ?? words,
})

const NOT_YET = "It can still change."

/** Somebody fresh reads the change, whoever started them. */
export const REVIEWED = { agent: null, title: "The change is being reviewed", words: "" } as const

/** The same over the result: where it is approved, or that an agent still works on it. */
export function resultNow(task: TaskDetail, place: StagePlace, now: number): BuildNow | null {
  const at = buildNow(task, place, now, false)
  if (at === null) return null
  if (resultPending(task) && approvalAsked(task, now)) return approveThere(task, "result", now)
  if (at.asks) return at
  if (runningHelpers(task, now).length > 0) return { ...at, ...REVIEWED, state: "working" }
  // What the person sent back stands right below and says why it changes. With nothing open any more the
  // approval is asked for next, and the page can be read as it is.
  const words = place.run && sentBackByPerson(place.run) ? "" : NOT_YET
  return drawsPage(task, now) || rechecks(task, now) ? overPage(at, "result", words) : null
}

/** The same over a plan that can be read already: that it can still change, or where it is approved. */
export function planNow(task: TaskDetail, place: StagePlace, now: number): BuildNow | null {
  const at = buildNow(task, place, now, false)
  if (at === null) return null
  if (planApproval(task).phase === "open" && approvalAsked(task, now))
    return approveThere(task, "plan", now)
  if (at.state !== "working") return at.asks ? at : null
  const readers = [...new Set(readersOf(task).flatMap((each) => each.split(", ")))]
  if (readers.length === 0) return overPage(at, "plan", NOT_YET)
  const who = new Intl.ListFormat("en").format(readers)
  const [reader] = readers
  const known = NATIVE_AGENTS.find((id) => AGENT_NAMES[id] === reader)
  return {
    ...at,
    ...(known && readers.length === 1 ? { agent: known } : {}),
    title: `${who.charAt(0).toUpperCase()}${who.slice(1)} ${readers.length > 1 ? "check" : "checks"} this plan`,
    words: NOT_YET,
  }
}

export type BuildHelper = {
  id: string
  words: string
  started: number | null
}

/** The helpers at work, by what they were given to do, the newest first; one nobody named says nothing. */
export const helpersNow = (task: TaskDetail, now: number): BuildHelper[] =>
  runningHelpers(task, now)
    .filter(({ subject }) => subject !== unnamedWork(task))
    .map(({ id, subject, started }) => ({ id, words: subject, started }))
    .sort((a, b) => (b.started ?? 0) - (a.started ?? 0))
