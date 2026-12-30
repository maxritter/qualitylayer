// What the page of a step says first: what the agent is at, in its own words where it gave any, or where
// one stands that nobody works on. Plain data, so every state is tested without a page.

import { AGENT_NAMES, NATIVE_AGENTS } from "../../../core/agents/ids.ts"
import {
  requestOf,
  sentBackByPerson,
  stageGateHold,
} from "../../../core/factory-runtime/stage-hold.ts"
import { runningHelpers, shellStatus } from "../../../core/interaction-shell/status.ts"
import { UNSAID_REQUEST } from "../../../core/items.ts"
import { agentName, atNow } from "../../../core/live/liveness.ts"
import { BUILT_HERE } from "../../../core/pages/lanes.ts"
import { stopWhy } from "../../../core/run/stop-why.ts"
import { approvedThere } from "../../../core/task/asked-there.ts"
import type { TaskDetail } from "../../api.ts"
import { metaLine } from "../meta-line.ts"
import type { StageItem } from "../progress/items.ts"
import { agentsOn, isCurrent, type StagePlace } from "../progress/place.ts"
import { clockWords } from "../progress/work-facts.ts"
import { quietWords } from "../readiness.ts"
import { approvalAsked, planApproval, resultPending } from "../stop/plan-approval.ts"

export type BuildNow = {
  agent: string | null
  state: "working" | "waiting" | "stopped"
  title: string
  words: string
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

const AGREED = "It works from the plan you approved"

/** What stands in for the agent's own words, by what the stage does. */
const WORDS = {
  plan: {
    works: "works on the plan",
    halted: "planned until here",
    idle: "The plan",
    below: "The plan opens here when it is ready",
  },
  build: {
    works: "builds the change",
    halted: "built until here",
    idle: "The build",
    below: AGREED,
  },
  verify: {
    works: "checks the change",
    halted: "checked until here",
    idle: "The checks",
    below: AGREED,
  },
  stage: {
    works: "works on this step",
    halted: "worked until here",
    idle: "This step",
    below: AGREED,
  },
} as const

/** Until the agent says something: Verify also takes up what the person asked to change. */
function wordsOf({ surface, run }: StagePlace) {
  const own = surface in WORDS ? WORDS[surface as keyof typeof WORDS] : WORDS.stage
  const sent = surface === "verify" && run ? sentBackByPerson(run) : null
  if (sent === null) return own
  const remark = requestOf(sent)?.remark
  const below = remark && remark !== UNSAID_REQUEST ? `You asked: ${remark}` : own.below
  return { ...own, works: "works on what you asked for", below }
}

/** What a gate of the factory on this very stage asks of the person. */
function asksApproval({ run, stage }: StagePlace): Pick<BuildNow, "title" | "words"> | null {
  const hold = run?.executingStageId === stage?.id ? stageGateHold(run) : null
  if (hold === null) return null
  return {
    title: "Waits for your approval",
    words: hold.def?.prompt ?? "Look at what was built, then approve it or ask for changes",
  }
}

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
  const since = place.attempt?.startedAt ?? 0
  const said = (task.taskProgress?.lines ?? []).filter((each) => each.at >= since)
  const at = atNow(signals?.todo, said.at(-1), since)
  if (agentsOn(task, place, now).active)
    return {
      agent,
      said,
      state: "working",
      title: at ?? `${name} ${own.works}`,
      words: quietWords(task, now) ?? (at === undefined ? own.below : `${name} works on it`),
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

/** Who reads the plan now: another agent, or a fresh one for its drawn page. */
const readersOf = (task: TaskDetail): string[] =>
  task.helpers
    .filter(({ state }) => state === "running")
    .flatMap(({ kind, label, role }) => {
      if (kind === "review") return [label?.replace(/ review$/, "") ?? "Another agent"]
      return role === "artifact-check" ? ["a fresh reviewer"] : []
    })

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

const NOT_YET = "It can still change. You are asked for your approval when it is ready."

/** The same over the result: where it is approved, or that an agent still works on it. */
export function resultNow(task: TaskDetail, place: StagePlace, now: number): BuildNow | null {
  const at = buildNow(task, place, now, false)
  if (at === null) return null
  if (resultPending(task) && approvalAsked(task, now)) return approveThere(task, "result", now)
  return at.state === "working" ? { ...at, words: NOT_YET } : null
}

/** The same over a plan that can be read already: that it can still change, or where it is approved. */
export function planNow(task: TaskDetail, place: StagePlace, now: number): BuildNow | null {
  const at = buildNow(task, place, now, false)
  if (at === null) return null
  if (planApproval(task).phase === "open" && approvalAsked(task, now))
    return approveThere(task, "plan", now)
  if (at.state !== "working") return null
  const readers = [...new Set(readersOf(task))]
  if (readers.length === 0) return { ...at, words: NOT_YET }
  const who = readers.join(" and ")
  const [reader] = readers
  const known = NATIVE_AGENTS.find((id) => AGENT_NAMES[id] === reader)
  return {
    ...at,
    ...(known && readers.length === 1 ? { agent: known } : {}),
    title: `${who.charAt(0).toUpperCase()}${who.slice(1)} ${readers.length > 1 ? "check" : "checks"} this plan`,
    words: NOT_YET,
  }
}

const READS = /^(?:lane-(?:judge|security|second)|review-)/

/** The same for the checks: the check that runs or whoever reads the change comes before the agent's words. */
export function checkNow(
  task: TaskDetail,
  place: StagePlace,
  items: readonly StageItem[],
  now: number,
): BuildNow | null {
  const at = buildNow(task, place, now, false)
  if (at?.state !== "working") return at
  const works = items.filter(({ state }) => state === "working")
  const check = works.find(({ key }) => key === "lane-checks")
  if (check)
    return {
      ...at,
      title: "Running the project's checks",
      words: check.detail?.text ?? "Each command the plan names",
    }
  const reading = works.filter(({ key }) => READS.test(key)).length
  if (reading === 0) return at
  if (task.verifyLanes?.some(({ state, who }) => state === "running" && who === BUILT_HERE))
    return {
      ...at,
      title: `${agentName(at.agent)} reads its change again`,
      words: "No fresh reviewer: Settings keep the helpers in this session",
    }
  return {
    ...at,
    ...(reading === 1
      ? {
          title: "A fresh reviewer checks the change",
          words: "",
        }
      : {
          title: `${reading} fresh reviewers check the change`,
          words: "",
        }),
  }
}

/** Its last sentences, the newest first, without the one the page already leads with. */
export const saidBefore = ({ said, title }: BuildNow, most = said.length): SaidLine[] =>
  said
    .filter(({ line }) => line !== title)
    .reverse()
    .slice(0, most)

export type BuildHelper = {
  id: string
  words: string
  started: number | null
}

/** The helpers at work, by what they were given to do, the newest first. */
export const helpersNow = (task: TaskDetail, now: number): BuildHelper[] =>
  runningHelpers(task, now)
    .map(({ id, subject, started }) => ({ id, words: subject, started }))
    .sort((a, b) => (b.started ?? 0) - (a.started ?? 0))
