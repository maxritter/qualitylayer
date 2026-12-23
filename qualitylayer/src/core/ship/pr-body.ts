// The pull request's description of a task on disk: exported from its Verify file (pr-text.ts), with the
// approved Plan's summary where nobody wrote a reason, and the file `gh --body-file` reads.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { RECORDS_DIR } from "../docs/names.ts"
import { sectionRanges } from "../docs/rules/types.ts"
import { withDataAsText } from "../factory-runtime/data-text.ts"
import { readmePath, type Task } from "../task/store.ts"
import { descriptionPath } from "./closing-record.ts"
import { planSummary, pullRequestBody, section } from "./pr-text.ts"

export { planSummary, pullRequestBody } from "./pr-text.ts"

/** The description as it goes out: where Verify has no Why written, the approved Plan's summary says it. */
export async function describeChange(ctx: Ctx, task: Task): Promise<string> {
  const path = descriptionPath(task)
  const fs = ctx.fs.forPublication?.(task.repoRoot, task.dir) ?? ctx.fs
  const body = (await fs.exists(path))
    ? pullRequestBody(await withDataAsText(ctx, task, await fs.readFile(path)))
    : ""
  if (sectionRanges(body).some(({ heading }) => heading === "Why")) return body
  const plan = await fs.readFile(readmePath(task)).catch(() => "")
  const parts = [section("Why", planSummary(plan)), body.trim()].filter(Boolean)
  return parts.length === 0 ? "" : `${parts.join("\n\n")}\n`
}

/** Where a task's pull request body is written for `gh --body-file`. */
export const bodyFilePath = (task: Pick<Task, "dir">): string =>
  join(task.dir, RECORDS_DIR, "pull-request-body.md")

/** Write the body beside the records, unless it is there as it is. */
export async function writeBodyFile(
  ctx: Ctx,
  task: Pick<Task, "dir">,
  body: string,
): Promise<void> {
  const file = bodyFilePath(task)
  await ctx.fs.mkdir(join(task.dir, RECORDS_DIR))
  if (!(await ctx.fs.exists(file)) || (await ctx.fs.readFile(file)) !== body)
    await ctx.fs.writeFile(file, body)
}

/**
 * The file `gh pr create --body-file` reads: in a task the exported body, written beside the
 * records; in any other layout the description itself.
 */
export async function pullRequestBodyFile(ctx: Ctx, task: Task): Promise<string> {
  const path = descriptionPath(task)
  if (!(await ctx.fs.exists(path))) return path
  const file = bodyFilePath(task)
  await writeBodyFile(ctx, task, await describeChange(ctx, task))
  return file
}
