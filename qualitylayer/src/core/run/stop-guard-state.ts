// What the stop guard remembers of one session's turns on one task (stop-guard.ts decides from it).

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { keyOf } from "../task/binding.ts"
import type { Task } from "../task/store.ts"

export type StopGuardState = {
  /**
   * Why the session may end its turn: the person asked something, for this turn or until the session
   * goes back to the workflow (`question`), or asked it to stop, until they send it on (`stop`).
   */
  off: "question" | "stop" | null
  /** The person's stop still stands: no wake but their own act sends the agent on. */
  held: boolean
  continuations: number
  /** The task's own record at the last continuation: once it moved, the build moves, and the cap counts anew. */
  record: string | null
  /** The last continuation asked whether it waits for a command of its own: the agent's work as it stood then. */
  askedWait: string | null
  seenFingerprints: Record<string, number>
  updatedAt: number
}

function defaultState(now: number): StopGuardState {
  return {
    off: null,
    held: false,
    continuations: 0,
    record: null,
    askedWait: null,
    seenFingerprints: {},
    updatedAt: now,
  }
}

export function guardPathByKey(runtimeDir: string, sessionKeyHash: string): string {
  return join(runtimeDir, "stop-intent", `${sessionKeyHash}.json`)
}

export async function readState(ctx: Ctx, path: string): Promise<StopGuardState> {
  try {
    const raw = JSON.parse(await ctx.fs.readFile(path)) as Partial<StopGuardState>
    return {
      off: raw.off === "question" || raw.off === "stop" ? raw.off : null,
      held: raw.held === true,
      continuations: typeof raw.continuations === "number" ? raw.continuations : 0,
      record: typeof raw.record === "string" ? raw.record : null,
      askedWait: typeof raw.askedWait === "string" ? raw.askedWait : null,
      seenFingerprints:
        raw.seenFingerprints && typeof raw.seenFingerprints === "object"
          ? { ...raw.seenFingerprints }
          : {},
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : ctx.clock.now(),
    }
  } catch {
    return defaultState(ctx.clock.now())
  }
}

export async function mutatePath<T>(
  ctx: Ctx,
  runtimeDir: string,
  path: string,
  fn: (state: StopGuardState) => T,
): Promise<T> {
  await ctx.fs.mkdir(join(runtimeDir, "stop-intent"))
  return ctx.fs.withLock(`${path}.lock`, async () => {
    const current = await readState(ctx, path)
    const out = fn(current)
    if (current.off !== "question") current.held = current.off === "stop"
    current.updatedAt = ctx.clock.now()
    await ctx.fs.atomicWrite(path, `${JSON.stringify(current)}\n`)
    return out
  })
}

export const mutateState = <T>(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  session: string,
  fn: (state: StopGuardState) => T,
): Promise<T> =>
  mutatePath(ctx, task.runtimeDir, guardPathByKey(task.runtimeDir, keyOf(session)), fn)
