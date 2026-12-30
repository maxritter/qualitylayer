// How reviewers are handed out: each brief as a file with the model and effort it runs on, how this agent
// starts one, and the line that names one still at work.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type Helper, withBriefFiles } from "../briefs.ts"
import { staff } from "../helper-staff.ts"
import { helperLines } from "../helpers.ts"
import type { Task } from "../task/store.ts"
import { BUILT_HERE } from "./reviews.ts"
import type { Handout } from "./types.ts"

const nameOf = (helper: Pick<Helper, "role" | "id" | "name">): string =>
  helper.role === "judge"
    ? "Independent review"
    : helper.role === "security"
      ? "Security review"
      : (helper.name ?? helper.id ?? "Review")

/**
 * The briefs as files, each with the model and effort its reviewer runs on, and how this agent starts
 * one. Where Settings keep helpers in this session, it reads the briefs itself and says so in the record.
 */
export async function fileBriefs(
  ctx: Ctx,
  task: Task,
  helpers: readonly Helper[],
): Promise<{ helpers: Helper[]; start: Handout[]; how: string }> {
  const known = new Set((await helperLines(ctx, task)).map(({ id }) => id))
  const fresh = helpers.filter(({ id }) => id === undefined || !known.has(id))
  if (fresh.length === 0) return { helpers: [], start: [], how: "" }
  const staffed = await staff(ctx, [...fresh])
  const here = staffed.on.length === 0
  const handed = here ? fresh.map(answeredHere) : staffed.on
  const filed = await withBriefFiles(ctx, task, handed)
  return {
    helpers: handed,
    start: filed.map((helper) => ({
      id: helper.id ?? "",
      name: nameOf(helper),
      brief_file: helper.brief_file,
      ...(helper.model !== undefined ? { model: helper.model } : {}),
      ...(helper.effort !== undefined ? { effort: helper.effort } : {}),
      ...(helper.minutes !== undefined ? { minutes: helper.minutes } : {}),
    })),
    how: here
      ? "Helpers are set to this session: read each brief and follow it yourself."
      : staffed.start,
  }
}

export const briefPath = (ctx: Ctx, task: Task, helper: string): string =>
  join(ctx.managedBriefsDir ?? join(task.runtimeDir, "briefs"), `${helper}.md`)

/** A factory's reviewer that was handed out and has not answered, by the name it is left by. */
export const stageAtWork = (ctx: Ctx, task: Task, { id = "", name = id }: Helper): string =>
  `review:${id} · ${name}: ${briefPath(ctx, task, id)}`

/** The record says so when nobody fresh read the change. */
const answeredHere = (helper: Helper): Helper => ({
  ...helper,
  brief: helper.brief.replace(/ <<'QL_ANSWER'/, ` --judge "${BUILT_HERE}" <<'QL_ANSWER'`),
})
