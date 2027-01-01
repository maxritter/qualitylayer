// The stories of one demo world (`api.ts`): which task tells which, and what the visitor's clicks outside the task
// page do to them, such as starting a task or an agent, or sending a message.

import type { TaskDetail } from "../api.ts"
import type { RunStart } from "../run-context.tsx"
import { foldInWaitLimit } from "./api-docs-helper.ts"
import { storyStarted } from "./api-tasks-init.ts"
import { bugAfter } from "./bug-task.ts"
import { DEMO_TASK_ID } from "./identity.ts"
import { BUG_TASK, type DemoVariant } from "./items.ts"
import { StoryPath } from "./story-path.ts"
import { forgetPlaces, setPlace, tellStory, tellsPayments } from "./story-place.ts"
import { TASK_FILES } from "./task/documents.ts"
import type { Moment } from "./task/moments.ts"
import { tellFrom } from "./task/told.ts"
import { asksForWaitLimit, REDRAW_MS } from "./wait-limit-request.ts"

type World = {
  moment: Moment
  variant: DemoVariant
  params: URLSearchParams
  /** A Chat stands in the payments task's place: it tells no story. */
  chat: boolean
  still: boolean
  onChange: () => void
  find: (id: string) => TaskDetail | undefined
}

export class Stories {
  readonly path: StoryPath

  constructor(private readonly world: World) {
    const { onChange, still } = world
    this.path = new StoryPath({ onChange, still })
    this.open()
  }

  /** Every task where the address puts it. */
  open(): void {
    const { moment, variant, params, chat } = this.world
    const review = params.has("review")
    this.path.stop()
    forgetPlaces()
    tellFrom(moment)
    if (review) tellStory(DEMO_TASK_ID, "review")
    if (!chat) setPlace(DEMO_TASK_ID, { at: review ? "review" : moment })
    if (variant.state?.startsWith("bug")) setPlace(BUG_TASK, { at: variant.state })
  }

  /** A task the visitor starts tells one of the stories from its beginning. */
  begin(id: string, request: RunStart): void {
    const story = storyStarted(request)
    const task = this.world.find(id)
    if (task && story)
      this.path.begun(task, story, request.agent === "other" ? undefined : request.agent)
  }

  /** An agent was started: on an approved Plan it builds. */
  launched({ purpose, agent }: RunStart): void {
    const task = purpose.kind === "task" ? this.world.find(purpose.task) : undefined
    if (task && agent !== "other") this.path.started(task, agent)
    this.world.onChange()
  }

  /** The person decided at a stage of a factory's own: approving starts the next one, as its edge does. */
  decided(task: TaskDetail, decision: string): void {
    const next = decision === "approved" ? bugAfter(task) : null
    if (next !== null) this.path.move(task, next)
    this.world.onChange()
  }

  /** A message to the planner that asks for the wait limit changes the page, as a comment does. */
  heard(id: string, text: string): void {
    const task = this.world.find(id)
    if (!task || !tellsPayments(id)) return
    if (task.gate?.target !== TASK_FILES.plan || !asksForWaitLimit(text)) return
    setTimeout(() => {
      foldInWaitLimit(task)
      this.world.onChange()
    }, REDRAW_MS)
  }
}
