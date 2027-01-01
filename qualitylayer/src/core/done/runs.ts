// A command QualityLayer ran to prove a point, and the code it ran on. A run counts only while that code
// is the one that stands.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type CommandRunner, checkTimeoutMs, type Ran } from "../checks.ts"
import { checkKeys } from "../checks-keys.ts"
import { RECORDS_DIR } from "../docs/names.ts"
import { buildRevision, fileRevision } from "../gate/revision.ts"
import { checkoutContent } from "../git/checkout-content.ts"
import { approvedCheckouts } from "../git/implement-repository.ts"
import { shellQuote } from "../shell.ts"
import { readReviewed } from "../ship/reviewed.ts"
import type { Task } from "../task/store.ts"

/** What a run rests on. A value that could not be read, or that moved while it ran, is null and proves nothing. */
export type CodeNow = {
  /** The build's change. */
  revision: string | null
  /** Every file of the checkout but other tasks', the lockfiles, and the Plan's other repositories. */
  code: string | null
  /** The same whatever folder, commit or branch the files are in. */
  content: string | null
}

export type PointRun = CodeNow & {
  point: number
  /** The point's words when it ran: reworded, the run proves nothing. */
  asked: string
  command: string
  exit: number | null
  at: number
  /** When the agent named it for the point, where `done` ran it later or again. */
  named?: number
  /** The output, from the task folder. */
  log: string
  /** Files that lay in the checkout while it ran and are not in the change. */
  beside?: string[]
}

const runsPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "points.json")

export async function readPointRuns(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<PointRun[]> {
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(runsPath(task))) as unknown
    return Array.isArray(parsed) ? (parsed as PointRun[]) : []
  } catch {
    return []
  }
}

export async function savePointRun(ctx: Ctx, task: Task, run: PointRun): Promise<void> {
  const path = runsPath(task)
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const kept = await readPointRuns(ctx, task)
    await ctx.fs.atomicWrite(path, `${JSON.stringify([...kept, run])}\n`)
  })
}

/** Whether a run counts on this code: the same inputs, or the same bytes whatever was committed meanwhile. */
export const ranOn = (run: Pick<CodeNow, "code" | "content">, now: CodeNow): boolean =>
  (run.code !== null && run.code === now.code) ||
  (run.content !== null && run.content === now.content)

/**
 * The code as it is now. While the change is the one that passed, and once it was approved, that is the
 * code of the pass: a commit of it, or a file beside it, takes back nothing that was proven.
 */
export async function codeNow(ctx: Ctx, task: Task): Promise<CodeNow> {
  const passed = (await readReviewed(ctx, task))?.code
  if (passed !== undefined && task.stage === "shipped") return passed
  const roots = approvedCheckouts(ctx, task).then((all) => all.map(({ root }) => root))
  const each = <T>(read: (root: string) => Promise<T>) =>
    roots.then((all) => Promise.all(all.map(read))).catch(() => [null])
  const [revision, own, second, content] = await Promise.all([
    buildRevision(ctx, task).catch(() => null),
    // Bun is left out: the App and a terminal may find another one, and the code is the same.
    checkKeys(ctx, task, "", { bunVersion: "" }),
    each((root) => fileRevision(ctx, root)),
    roots.then((all) => Promise.all([task.repoRoot, ...all].map((r) => checkoutContent(ctx, r)))),
  ])
  if (passed !== undefined && revision !== null && passed.revision === revision) return passed
  const joined = (first: string | undefined, rest: (string | null)[]) =>
    first === undefined || rest.includes(null) ? null : [first, ...rest].join(":")
  return { revision, code: joined(own?.inputs, second), content: joined(own?.toolchain, content) }
}

/** A finished command and the code it ran on. */
export type Attempt = { ran: Ran; on: CodeNow; moved: boolean }

/** Run a command in the checkout; nothing is recorded yet. */
export async function attempt(
  ctx: Ctx,
  task: Task,
  command: string,
  runner: CommandRunner,
): Promise<Attempt> {
  const before = await codeNow(ctx, task)
  const ran = await runner(command, task.repoRoot, checkTimeoutMs(ctx))
  const after = await codeNow(ctx, task)
  const same = (key: keyof CodeNow) => (after[key] === before[key] ? before[key] : null)
  const on = { revision: same("revision"), code: same("code"), content: same("content") }
  return { ran, on, moved: on.revision !== before.revision || on.code !== before.code }
}

/** Keep a run's output under the task's records; its address there. */
export async function keepOutput(
  ctx: Ctx,
  task: Task,
  name: string,
  command: string,
  { output, exit }: Pick<Ran, "output" | "exit">,
): Promise<string> {
  const log = `${RECORDS_DIR}/${name}.txt`
  await ctx.fs.mkdir(join(task.dir, RECORDS_DIR))
  const end = output.endsWith("\n") ? "" : "\n"
  await ctx.fs.writeFile(
    join(task.dir, log),
    `$ ${command}\n${output}${end}exit ${exit ?? "at the time limit"}\n`,
  )
  return log
}

/** The place of an output whose command was named and did not run yet. */
export async function keepNotRun(ctx: Ctx, task: Task, name: string, command: string) {
  const log = `${RECORDS_DIR}/${name}.txt`
  await ctx.fs.mkdir(join(task.dir, RECORDS_DIR))
  await ctx.fs.writeFile(
    join(task.dir, log),
    `$ ${command}\nNot run yet: \`qualitylayer done\` runs it with the checks.\n`,
  )
  return log
}

/** One argument for the shell the runner starts, taken literally. */
function quoted(word: string): string {
  if (process.platform === "win32")
    return /[\s"&|<>^%]/.test(word) ? `"${word.replaceAll('"', '""')}"` : word
  return /^[\w@%+=:,./-]+$/.test(word) ? word : shellQuote(word)
}

/**
 * The command line for the words after `--`: one word is a shell line as written; several are an
 * argv, each quoted so the program receives exactly what the agent's shell passed.
 */
export function commandLine(given: readonly string[]): string {
  return given.length === 1 ? (given[0] ?? "").trim() : given.map(quoted).join(" ")
}
