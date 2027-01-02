// The ungated lists of tasks: `tasks`, with `--cost` for what each one took, and `find`.

import { dirname } from "node:path"
import { taskCost } from "../../core/cost/index.ts"
import type { TaskCost } from "../../core/cost/labels.ts"
import { didYouMean } from "../../core/factory/near-name.ts"
import { type Entry, parseDuration, scan } from "../../core/find/scan.ts"
import { type RepoRef, resolveRepo } from "../../core/paths.ts"
import { STAGE_ORDER } from "../../core/task/stages.ts"
import { isTerminal, loadTask, type Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { taskSummary } from "../../server/api.ts"
import { statusOf } from "../../ui/live-status.ts"
import { renderText, textWithLine } from "../output.ts"
import { strictArgs } from "./shared.ts"
import { waitCmd } from "./tasks-wait.ts"

/** `status` is the Plan's own ("approved" from the build on), so an open task also gets Home's words. */
async function withHomeWords(ctx: Ctx, entries: readonly Entry[]): Promise<Entry[]> {
  const now = ctx.clock.now()
  return Promise.all(
    entries.map(async (entry) => {
      if (entry.archived || entry.step === null || isTerminal(entry.step)) return entry
      // A task whose records cannot be read keeps its own status; the others go on.
      const summary = await taskSummary(ctx, entry.id).catch(() => null)
      return summary?.ok ? { ...entry, words: statusOf(summary.data, now).row.words } : entry
    }),
  )
}

/**
 * A list as a person reads it: archived tasks only with `--all`, which `again` repeats the command
 * with. `data` keeps every task, an archived one marked, so a script reads what it always read;
 * the reader's `status` is Home's words where there are some. `about` is what the reader is told of
 * the shown ones alone.
 */
function withoutArchived<K extends "tasks" | "results">(
  data: { [key in K]: readonly Entry[] },
  key: K,
  shown: { all: boolean; again: string },
  about: Record<string, unknown> = {},
): Result<unknown> {
  const entries = data[key]
  const visible = entries
    .filter((entry) => shown.all || !entry.archived)
    .map(({ archived, words, ...entry }) => ({
      ...entry,
      status: archived ? "archived" : (words ?? entry.status),
    }))
  const hidden = entries.length - visible.length
  const text = { ...data, ...about, [key]: visible }
  const line = `${hidden} archived ${hidden === 1 ? "task" : "tasks"} not shown: ${shown.again} --all`
  return {
    ok: true,
    data,
    terminalText: hidden === 0 ? renderText(ok(text)) : textWithLine(text, line),
  }
}

export async function findCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const all = args.includes("--all")
  const query = args
    .filter((arg) => arg !== "--all")
    .join(" ")
    .trim()
  if (query === "")
    return err({ code: "bad_args", message: 'usage: qualitylayer find "<text>" [--all]' })
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  const results = await withHomeWords(ctx, await scan(ctx, repo.data, { query }))
  const again = `qualitylayer find ${JSON.stringify(query)}`
  return withoutArchived({ results }, "results", { all, again })
}

/** `tasks --cost` reads for at most this long, then reports the rest as pending. */
export const COST_BUDGET_MS = 20_000
const COST_PERIOD_MS = 30 * 86_400_000

/** A task's numbers as a script reads them: active time, all tokens, and usd where it can be priced. */
export type CostFigures = {
  usd: number | null
  active_ms: number
  tokens: number
}

export type CostRow = Entry & { cost: CostFigures | null }

async function readEntryCost(
  ctx: Ctx,
  repo: RepoRef,
  entry: Entry,
  read: (ctx: Ctx, task: Task) => Promise<TaskCost>,
): Promise<CostFigures | null> {
  // `path` is `<checkout>/docs/plans/<slug>`: the task is read from the checkout that holds it.
  const task = await loadTask(
    ctx,
    { root: dirname(dirname(dirname(entry.path))), id: repo.id },
    entry.task,
  )
  if (task === null) return null
  try {
    const { total } = await read(ctx, task)
    // A model without a price makes the figure unknown, as the App's shipped summary does.
    const unpriced = total.usd === null || (total.unpriced ?? []).some((row) => row.tokens > 0)
    return {
      usd: unpriced ? null : total.usd,
      active_ms: total.ms,
      tokens: total.all,
    }
  } catch {
    // records that cannot be read leave this task without a cost; the others go on
    return null
  }
}

/**
 * Each task of `entries` (newest first) with its cost. `taskCost` has no deadline of its own, so
 * the command keeps the bound: the clock is read before each task, and once `budgetMs` is spent the
 * tasks not reached come back with `cost: null` and are counted as pending. What was read is kept in
 * the cost ledger, so asking again goes faster. A v11 plan or a task that cannot be read has no
 * records to read: its cost is null and it is not pending.
 */
