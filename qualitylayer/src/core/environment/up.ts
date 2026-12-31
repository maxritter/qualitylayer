// Starts what a factory declares as its running product, for one task: part after part, each on a port of
// its own, and says why where one does not start. Stopping it is down.ts.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  FactoryEnvironmentDef,
  FactoryEnvironmentPart,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { errorText } from "../factory/plain-record.ts"
import { endWithThisProcess, killProcessTree } from "../platform.ts"
import { commandOf, filled, launch, type Starting } from "./launch.ts"
import { copyInto, ownFolder, projectCheckout, treeOf } from "./place.ts"
import { answers, endProcess, freePort, runs } from "./process.ts"
import {
  type EnvironmentState,
  type PartState,
  readEnvironment,
  withEnvironment,
  writeEnvironment,
} from "./state.ts"

const portOf = (address: string): number => Number(URL.parse(address)?.port)

const rowOf = ({ parts }: EnvironmentState, { id }: FactoryEnvironmentPart): PartState =>
  parts.find((row) => row.id === id) as PartState

async function folderOf(at: Starting, part: FactoryEnvironmentPart): Promise<string> {
  const { ctx, task, state, project } = at
  const folder = state.folders?.[part.id] ?? (await ownFolder(ctx, part, task, project))
  if ((await ctx.fs.lstat?.(folder))?.kind !== "directory")
    throw new Error(`Its folder ${folder} is not there.`)
  return folder
}

/** Each part's port, known before the first one starts: a line may name any of them. */
async function givePorts({ spec, state }: Starting): Promise<void> {
  for (const part of spec.parts) {
    const row = rowOf(state, part)
    if (part.shared) row.port = part.port
    else if (row.port === undefined || !runs(row)) row.port = await freePort(row.port)
    if (row.port === undefined) delete row.port
  }
}

/** A part of this task's own: kept while it runs on this very code, else started again. */
async function startOwn(at: Starting, part: FactoryEnvironmentPart): Promise<string | null> {
  const { ctx, task, spec, state, project } = at
  const row = rowOf(state, part)
  const folder = await folderOf(at, part)
  row.folder = folder
  state.copied ??= {}
  await copyInto(ctx, spec.copy, folder, project, state.copied)
  const tree = await treeOf(ctx, folder)
  const address = filled(part.ready, state, part.id)
  const { runsAs } = commandOf(at, part, folder)
  const same = row.runsAs === runsAs && (part.reloads || row.tree?.digest === tree?.digest)
  const stands = same && runs(row) && (await answers(ctx, address))
  row.tree = tree
  if (stands) return null
  await endProcess(row)
  // An address on another part's port may answer already; at its own only a stranger would.
  const elsewhere = state.parts.some(({ id, port }) => id !== part.id && port === portOf(address))
  if (!elsewhere && (await answers(ctx, address)))
    return `Another program already answers at ${address}.`
  row.runsAs = runsAs
  row.log = join(task.runtimeDir, "environment", `${part.id}.log`)
  return launch(at, part, {
    folder,
    address,
    log: row.log,
    row,
    keep: () => writeEnvironment(ctx, task.runtimeDir, state),
    over: () => (runs(row) ? null : "It ended before it was ready."),
  })
}

/** A part for everything on this computer: used where it answers, else started and left running. */
async function startShared(at: Starting, part: FactoryEnvironmentPart): Promise<string | null> {
  const { ctx, state, project } = at
  const address = filled(part.ready, state, part.id)
  if (await answers(ctx, address)) return null
  if (part.run === undefined)
    return `Nothing answers at ${address}. It is kept up outside QualityLayer.`
  const folder = await folderOf(at, part)
  const key = createHash("sha256").update(`${project}\0${part.id}`).digest("hex").slice(0, 16)
  const place = join(ctx.home, "environments")
  const log = join(place, `${key}.log`)
  rowOf(state, part).log = log
  const start = async () =>
    (await answers(ctx, address))
      ? null
      : launch(at, part, {
          folder,
          address,
          log,
          row: {},
          keep: async () => {},
          // A command that starts containers ends well before they answer.
          over: () => null,
        })
  return ctx.fs.withLock(join(place, `${key}.lock`), start, {
    waitMs: (part.timeoutSeconds + 30) * 1000,
    label: `starting ${part.id}`,
  })
}

