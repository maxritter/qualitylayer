// `qualitylayer factory runs`: the recorded runs of a factory here or in every registered repository,
// as one short line each; one run with its rounds and their reasons; and what keeps going wrong.

import { canonicalFactoryId } from "../../core/factory/discovery.ts"
import { near } from "../../core/factory/near-name.ts"
import { problemsOf, versionsIn } from "../../core/factory-runs/problems.ts"
import { RUN_STATUSES, summaryOf } from "../../core/factory-runs/summary.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { factoriesEverywhere, projectFactories } from "../../server/factory-control.ts"
import { bad, formatTable } from "./factory-cli-shared.ts"
import { repoAt } from "./factory-control-cmds.ts"
import { allRuns, showRun } from "./factory-runs-one.ts"
import { strictArgs } from "./shared.ts"

const USAGE =
  "qualitylayer factory runs [<ref>] [--all-repos] [--status <s>] [--limit <n>] | --run <id> [--wait] [--raw] | <ref> --problems [--since <version|date>]"
const SWITCHES = ["all-repos", "raw", "problems", "wait", "json"]
const VALUES = ["status", "limit", "run", "since", "wait-seconds"]
const DEFAULT_LIMIT = 20

type Options = {
  ref: string | undefined
  values: Record<string, string>
  on: (name: string) => boolean
}

const meant = (word: string, from: readonly string[]): string => {
  const close = near(word, from, 3)
  return close ? ` Did you mean "${close}"?` : ""
}

function read(args: string[]): Result<Options> {
  const known = [...SWITCHES, ...VALUES].map((name) => `--${name}`)
  const unknown = args.find(
    (arg) => arg.startsWith("--") && !known.includes(arg.split("=")[0] ?? ""),
  )
  if (unknown) return bad(`Unknown option ${unknown}.${meant(unknown, known)} Usage: ${USAGE}`)
  const parsed = strictArgs(args, USAGE, { switches: SWITCHES, values: VALUES })
  if (!parsed.ok) return parsed
  const { words, values, on } = parsed.data
  const options = { ref: words[0], values, on }
  const wrong = conflict(options)
  return wrong ? bad(`${wrong} Usage: ${USAGE}`) : ok(options)
}

function conflict({ ref, values, on }: Options): string | null {
  const one = values.run !== undefined
  if (!one && (on("wait") || on("raw"))) return "--wait and --raw need --run."
  if (one && (on("problems") || ref)) return "--run names one run by itself."
  if (on("problems") && !ref) return "--problems needs the factory."
  if (values.since !== undefined && !on("problems")) return "--since goes with --problems."
  return null
}

/** The factory's id as runs record it; refused when no factory and no run is called so. */
async function factoryNamed(ctx: Ctx, ref: string): Promise<Result<string>> {
  const known = [...(await factoriesEverywhere(ctx)), ...(await projectFactories(ctx))].map(
    (entry) => entry.id,
  )
  const wanted = canonicalFactoryId(ref)
  const found = [wanted, `ql/${wanted}`].find((id) => known.includes(id))
  if (found) return ok(found)
  // A factory that was deleted since still has its runs.
  if ((await allRuns(ctx, undefined, wanted)).length > 0) return ok(wanted)
  return bad(
    `No factory is called ${ref}.${meant(ref, known)} \`qualitylayer factory list\` shows them.`,
  )
}

async function scopeOf(ctx: Ctx, allRepos: boolean): Promise<Result<string | undefined>> {
  if (allRepos) return ok(undefined)
  const repo = await repoAt(ctx)
  return repo.ok ? ok(repo.data.projectId) : repo
}

async function list(ctx: Ctx, options: Options, factoryId?: string): Promise<Result<unknown>> {
  const { values, on } = options
  const limit = values.limit === undefined ? DEFAULT_LIMIT : Number(values.limit)
  if (!Number.isInteger(limit) || limit < 1) return bad("--limit takes a number of runs from 1.")
  const status = values.status
  if (status !== undefined && !RUN_STATUSES.some((each) => each === status))
    return bad(
      `No run has the status ${status}.${meant(status, RUN_STATUSES)} It is one of ${RUN_STATUSES.join(", ")}.`,
    )
  const scope = await scopeOf(ctx, on("all-repos"))
  if (!scope.ok) return scope
  const found = (await allRuns(ctx, scope.data, factoryId))
    .map(summaryOf)
    .filter((run) => status === undefined || run.status === status)
  const runs = found.slice(0, limit)
  const rows = runs.map((run) => Object.values(run).map((value) => String(value ?? "-")))
  const table = runs[0] ? formatTable(Object.keys(runs[0]), rows) : "No factory runs yet."
  const rest = found.length - runs.length
  return {
    ok: true,
    data: { runs, ...(rest > 0 ? { more: rest } : {}) },
    terminalText: rest > 0 ? `${table}\n${rest} more: --limit ${found.length}` : table,
  }
}

async function problems(ctx: Ctx, options: Options, factoryId: string): Promise<Result<unknown>> {
  const scope = await scopeOf(ctx, options.on("all-repos"))
  if (!scope.ok) return scope
  const runs = (await allRuns(ctx, scope.data, factoryId)).filter((run) => !run.automationRun)
  const found = problemsOf(factoryId, runs, options.values.since)
  if (found) return ok(found)
  const versions = versionsIn(runs)
  return bad(
    `No run had the version ${options.values.since}. Give a date (2027-01-31)${versions.length > 0 ? ` or one of ${versions.join(", ")}` : ""}.`,
  )
}

export async function handleRuns(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const options = read(args)
  if (!options.ok) return options
  const { ref, values, on } = options.data
  if (values.run !== undefined) return showRun(ctx, options.data)
  if (ref === undefined) return list(ctx, options.data)
  const named = await factoryNamed(ctx, ref)
  if (!named.ok) return named
  return on("problems")
    ? problems(ctx, options.data, named.data)
    : list(ctx, options.data, named.data)
}
