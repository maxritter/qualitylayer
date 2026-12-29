// What the App's Verify page offers on a change under review, by command: one more reviewer (`review
// ask`), and the findings and what the person does with each (`review findings`, `review finding`).

import { QUOTED } from "../../core/quoted.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { postAnotherReview, reviewFindingsOf, settleFinding } from "../../server/api.ts"
import { taskChangedPaths } from "../../server/api-changes.ts"
import { requireTask, strictArgs } from "./shared.ts"
import { decidedTask } from "./task-lifecycle.ts"

const ASK = "review ask [--file <path>]"
const FINDINGS = "review findings"
const FINDING = 'review finding <id> --adopt | --dismiss "<reason>" --asked "<the person\'s words>"'

export const REVIEW_CHANGE_USAGE = [ASK, FINDINGS, FINDING].join(" · ")

const usageOf = (line: string) => `qualitylayer ${line}`
const bad = (message: string) => err({ code: "bad_args", message })
const idOf = (task: Task) => `${task.repoId}~${task.slug}`

async function askCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, usageOf(ASK), { values: ["file"], max: 0 })
  if (!parsed.ok) return parsed
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const { file } = parsed.data.values
  const changed = file === undefined ? null : await taskChangedPaths(ctx, task.data)
  if (file !== undefined && changed !== null && !changed.includes(file))
    return bad(`${file} is not in the change. Name a changed file by its path in the repository.`)
  const started = await postAnotherReview(ctx, idOf(task.data), parsed.data.values)
  if (!started.ok) return started
  const { run } = started.data
  return ok({
    task: task.data.slug,
    run,
    message: `${run.by} reviews ${run.file ?? "the whole change"}. \`qualitylayer review findings --task ${task.data.slug}\` shows what it found.`,
  })
}

async function findingsCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, usageOf(FINDINGS), { max: 0 })
  if (!parsed.ok) return parsed
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const { findings, reviewers } = await reviewFindingsOf(ctx, task.data)
  const lines = [
    ...reviewers.flatMap((run) => [
      `${run.by} on ${run.file ?? "the whole change"}: ${run.state}${run.reason ? ` (${run.reason})` : ""}`,
      ...(run.leftOut ?? []).map(
        ({ what, why }) => `  not on a line of the change: ${what} (${why})`,
      ),
    ]),
    ...findings.map(
      (each) =>
        `${each.id}  ${each.file}:${each.line}  ${each.disposition?.kind ?? each.state}  ${each.by}: ${each.what}`,
    ),
    findings.length === 0 && "No findings on lines of the change.",
  ].filter((line): line is string => line !== false)
  return {
    ok: true,
    data: { task: task.data.slug, about: QUOTED, reviewers, findings },
    terminalText: lines.join("\n"),
  }
}

async function findingCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, usageOf(FINDING), {
    values: ["dismiss", "asked"],
    switches: ["adopt"],
  })
  if (!parsed.ok) return parsed
  const { words, values, on } = parsed.data
  const [id] = words
  const reason = values.dismiss?.trim()
  if (!id || on("adopt") === Boolean(reason)) return bad(`usage: ${usageOf(FINDING)}`)
  const task = await decidedTask(ctx, values.asked, "settles a finding")
  if (!task.ok) return task
  const settled = await settleFinding(
    ctx,
    idOf(task.data),
    id,
    reason ? { kind: "dismissed", reason } : { kind: "adopted" },
  )
  if (!settled.ok) return settled
  return ok({
    task: task.data.slug,
    finding: settled.data.findings.find((each) => each.id === id),
    message: reason
      ? "Dismissed; the reason is kept as a project lesson."
      : "Taken up as the person's change request on that line. It goes out when they ask for changes on the final review.",
  })
}

export const REVIEW_CHANGE_VERBS: Record<
  string,
  (ctx: Ctx, args: string[]) => Promise<Result<unknown>>
> = {
  ask: askCmd,
  findings: findingsCmd,
  finding: findingCmd,
}
