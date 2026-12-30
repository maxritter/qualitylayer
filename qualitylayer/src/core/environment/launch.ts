// Starts one part of the environment under a mark of its own and waits until it answers. The commands are
// the ones pinned to the task when the person started it, as a check suite's are, and they get the same
// bare environment: a file changed since runs nothing.

import { dirname } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  FactoryEnvironmentDef,
  FactoryEnvironmentPart,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { chosenParameters } from "../factory/task-settings.ts"
import { shellArgv } from "../factory-runtime/check-command-line.ts"
import { buildScrubbedCheckEnv } from "../factory-runtime/check-environment.ts"
import type { Task } from "../task/store.ts"
import { copiedSecrets } from "./place.ts"
import {
  answers,
  endProcess,
  lastLines,
  newOwner,
  type StartedProcess,
  startProcess,
} from "./process.ts"
import type { EnvironmentState, PartState } from "./state.ts"

const LOOK_MS = 250

export type Starting = {
  ctx: Ctx
  task: Pick<Task, "repoRoot" | "runtimeDir" | "slug">
  run: ResolvedFactoryRun
  spec: FactoryEnvironmentDef
  state: EnvironmentState
  /** The project's own checkout, where a task in a worktree came from. */
  project: string
  /** What this start put up so far: it ends with this process while the start is under way. */
  started: Set<number>
}

const portName = (id: string) => `QL_PORT_${id.toUpperCase().replaceAll("-", "_")}`

/** A line of the file with the ports in it. */
export function filled(line: string, { parts }: EnvironmentState, own?: string): string {
  return line.replace(/\{port(?::([^}]*))?\}/g, (token, id: string | undefined) => {
    const port = parts.find((part) => part.id === (id ?? own))?.port
    return port === undefined ? token : String(port)
  })
}

/** The command as this task runs it, with the variables it gets. */
export function commandOf(at: Starting, part: FactoryEnvironmentPart, folder: string) {
  const { ctx, task, run, state } = at
  const ports = Object.fromEntries(
    state.parts.flatMap(({ id, port }) =>
      port === undefined ? [] : [[portName(id), String(port)]],
    ),
  )
  const own = state.parts.find(({ id }) => id === part.id)?.port
  const line = {
    command: filled(part.run ?? "", state, part.id),
    repoRoot: task.repoRoot,
    params: chosenParameters(run),
  }
  const words = shellArgv(line, "")
  const metadata = { QL_TASK: task.slug, QL_WORKTREE: task.repoRoot, ...ports }
  return {
    words: ctx.env.command?.(words, true) ?? words,
    env: {
      ...buildScrubbedCheckEnv(ctx.env, { metadata }),
      ...(own === undefined ? {} : { PORT: String(own) }),
    },
    runsAs: JSON.stringify([folder, words, ports]),
  }
}

type Launch = {
  folder: string
  address: string
  log: string
  row: Pick<PartState, "owner" | "process">
  keep: () => Promise<void>
  /** Why it is over before it answered, or null while it may still. */
  over: () => string | null
}

/** Waits until the part answers; why it does not, or null. */
async function notReady(
  { ctx, spec }: Starting,
  { timeoutSeconds }: FactoryEnvironmentPart,
  { folder, address, log, over }: Launch,
  started: StartedProcess,
): Promise<string | null> {
  const until = ctx.clock.now() + timeoutSeconds * 1000
  let why: string | null = null
  while (why === null && ctx.clock.now() < until) {
    await ctx.clock.sleep(LOOK_MS)
    const code = started.exitCode()
    // An answer counts only from its own process: another program may hold the port.
    why = code ? `It ended with exit code ${code} before it was ready.` : over()
    if (why === null && (await answers(ctx, address))) return null
  }
  const said = await lastLines(ctx, log, await copiedSecrets(ctx, spec.copy, folder))
  // The first line stands alone in the App.
  return [
    why ?? `It did not answer at ${address} within ${timeoutSeconds} s.`,
    said === "" ? "It wrote nothing." : `Its last lines:\n${said}`,
  ].join("\n")
}

/** Starts the command of a part; why it is not ready, or null. */
export async function launch(
  at: Starting,
  part: FactoryEnvironmentPart,
  given: Launch,
): Promise<string | null> {
  const { ctx } = at
  const { row, log } = given
  const { hash, env: mark } = newOwner()
  row.owner = hash
  delete row.process
  // On file before it runs: should this process die now, its mark still finds what it started.
  await given.keep()
  const { words, env } = commandOf(at, part, given.folder)
  await ctx.fs.mkdir(dirname(log), { mode: 0o700 })
  const started = await startProcess(words, { cwd: given.folder, env: { ...env, ...mark }, log })
  at.started.add(started.pid)
  if (started.identity) row.process = { ...started.identity, ownerHash: hash }
  await given.keep()
  const why = await notReady(at, part, given, started)
  // Once a shared part answers, others use it.
  if (why !== null || part.shared) at.started.delete(started.pid)
  if (why === null) return null
  await endProcess(row)
  delete row.owner
  delete row.process
  return why
}
