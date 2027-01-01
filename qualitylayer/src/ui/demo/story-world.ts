import { DEMO_TASK_ID } from "./identity.ts"
// The demo story's world (`?story`, docs/artifacts/demo-story.md): the same demo, with only what one
// person's QualityLayer holds on an ordinary day. Home shows what waits for them (the payments task
// and one change to review) and two agents at work, so both fit on one screen. The full demo keeps every task, as
// its checks and the App Model's pages need each of their states.

import type { ProjectLooks } from "../../core/project-look.ts"
import type { TaskSummary } from "../api.ts"
import type { WalkthroughApi } from "../timeline/walkthrough-api.ts"
import { DEMO_LOOKS } from "./api.ts"
import { liveReportOf, permissionSignals } from "./live-rows.ts"

/** The tasks the story keeps: the payments task, one change to review, two running, one shipped. */
const STORY_TASKS = new Set([DEMO_TASK_ID, "export", "webhook", "tokens", "audit"])

export const storyWorldFrom = (search: string) => new URLSearchParams(search).has("story")

/** The story's project, acme/platform, comes first in the sidebar. */
export const STORY_LOOKS: ProjectLooks = {
  ...DEMO_LOOKS,
  order: ["platform", ...DEMO_LOOKS.order.filter((id) => id !== "platform")],
}

/**
 * QualityLayer answers fast: on the story's day nothing has waited for a day. The payments task started
 * about an hour ago (the full demo keeps its older ages for other states).
 */
const STARTED_AGO = 70 * 60_000
const fresh = <T extends { id: string; created?: number }>(task: T): T =>
  task.id === DEMO_TASK_ID ? { ...task, created: Date.now() - STARTED_AGO } : task

/** A story task as it is read now: the review's agent asks to open the pull request, an amber Needs you row. */
const read = <T extends TaskSummary>(task: T, now = Date.now()): T =>
  fresh(
    task.id === "export"
      ? {
          ...task,
          live: liveReportOf(permissionSignals("claude-code", now, "Running gh pr create --fill")),
        }
      : task,
  )

export function storyWorldApi(api: WalkthroughApi): WalkthroughApi {
  // `?before`: the day before the payments task was created, as New task starts it.
  const before =
    typeof location !== "undefined" && new URLSearchParams(location.search).has("before")
  // The demo's own tasks at load: the story keeps its five of them, and every task made since (New task).
  let seeded: Set<string> | undefined
  const kept = (id: string) =>
    seeded?.has(id) === true ? STORY_TASKS.has(id) && !(before && id === DEMO_TASK_ID) : true
  return {
    ...api,
    tasks: async () => {
      const all = await api.tasks()
      seeded ??= new Set(all.map((task) => task.id))
      const now = Date.now()
      return all.filter((task) => kept(task.id)).map((task) => read(task, now))
    },
    task: async (id) => read(await api.task(id)),
  }
}
