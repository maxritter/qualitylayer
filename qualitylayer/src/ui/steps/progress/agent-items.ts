// A stage with no records of its own yet: the agent's own to-do list as rows while a Plan is written,
// and the helpers it started. Only what agents report themselves is shown.

import { helperRoleName } from "../../../core/scaling.ts"
import type { TaskDetail } from "../../api.ts"
import type { StageItem, StageItemState } from "./items.ts"

const TODO: Record<"done" | "now" | "next", StageItemState> = {
  done: "done",
  now: "working",
  next: "waiting",
}

export function agentItems(task: Pick<TaskDetail, "live" | "helpers">): StageItem[] {
  const todo = (task.live?.signals?.todo?.items ?? []).map(
    (item, index): StageItem => ({
      key: `todo-${index}`,
      title: item.text,
      state: TODO[item.state],
    }),
  )
  return [...todo, ...helperItems(task)]
}

/** A factory's own stage: the agent's list is about the whole task and says nothing of this step. */
export const helperItems = ({ helpers }: Pick<TaskDetail, "helpers">): StageItem[] =>
  helpers
    .filter((helper) => helper.state === "running")
    .map(
      (helper): StageItem => ({
        key: `helper-${helper.id}`,
        title: helper.label ?? (helper.role ? helperRoleName(helper.role) : "Helper"),
        state: "working",
        ...(helper.started ? { since: helper.started } : {}),
        ...(helper.line ? { detail: { text: helper.line } } : {}),
      }),
    )
