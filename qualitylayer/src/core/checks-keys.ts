// Input fingerprinting (`checkKeys`) for check record freshness proofs.

import { createHash } from "node:crypto"
import { join, resolve } from "node:path"
import type { Ctx } from "../ctx.ts"
import { inputEntry, repositoryInputs } from "./checks-inputs.ts"
import { type CheckParts, shellRunner } from "./checks-runner.ts"
import { commandBun } from "./checks-runtime.ts"
import { buildOwnPaths, fileRevision } from "./gate/revision.ts"
import { keptOwnChanges, ownEdits } from "./git/session-edits.ts"
import type { Task } from "./task/store.ts"

const LOCKFILE_PATHS = [
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "qualitylayer/bun.lock",
] as const

async function resolveBunForCommand(
  ctx: Ctx,
  repoRoot: string,
  command: string,
  bunVersion: string | undefined,
  unavailable?: (reason: string) => void,
): Promise<{ ok: true; bun: string | null } | { ok: false }> {
  if (bunVersion !== undefined) return { ok: true, bun: bunVersion }
  const found = await commandBun(ctx, repoRoot, command, async () => {
    if (ctx.runtime) return ctx.runtime.bunVersion(repoRoot)
    const version = await shellRunner("bun --version", repoRoot, 10_000)
    return version.exit === 0 && version.output.trim() ? version.output.trim() : null
  })
  if ("unavailable" in found) {
    unavailable?.(found.unavailable)
    return { ok: false }
  }
  return { ok: true, bun: found.bun }
}

async function readLockInputs(ctx: Ctx, repoRoot: string): Promise<[string, unknown][]> {
  const locks: [string, unknown][] = []
  for (const path of LOCKFILE_PATHS) {
    if (await ctx.fs.lstat?.(join(repoRoot, path)))
      locks.push([path, await inputEntry(ctx, join(repoRoot, path))])
  }
  return locks
}

/**
 * `named` with every file the task's own sessions edited: the scope its checks answer for. A test the
 * reviewer adds stands on no card and in no commit; another task's edits are never in it.
 */
export async function withOwnEdits(ctx: Ctx, task: Task, named: string[]): Promise<string[]> {
  const edited = await ownEdits(ctx, { id: task.repoId, root: task.repoRoot }, task.slug)
  const kept = await keptOwnChanges(ctx, task.runtimeDir)
  return [...new Set([...named, ...edited, ...kept.files.keys()])]
}

/** What a command runs on: its proof of freshness, and the whole checkout as `content`. */
export type CheckedSource = NonNullable<Awaited<ReturnType<typeof checkKeys>>> & {
  content: string | null
}

/**
 * `key` is the proof of freshness a rerun may reuse. `inputs` is the same hash without the calling
 * process's PATH: what the source and the toolchain were. `tools` is what `key` holds beside the source.
 */
export async function checkKeys(
  ctx: Ctx,
  task: Task,
  command: string,
  options: { bunVersion?: string; unavailable?: (reason: string) => void; external?: boolean } = {},
): Promise<{ key: string; inputs: string; tools: string; parts?: CheckParts } | null> {
  const { external, unavailable } = options
  const resolvedBun = await resolveBunForCommand(
    ctx,
    task.repoRoot,
    command,
    options.bunVersion,
    unavailable,
  )
  if (!resolvedBun.ok) return null
  let contents: unknown[]
  let locks: [string, unknown][]
  let program: string | null = null
  let own: string[] | null = null
  try {
    const named = external ? null : await buildOwnPaths(ctx, task)
    own = named === null ? null : await withOwnEdits(ctx, task, named)
    contents = await repositoryInputs(ctx, task.repoRoot, own)
    locks = await readLockInputs(ctx, task.repoRoot)
    const supplied = ctx.env.get("QUALITYLAYER_TEST_BINARY")
    if (supplied !== undefined && supplied.trim() !== "")
      program = await fileRevision(ctx, resolve(task.repoRoot, supplied))
  } catch (cause) {
    unavailable?.(cause instanceof Error ? cause.message : String(cause))
    return null
  }
  const inputs = {
    inputFormat: 4,
    ...(external ? { repository: task.repoId, checkout: task.repoRoot } : {}),
    contents,
    locks,
    program,
    command,
    os: process.platform,
    arch: process.arch,
    bun: resolvedBun.bun,
  }
  const digest = (value: unknown) =>
    createHash("sha256").update(JSON.stringify(value)).digest("hex")
  const short = (value: unknown) => digest(value).slice(0, 16)
  const toolchain = short({ ...inputs, contents: undefined })
  const path = ctx.env.get("PATH") ?? ""
  return {
    key: digest({ ...inputs, path }),
    inputs: digest(inputs),
    tools: short([toolchain, path]),
    ...(own !== null
      ? {
          parts: {
            files: Object.fromEntries(
              (contents as [string, unknown][]).map(([path, entry]) => [path, short(entry)]),
            ),
            toolchain,
          },
        }
      : {}),
  }
}
