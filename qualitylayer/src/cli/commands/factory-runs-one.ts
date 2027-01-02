// `qualitylayer factory runs --run <id>`: one run with its rounds and why each went back, its full
// record with `--raw`, and with `--wait` the same once it ends or needs somebody.

import { join } from "node:path"
import { runRounds, versionOf } from "../../core/factory-runs/rounds.ts"
import { runStatus } from "../../core/factory-runs/summary.ts"
import { factoryRunsDir } from "../../core/factory-runtime/paths.ts"
import { readFactoryPin } from "../../core/factory-runtime/pin-store.ts"
import { locateFactoryRunDir } from "../../core/factory-runtime/run-index.ts"
import { waitForRuntimeChange, waitSliceMs } from "../../core/run/watch-runtime.ts"
import { isArchived } from "../../core/task/archive.ts"
import { openQuestion } from "../../core/task/question-store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { FactoryRunRow } from "../../factory-contracts.ts"
import { locate } from "../../server/api-projects.ts"
import { factoryRunsAcrossRepos } from "../../server/factory-control.ts"
import { bad } from "./factory-cli-shared.ts"

type RunOptions = { values: Record<string, string>; on: (name: string) => boolean }

/** The rows of every run, without the stages' token figures, which the list does not show. */
export const allRuns = async (ctx: Ctx, projectId?: string, factoryId?: string) =>
  (
    await factoryRunsAcrossRepos(ctx, {
      ...(projectId ? { projectId } : {}),
      ...(factoryId ? { factoryId } : {}),
      usage: false,
    })
  ).runs

async function runNamed(ctx: Ctx, id: string): Promise<Result<FactoryRunRow>> {
  const runs = await allRuns(ctx)
  const exact = runs.find((run) => run.runId === id)
  const found = exact ? [exact] : runs.filter((run) => id.length >= 6 && run.runId.startsWith(id))
  const [only] = found
  if (only && found.length === 1) return ok(only)
  return bad(
    only
      ? `Several runs begin with ${id}: use the whole id.`
      : `No run is called ${id}. \`qualitylayer factory runs --all-repos\` lists them.`,
  )
}

/** What to do about a run, as one command. */
function nextFor(run: FactoryRunRow, status: string): string | null {
  if (status === "waiting-human" || status === "blocked-recovery")
    return run.taskSlug ? `qualitylayer inbox show ${run.taskSlug}` : null
  if (status === "running" || status === "starting" || status === "paused")
    return `qualitylayer factory runs --run ${run.runId} --wait`
  return status === "closed" ? null : `qualitylayer factory runs ${run.factoryId} --problems`
}

/** The page the run wrote: a scheduled round's report, or the task's result page. */
async function reportOf(ctx: Ctx, run: FactoryRunRow): Promise<string | null> {
  if (run.automationRun)
    return run.automationRun.hasPage
      ? join(factoryRunsDir(ctx, run.projectId), "pages", `${run.runId}.html`)
      : null
  const task = run.taskId ? await locate(ctx, run.taskId) : null
  const page = task?.ok ? join(task.data.task.dir, "artifacts", "page-verify.html") : null
  return page && (await ctx.fs.exists(page)) ? page : null
}

async function oneRun(ctx: Ctx, run: FactoryRunRow) {
  const status = runStatus(run)
  const round = run.automationRun
  return {
    run: run.runId,
    task: run.taskSlug,
    status,
    stage: run.stage ?? status,
    rounds: runRounds(run.attempts),
    report: await reportOf(ctx, run),
    version: versionOf(run),
    next: nextFor(run, status),
    ...(round ? { title: round.title, prs: round.prs, escalations: round.escalations } : {}),
  }
}

/** The run as it stands once it ends or needs somebody; null while an agent works on it. */
async function standing(ctx: Ctx, run: FactoryRunRow, dir: string): Promise<FactoryRunRow | null> {
  // A record read while it is written says nothing yet; one that is gone is over.
  const pin = await readFactoryPin(ctx, dir).catch(() => undefined)
  if (pin === undefined && (await ctx.fs.exists(dir))) return null
  if (!pin || (await isArchived(ctx, { runtimeDir: dir }))) return { ...run, archived: true }
  const { status, executingStageId } = pin.run
  const working = status === "running" || status === "starting"
  if (working && !(await openQuestion(ctx, { runtimeDir: dir }).catch(() => null))) return null
  const stage = executingStageId ?? (status === "completed" ? "end" : status)
  return { ...run, ...pin.run, stage }
}

/** The run once it ends or needs somebody; null when the wait's time is up. */
async function waitFor(
  ctx: Ctx,
  run: FactoryRunRow,
  seconds?: string,
): Promise<FactoryRunRow | null> {
  const dir = await locateFactoryRunDir(ctx, run.projectId, run.runId)
  const slice = waitSliceMs(ctx, seconds === undefined ? undefined : Number(seconds))
  return dir === null ? run : waitForRuntimeChange(dir, () => standing(ctx, run, dir), slice)
}

/** The stored run as the App reads it, with what each stage took. */
async function fullRecord(ctx: Ctx, run: FactoryRunRow): Promise<FactoryRunRow> {
  const { runs } = await factoryRunsAcrossRepos(ctx, { factoryId: run.factoryId })
  return { ...run, ...runs.find((each) => each.runId === run.runId) }
}

export async function showRun(ctx: Ctx, { values, on }: RunOptions): Promise<Result<unknown>> {
  const found = await runNamed(ctx, values.run ?? "")
  if (!found.ok) return found
  let run = found.data
  if (on("wait") && !run.automationRun && !run.archived)
    run = (await waitFor(ctx, run, values["wait-seconds"])) ?? run
  if (on("raw")) return ok(await fullRecord(ctx, run))
  const data = await oneRun(ctx, run)
  const rounds = data.rounds.map((round) =>
    [
      `${round.stage}  ${round.result}  ${round.minutes} min`,
      round.why ? `  ${round.why}` : "",
      round.sent_to ? `  back to ${round.sent_to}` : "",
    ].join(""),
  )
  const head = `${data.run}  ${data.task ?? "-"}  ${data.status} at ${data.stage}`
  // All a scheduled report has to say, unless it drew a page.
  const said = run.automationRun?.title ?? ""
  const next = data.next ? `Next: ${data.next}` : ""
  const text = [head, ...rounds, said, data.report ?? "", next]
  return { ok: true, data, terminalText: text.filter(Boolean).join("\n") }
}