/** Ends what a start put up when this process is told to stop in the middle of it. */
function endStarted(started: ReadonlySet<number>): void {
  for (const pid of started)
    try {
      killProcessTree(pid)
    } catch {
      // It ended before.
    }
}

async function startPart(at: Starting, part: FactoryEnvironmentPart): Promise<boolean> {
  const { ctx, task, state } = at
  const row = rowOf(state, part)
  row.state = "starting"
  row.open = filled(part.open, state, part.id)
  state.usedAt = ctx.clock.now()
  await writeEnvironment(ctx, task.runtimeDir, state)
  const why = await (part.shared ? startShared : startOwn)(at, part).catch(errorText)
  row.state = why === null ? "running" : "failed"
  if (why !== null) row.why = why
  await writeEnvironment(ctx, task.runtimeDir, state)
  return why === null
}

/** The file as this start begins: what still runs is kept, and every part waits its turn. */
function beginning(
  before: EnvironmentState | null,
  spec: FactoryEnvironmentDef,
  folders: Readonly<Record<string, string>> | undefined,
  now: number,
): EnvironmentState {
  const named = { ...before?.folders, ...folders }
  return {
    starting: process.pid,
    ...(Object.keys(named).length > 0 ? { folders: named } : {}),
    ...(before?.copied ? { copied: before.copied } : {}),
    parts: spec.parts.map(({ id, shared }) => {
      const { why: _, ...kept } = before?.parts.find((part) => part.id === id) ?? {}
      return { ...kept, id, ...(shared ? { shared: true as const } : {}), state: "waiting" }
    }),
    usedAt: now,
  }
}

async function startAll(at: Starting): Promise<void> {
  const { spec, state, task } = at
  await givePorts(at)
  if (spec.signIn) {
    const { run, open } = spec.signIn
    state.signIn = {
      folder: task.repoRoot,
      ...(run === undefined ? {} : { run: filled(run, state) }),
      ...(open === undefined ? {} : { open: filled(open, state) }),
    }
  }
  // One after the other: a later part may ask an earlier one as it starts.
  for (const part of spec.parts) if (!(await startPart(at, part))) return
}

/** How long a start may take at most, for whoever waits for it. */
const longest = ({ parts }: FactoryEnvironmentDef): number =>
  parts.reduce((sum, { timeoutSeconds }) => sum + timeoutSeconds, 60) * 1000

/**
 * The task's environment, running on the code as it is, or with the part that did not start and why.
 * What runs on this code already is left alone. Null where the factory declares none.
 */
export async function environmentUp(
  ctx: Ctx,
  task: Starting["task"],
  run: ResolvedFactoryRun,
  folders?: Readonly<Record<string, string>>,
): Promise<EnvironmentState | null> {
  const spec = run.pinnedSpec.environment
  if (!spec) return null
  return withEnvironment(ctx, task.runtimeDir, longest(spec), async () => {
    const before = await readEnvironment(ctx, task.runtimeDir)
    const state = beginning(before, spec, folders, ctx.clock.now())
    const project = await projectCheckout(ctx, task.repoRoot)
    const started = new Set<number>()
    const forget = endWithThisProcess({ kill: () => endStarted(started) })
    try {
      await startAll({ ctx, task, run, spec, state, project, started })
    } finally {
      forget()
      delete state.starting
      state.usedAt = ctx.clock.now()
      await writeEnvironment(ctx, task.runtimeDir, state)
    }
    return state
  })
}
