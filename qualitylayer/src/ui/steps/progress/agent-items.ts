// A stage with no records of its own yet: the helpers its agent started.

import { helperRoleName } from "../../../core/scaling.ts"
import type { TaskDetail } from "../../api.ts"
import type { StageItem } from "./items.ts"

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
