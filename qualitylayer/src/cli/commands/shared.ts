import { didYouMean } from "../../core/factory/near-name.ts"
import { resolveBoundRepo } from "../../core/paths.ts"
import type { Said } from "../../core/run/person-asked.ts"
import { boundSlug, sessionKey } from "../../core/task/binding.ts"
import {
  loadTask,
  lostIdentity,
  resolveTask,
  restoreLostIdentity,
  type Task,
} from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"

export async function requireTask(ctx: Ctx, restore = false): Promise<Result<Task>> {
  // Run from outside a repository, a bound session still reaches its own task's repository.
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  // `plan draft` puts back the front matter of a Plan file written over in Plan.
  const task =
    (await resolveTask(ctx, repo.data)) ??
    (restore && (await restoreLostIdentity(ctx, repo.data)) !== null
      ? await resolveTask(ctx, repo.data)
      : null)
  if (task === null) {
    // A lost identity is no missing task: callers that fall back on `no_task` must not.
    const lost = await lostIdentity(ctx, repo.data)
    return lost !== null
      ? err({ code: "task_unreadable", message: lost.message })
      : err({ code: "no_task", message: "no open task in this repository" })
  }
  return ok(task)
}

/**
 * The task this session works on, also once its change is approved: for what the person still decides
 * then, such as its pull request. `requireTask` finds open tasks only.
 */
export async function requireOwnTask(ctx: Ctx): Promise<Result<Task>> {
  const repo = await resolveBoundRepo(ctx)
  const key = ctx.env.get("QUALITYLAYER_TASK") ? null : sessionKey(ctx.env)
  const slug = repo.ok && key !== null ? boundSlug(ctx, repo.data.id, key) : null
  const own = repo.ok && slug !== null ? await loadTask(ctx, repo.data, slug) : null
  if (own?.stage === "shipped") return ok(own)
  const open = await requireTask(ctx)
  if (open.ok || open.error.code !== "no_task") return open
  return err({
    code: "no_task",
    message:
      "No open task in this repository. Name an approved one with --task <task>; `qualitylayer tasks --all` lists them.",
  })
}

/** Return a context scoped to the named task slug via QUALITYLAYER_TASK. */
export function withTask(ctx: Ctx, slug: string): Ctx {
  const inner = ctx.env
  return {
    ...ctx,
    env: { cwd: inner.cwd, get: (name) => (name === "QUALITYLAYER_TASK" ? slug : inner.get(name)) },
  }
}

/** Extract `--task <slug>` or `--task=<slug>` before any `--` separator; returns `bad: true` if `--task` has no value. */
export function extractTaskFlag(args: string[]): {
  args: string[]
  slug?: string
  bad?: boolean
} {
  const dash = args.indexOf("--")
  const head = dash === -1 ? args : args.slice(0, dash)
  const tail = dash === -1 ? [] : args.slice(dash)
  const flagIndex = head.indexOf("--task")
  if (flagIndex !== -1) {
    const slug = head[flagIndex + 1]?.trim()
    const rest = [
      ...head.filter((_, index) => index !== flagIndex && index !== flagIndex + 1),
      ...tail,
    ]
    if (!slug || slug.startsWith("-")) return { args: rest, bad: true }
    return { args: rest, slug }
  }
  const eqIndex = head.findIndex((arg) => arg.startsWith("--task="))
  if (eqIndex !== -1) {
    const slug = head[eqIndex]?.slice("--task=".length).trim()
    const rest = [...head.filter((_, index) => index !== eqIndex), ...tail]
    return slug ? { args: rest, slug } : { args: rest, bad: true }
  }
  return { args }
}

/** Takes `--asked "<the person's words>"` out of the words, for a command that reads the rest itself. */
export function splitAsked(args: readonly string[]): { asked: string | undefined; rest: string[] } {
  const at = args.indexOf("--asked")
  return at === -1
    ? { asked: undefined, rest: [...args] }
    : { asked: args[at + 1], rest: args.filter((_, index) => index !== at && index !== at + 1) }
}

/** A reply with the person's whole message that allowed what it reports. */
export const withWords = (reply: Result<unknown>, said: Said | null): Result<unknown> =>
  reply.ok && said !== null
    ? { ...reply, data: { ...(reply.data as object), asked: said.message } }
    : reply

/** Split `--flag value` / `--flag=value` / `--flag` options from positional arguments. */
export function parseArgs(
  args: string[],
  valued: string[] = [],
): { positional: string[]; flags: Record<string, string | true> } {
  const positional: string[] = []
  const flags: Record<string, string | true> = {}
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ""
    if (arg.startsWith("--") && arg.length > 2) {
      const eq = arg.indexOf("=")
      if (eq > 2 && valued.includes(arg.slice(2, eq))) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1)
        continue
      }
      const name = arg.slice(2)
      if (valued.includes(name) && args[i + 1] !== undefined) {
        flags[name] = args[i + 1] as string
        i++
      } else flags[name] = true
    } else positional.push(arg)
  }
  return { positional, flags }
}

/** The first option the command does not know, with the one that was probably meant; null without one. */
export function unknownOption(
  flags: Record<string, string | true>,
  known: readonly string[],
): string | null {
  const names = Object.keys(flags).map((flag) => flag.split("=")[0] ?? "")
  const name = names.find((each) => !known.includes(each))
  return name === undefined
    ? null
    : `Unknown option --${name}.${didYouMean(
        `--${name}`,
        known.map((each) => `--${each}`),
      )}`
}

/**
 * `parseArgs` that refuses what the command does not know: an unlisted flag, a value flag without its
 * value, a switch given one, or more than `max` words.
 */
export function strictArgs(
  args: string[],
  usage: string,
  known: { values?: string[]; switches?: string[]; max?: number },
): Result<{ words: string[]; values: Record<string, string>; on: (name: string) => boolean }> {
  const { positional, flags } = parseArgs(args, known.values)
  const values: Record<string, string> = {}
  const on = new Set<string>()
  const unknown = unknownOption(flags, [...(known.switches ?? []), ...(known.values ?? [])])
  const message = [unknown, `usage: ${usage}`].filter(Boolean).join(" ")
  const refused = err({ code: "bad_args", message })
  if (unknown !== null || positional.length > (known.max ?? 1)) return refused
  for (const [name, value] of Object.entries(flags)) {
    if (value === true && known.switches?.includes(name)) on.add(name)
    else if (value !== true && !value.startsWith("--")) values[name] = value
    else return refused
  }
  return ok({ words: positional, values, on: (name) => on.has(name) })
}
