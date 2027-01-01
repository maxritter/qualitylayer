// How a task of the demo moves on. Every place it can stand at is a moment of its own (`task/moments.ts`,
// `bug-task.ts`); this file only says which follows which. A person's answer, approval or comment moves the task,
// and what the agents do in between passes by itself after a few seconds, so the whole story can be clicked
// through. A page opened at a moment stays there until somebody does something.

import type { TaskDetail } from "../api.ts"
import { foldInWaitLimit } from "./api-docs-helper.ts"
import { drawPlace, openPlanAgain, sessionOf } from "./story-draw.ts"
import { type Place, placeOf, type Story, setPlace, storyOfTask, tellStory } from "./story-place.ts"
import { pullRequestStates } from "./story-pull-request.ts"
import { isSmallChange } from "./task/light.ts"
import { REDRAW_MS } from "./wait-limit-request.ts"

/** How long one stretch of agent work takes in the demo. */
export const STORY_PACE = { ms: REDRAW_MS }

/** What the agents do next, once they are at a place. */
const THEN: Readonly<Record<string, string>> = {
  "plan-reading": "plan-choices",
  "plan-work": "plan-findings",
  "plan-findings": "plan-approve",
  "impl-first": "now",
  now: "verify-checking",
  "verify-checking": "verify",
  "verify-rechecking": "verify",
  "impl-light": "verify-light",
  "verify-light": "verify-light-ready",
  "bug-fix": "bug-verify",
  "review-read": "review-checks",
  "review-checks": "review-reviewer",
  "review-reviewer": "review",
}

/** What the last answer of a round of questions leads to. */
const ANSWERED: Readonly<Record<string, string>> = {
  "plan-q": "plan-reading",
  "plan-choices": "plan-decide",
  "plan-decide": "plan-work",
}

/** The build an approval starts, and the start card it leaves when the person has not chosen a builder. */
const BUILD: Readonly<Record<string, { starts: string; waits: string }>> = {
  "plan-light": { starts: "impl-light", waits: "impl-start-light" },
  "impl-start-light": { starts: "impl-light", waits: "impl-start-light" },
}
const FULL_BUILD = { starts: "impl-first", waits: "impl-start" }
const BEFORE_BUILD = new Set([
  "plan-approve",
  "plan-revised",
  "plan-light",
  "impl-start",
  "impl-start-main",
  "impl-start-light",
])

/** Where the person's comments on the finished change send the task. */
const SENT_BACK: Readonly<Record<string, string>> = {
  verify: "verify-rechecking",
  "verify-light-ready": "verify-light",
  "bug-verify": "bug-fix",
}

/** The session an approved change leaves, by its story. */
const approvedPlace = (task: TaskDetail): string => {
  if (storyOfTask(task.id) === "bug") return "bug-approved"
  return isSmallChange(task) ? "dates-approved" : "approved"
}

type Agent = NonNullable<Place["agent"]>

const at = (task: TaskDetail): string => placeOf(task.id)?.at ?? ""

/** The task stands here now, still with the agent the visitor picked. */
function stand(task: TaskDetail, to: string, said?: string): void {
  const agent = placeOf(task.id)?.agent
  setPlace(task.id, {
    at: to,
    moved: true,
    ...(agent ? { agent } : {}),
    ...(said ? { said } : {}),
  })
}

export class StoryPath {
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()
  private gates = 0

  constructor(
    private readonly deps: {
      onChange: () => void
      /** The tour shows one place at a time and moves the task itself. */
      still: boolean
    },
  ) {}

  /** Goes on from here after some work, unless something else has moved the task meanwhile. */
  private goOn(task: TaskDetail, from: string, work: () => void, stretches = 1): void {
    if (this.deps.still) return
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      if (at(task) !== from) return
      work()
      this.deps.onChange()
    }, STORY_PACE.ms * stretches)
    this.timers.add(timer)
  }

  move(task: TaskDetail, to: string, said?: string): void {
    drawPlace(task, to, said)
    // Every opening of an approval is one of its own, as the server numbers them.
    if (task.gate)
      task.gate = { ...task.gate, id: `${task.gate.id}-${++this.gates}`, opened: Date.now() }
    stand(task, to, said)
    const next = THEN[to]
    if (next !== undefined) this.goOn(task, to, () => this.move(task, next, said))
  }

  /** The visitor started this task with an agent. */
  begun(task: TaskDetail, story: Story, agent: Agent | undefined): void {
    tellStory(task.id, story)
    setPlace(task.id, { at: "plan-q", moved: true, ...(agent ? { agent } : {}) })
    task.created = Date.now()
    if (agent) task.session = sessionOf(task, agent)
    if (story === "bug") this.move(task, "bug")
    if (story === "review") this.move(task, this.deps.still ? "review" : "review-read")
  }

  /** The person answered; the agent has what this round asked for. */
  answered(task: TaskDetail): void {
    const from = at(task)
    const next = ANSWERED[from]
    if (next === undefined || task.question != null) return
    if (task.session) task.session = { ...task.session, state: "busy" }
    this.goOn(task, from, () => this.move(task, next))
  }

  /** The Plan's agent has the person's words: the page comes again, with the wait limit if they asked for it. */
  redraw(task: TaskDetail, waitLimit: boolean, said: string, done: () => void): void {
    const from = at(task)
    this.goOn(task, from, () => {
      done()
      if (waitLimit) foldInWaitLimit(task)
      openPlanAgain(task)
      stand(task, waitLimit ? "plan-revised" : from, said)
    })
  }

  /** The Plan is approved: its build starts, or its start card waits. */
  approvedPlan(task: TaskDetail, started: boolean): void {
    const { starts, waits } = BUILD[at(task)] ?? FULL_BUILD
    this.move(task, started ? starts : waits)
  }

  /** An agent was started on the task. */
  started(task: TaskDetail, agent: Agent): void {
    const here = at(task)
    if (!BEFORE_BUILD.has(here) || task.gate?.decision === "pending") return
    setPlace(task.id, { at: here, moved: true, agent })
    this.move(task, (BUILD[here] ?? FULL_BUILD).starts)
  }

  /** The person's comments on the result go to the agents, who fix and check again. */
  sentBack(task: TaskDetail, said: string): boolean {
    const next = SENT_BACK[at(task)]
    if (next !== undefined) this.move(task, next, said)
    return next !== undefined
  }

  /** The approval stays where it was given; the conversation and the pull request follow it. */
  shipped(task: TaskDetail): void {
    stand(task, approvedPlace(task))
  }

  /** The pull request was opened: its checks pass, then somebody merges it on GitHub. */
  opened(task: TaskDetail, details: Parameters<typeof pullRequestStates>[1]): void {
    const states = pullRequestStates(task, details)
    const place = `pull-${details.number}`
    const reach = (state: keyof typeof states) => {
      states[state]()
      stand(task, `${place}-${state}`)
    }
    reach("open")
    this.goOn(task, `${place}-open`, () => {
      reach("passed")
      this.goOn(task, `${place}-passed`, () => reach("merged"), 2)
    })
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
  }
}