export async function costRows(
  ctx: Ctx,
  repo: RepoRef,
  entries: Entry[],
  options: { budgetMs?: number; read?: (ctx: Ctx, task: Task) => Promise<TaskCost> } = {},
): Promise<{ tasks: CostRow[]; complete: boolean; pending: number }> {
  const budgetMs = options.budgetMs ?? COST_BUDGET_MS
  const read = options.read ?? taskCost
  const start = ctx.clock.now()
  const tasks: CostRow[] = []
  let pending = 0
  let spent = false
  for (const entry of entries) {
    if (entry.flow !== "current") {
      tasks.push({ ...entry, cost: null })
      continue
    }
    spent = spent || ctx.clock.now() - start >= budgetMs
    if (spent) {
      pending++
      tasks.push({ ...entry, cost: null })
      continue
    }
    tasks.push({ ...entry, cost: await readEntryCost(ctx, repo, entry, read) })
  }
  return { tasks, complete: pending === 0, pending }
}

const TASKS_USAGE =
  "qualitylayer tasks [--all] [--status <status>] [--since <duration>] [--cost] | tasks --wait [<task>...]"

type Listed = {
  status: string | undefined
  sinceMs: number | undefined
  all: boolean
  cost: boolean
}

function readList(args: string[]): Result<Listed> {
  const parsed = strictArgs(args, TASKS_USAGE, {
    values: ["status", "since"],
    switches: ["all", "cost"],
    max: 0,
  })
  if (!parsed.ok) return parsed
  const { status, since } = parsed.data.values
  const cost = parsed.data.on("cost")
  const sinceMs = since === undefined ? (cost ? COST_PERIOD_MS : undefined) : parseDuration(since)
  if (sinceMs === null)
    return err({ code: "bad_args", message: "--since takes a duration like 12h, 30d or 2w" })
  // Asking for the archived ones by status is asking for them.
  return ok({ status, sinceMs, cost, all: parsed.data.on("all") || status === "archived" })
}

/** An empty list says that no task stands there; a word that is no status says that instead. */
async function unknownStatus(
  ctx: Ctx,
  repo: RepoRef,
  status: string,
): Promise<Result<never> | null> {
  const used = (await scan(ctx, repo)).map((entry) => entry.status)
  const known = [...new Set(["draft", "approved", ...STAGE_ORDER, "archived", ...used])]
  return known.includes(status)
    ? null
    : err({
        code: "bad_args",
        message: `No task has the status ${status}.${didYouMean(status, known)} It is one of ${known.join(", ")}.`,
      })
}

export async function tasksCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args.includes("--wait")) return waitCmd(ctx, args)
  const list = readList(args)
  if (!list.ok) return list
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  const found = await scan(ctx, repo.data, list.data)
  const { status } = list.data
  const wrong = found.length === 0 && status ? await unknownStatus(ctx, repo.data, status) : null
  if (wrong !== null) return wrong
  const entries = await withHomeWords(ctx, found)
  const shown = { all: list.data.all, again: ["qualitylayer tasks", ...args].join(" ") }
  return list.data.cost
    ? withCosts(ctx, repo.data, entries, shown)
    : withoutArchived({ tasks: entries }, "tasks", shown)
}

/** The list with what each task took. */
async function withCosts(
  ctx: Ctx,
  repo: RepoRef,
  entries: Entry[],
  shown: { all: boolean; again: string },
): Promise<Result<unknown>> {
  // The bound can be set from the environment (tests and the acceptance run use 0).
  const given = ctx.env.get("QUALITYLAYER_COST_BUDGET_MS")
  const budgetMs = given === undefined || given.trim() === "" ? Number.NaN : Number(given)
  const budget = Number.isFinite(budgetMs) && budgetMs >= 0 ? budgetMs : COST_BUDGET_MS
  const start = ctx.clock.now()
  const hidden = (entry: Entry) => entry.archived === true && !shown.all
  const { tasks: seen, ...about } = await costRows(
    ctx,
    repo,
    entries.filter((entry) => !hidden(entry)),
    { budgetMs: budget },
  )
  // What is not shown is read last, with the time that is left.
  const rest = await costRows(ctx, repo, entries.filter(hidden), {
    budgetMs: budget - (ctx.clock.now() - start),
  })
  const rows = new Map([...seen, ...rest.tasks].map((row) => [row.path, row]))
  const costs = {
    tasks: entries.flatMap(({ path }) => rows.get(path) ?? []),
    complete: about.complete && rest.complete,
    pending: about.pending + rest.pending,
  }
  return withoutArchived(costs, "tasks", shown, about)
}
