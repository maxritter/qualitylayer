// What the page of a build or a check says first: what the agent is at, in its own words where it gave any, or where
// one stands that nobody works on. Plain data, so every state is tested without a page.

import { runningHelpers, shellStatus } from "../../../core/interaction-shell/status.ts"
import { agentName } from "../../../core/live/liveness.ts"
import { BUILT_HERE } from "../../../core/pages/lanes.ts"
import { stopWhy } from "../../../core/run/stop-why.ts"
import type { TaskDetail } from "../../api.ts"
import { metaLine } from "../meta-line.ts"
import type { StageItem } from "../progress/items.ts"
import { agentsOn, isCurrent, type StagePlace } from "../progress/place.ts"
import { clockWords } from "../progress/work-facts.ts"
import { doingWords } from "../readiness.ts"

export type BuildNow = {
  agent: string | null
  state: "working" | "waiting" | "stopped"
  title: string
  words: string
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
  build: { works: "builds the change", halted: "built until here", idle: "The build" },
  verify: { works: "checks the change", halted: "checked until here", idle: "The checks" },
} as const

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
  const own = WORDS[place.surface === "verify" ? "verify" : "build"]
  const step = signals?.todo?.items.find(({ state }) => state === "now")?.text
  const at = step ?? task.taskProgress?.lines.at(-1)?.line
  if (agentsOn(task, place, now).active)
    return {
      agent,
      state: "working",
      title: at ?? `${name} ${own.works}`,
      words: doingWords(task, now) ?? (at === undefined ? AGREED : `${name} works on it`),
    }
  if (status.state === "stopped" || signals?.limit)
    return {
      agent,
      state: "stopped",
      title: at ?? `${name} ${own.halted}`,
      words: haltWords(task, status, now),
    }
  if (starting) return { agent, state: "waiting", title: `${name} is starting`, words: AGREED }
  return {
    agent,
    state: "waiting",
    title: at ?? own.idle,
    words:
      status.state === "waits-for-you" ? "Goes on once you answered" : "Nobody works on it now",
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
          title: "A fresh reviewer reads the change",
          words: "It reads the whole change and tries it out",
        }
      : {
          title: `${reading} fresh reviewers read the change`,
          words: "They read the whole change and try it out",
        }),
  }
}

/** Its last sentences, the newest first, without the one the page already leads with. */
export const saidBefore = (task: TaskDetail, title: string): SaidLine[] =>
  (task.taskProgress?.lines ?? []).filter(({ line }) => line !== title).reverse()

export type BuildHelper = {
  id: string
  words: string
  doing: string | null
  started: number | null
}

/** The helpers at work, by what they were given to do. */
export const helpersNow = (task: TaskDetail, now: number): BuildHelper[] =>
  runningHelpers(task, now).map(({ id, subject, doing, started }) => ({
    id,
    words: subject,
    doing: doing === subject ? null : doing,
    started,
  }))
