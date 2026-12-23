import { dirname, join } from "node:path"
import type { Ctx, Result } from "../../ctx.ts"
import { type Missing, refused } from "../next/refusal.ts"
import type { Task } from "../task/store.ts"

type Via = "github"

/** What was pushed for the final review, kept beside the task's gate (`outside-approval-final.json`). */
export type Sent = {
  version: 1
  via: Via
  /** GitHub's compare page, prefilled: where the person creates the pull request. */
  compare?: string
  /** The pull request, once the person created it (found by its branch). */
  url?: string
  number?: number
  branch: string
  base: string
  /** The commit pushed: an approval counts only on it. */
  head: string
  /** Who pushed it: their own review never approves. */
  sender: string
  at: number
  /** Approving reviews already counted, by id: each settles one review. An older file also holds comments' ids. */
  seen: string[]
  /** The request was closed or merged on GitHub: nothing waits there, the next send starts again. */
  closed?: true
}

export type Run = { code: number; stdout: string; stderr: string }

export const GH = {
  program: "gh",
  login: "gh auth login",
  install: "install GitHub's gh (https://cli.github.com)",
}

/** The longest prefilled compare page QualityLayer opens: browsers and GitHub take about 8 000 characters. */
export const MAX_LINK = 7000

const sentPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "outside-approval-final.json")

export async function readSentFile(ctx: Ctx, path: string): Promise<Sent | null> {
  try {
    const sent = JSON.parse(await ctx.fs.readFile(path)) as Sent
    return sent.version === 1 && sent.via === "github" ? sent : null
  } catch {
    return null
  }
}

export async function writeSentFile(ctx: Ctx, path: string, sent: Sent): Promise<void> {
  await ctx.fs.mkdir(dirname(path))
  await ctx.fs.atomicWrite(path, `${JSON.stringify(sent, null, 2)}\n`)
}

export const readSent = (ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<Sent | null> =>
  readSentFile(ctx, sentPath(task))

export const writeSent = (ctx: Ctx, task: Pick<Task, "runtimeDir">, sent: Sent): Promise<void> =>
  writeSentFile(ctx, sentPath(task), sent)

/** A program in a folder with the person's environment; `env` adds to it. Null when not installed. */
export async function exec(
  ctx: Ctx,
  cwd: string,
  cmd: string[],
  env: Record<string, string> = {},
): Promise<Run | null> {
  const path = ctx.env.get("PATH") ?? ""
  const program = Bun.which(cmd[0] as string, { PATH: path })
  if (program === null) return null
  const base = Object.fromEntries(
    Object.keys(process.env).flatMap((key) => {
      const value = ctx.env.get(key)
      return value === undefined ? [] : [[key, value]]
    }),
  )
  const proc = Bun.spawn([program, ...cmd.slice(1)], {
    cwd,
    env: { ...base, PATH: path, HOME: ctx.env.get("HOME") ?? "", GH_PROMPT_DISABLED: "1", ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    signal: AbortSignal.timeout(60_000),
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { code, stdout, stderr }
}

const said = (run: Run) => run.stderr.trim().split("\n").slice(0, 2).join(" ").slice(0, 300)

export async function git(
  ctx: Ctx,
  cwd: string,
  args: string[],
  env: Record<string, string> = {},
): Promise<Run> {
  const done = await exec(ctx, cwd, ["git", ...args], env)
  return done ?? { code: 127, stdout: "", stderr: "git is not installed" }
}

export function ghMissing(): Result<never> {
  return refused("gh is not installed, so the change cannot go to GitHub.", [
    { what: "gh", move: `${GH.install}, then ${GH.login}` },
    { what: "another way to get it approved", move: "approve in the QualityLayer App" },
  ])
}

export const failed = (what: string, run: Run, moves: Missing[]): Result<never> =>
  refused(`${what}${said(run) ? `: ${said(run)}` : ""}`, moves)

export const str = (value: unknown) =>
  typeof value === "string" ? value : value === undefined || value === null ? "" : String(value)

export const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? (value as Record<string, unknown>[]) : []

export const json = (run: Run | null): unknown => {
  if (run === null || run.code !== 0) return null
  try {
    return JSON.parse(run.stdout)
  } catch {
    return null
  }
}

/** The link the person opens: the request once it exists, else the compare page. */
export const linkOf = (sent: Sent): string => sent.url ?? sent.compare ?? ""

export const viaOf = (word: string | undefined): Via | null => (word === "github" ? word : null)
