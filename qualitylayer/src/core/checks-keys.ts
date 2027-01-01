// Input fingerprinting (`checkKeys`) for check record freshness proofs.

import { createHash } from "node:crypto"
import { join, resolve } from "node:path"
import type { Ctx } from "../ctx.ts"
import { inputEntry, repositoryInputs } from "./checks-inputs.ts"
import { shellRunner } from "./checks-runner.ts"
import { commandBun } from "./checks-runtime.ts"
import { fileRevision } from "./gate/revision.ts"
import { taskFiles } from "./git/task-change.ts"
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

/** What a command runs on: its proof of freshness, the whole checkout as `content`, and what lies beside the change. */
export type CheckedSource = NonNullable<Awaited<ReturnType<typeof checkKeys>>> & {
  content: string | null
  /** `besideDigest`: `key` leaves these files out, so a rerun asks for both. */
  foreign: string
}

/**
 * `key` is the proof of freshness a rerun may reuse. `inputs` is the same hash without the calling
 * process's PATH: what the source and the toolchain were. `tools` is what `key` holds beside the source,
 * `toolchain` the same without that PATH, which the App's server and a terminal do not share.
 */
export async function checkKeys(
  ctx: Ctx,
  task: Task,
  command: string,
  options: { bunVersion?: string; unavailable?: (reason: string) => void; external?: boolean } = {},
): Promise<{ key: string; inputs: string; tools: string; toolchain: string } | null> {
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
  try {
    // Another session's unfinished file is not this task's code: whether a pass stands beside it is `foreign`'s.
    const others = external ? [] : (await taskFiles(ctx, task)).others
    contents = await repositoryInputs(ctx, task.repoRoot, new Set(others))
    locks = await readLockInputs(ctx, task.repoRoot)
    const supplied = ctx.env.get("QUALITYLAYER_TEST_BINARY")
    if (supplied !== undefined && supplied.trim() !== "")
      program = await fileRevision(ctx, resolve(task.repoRoot, supplied))
  } catch (cause) {
    unavailable?.(cause instanceof Error ? cause.message : String(cause))
    return null
  }
  const inputs = {
    inputFormat: 5,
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
    toolchain,
  }
}
