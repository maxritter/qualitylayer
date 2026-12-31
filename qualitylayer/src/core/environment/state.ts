// The running product of one task (`x-qualitylayer.environment`), as `environment.json` in the task's
// runtime folder keeps it: what runs where, on which tree, and what did not start. Every process
// QualityLayer started stands here before it runs, so whoever finds the file can stop exactly those.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { ProcessIdentity } from "../run/contracts.ts"
import { pidAlive } from "../self.ts"
import { runs } from "./process.ts"

export type PartState = {
  id: string
  state: "waiting" | "starting" | "running" | "failed"
  shared?: true
  port?: number
  /** Where to look at it. */
  open?: string
  /** Where the code it runs on lies. */
  folder?: string
  /** That code: its digest, and in words. */
  tree?: { digest: string; words: string }
  /** The folder, command and ports it runs with: another one starts it again. */
  runsAs?: string
  /** The hash of the mark its processes carry; kept before the first one starts. */
  owner?: string
  process?: ProcessIdentity
  log?: string
  why?: string
}

export type EnvironmentState = {
  /** The process that starts it, while it does. */
  starting?: number
  parts: PartState[]
  signIn?: { run?: string; open?: string; folder: string }
  /** Worktrees the task named in place of a part's folder. */
  folders?: Readonly<Record<string, string>>
  /** The files copied into a worktree for it, each with its hash as copied: gone again when it stops. */
  copied?: Record<string, string>
  usedAt: number
}

export const ENVIRONMENT_FILE = "environment.json"

export const environmentFile = (runtimeDir: string): string => join(runtimeDir, ENVIRONMENT_FILE)

export async function readEnvironment(
  ctx: Ctx,
  runtimeDir: string,
): Promise<EnvironmentState | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(environmentFile(runtimeDir))) as EnvironmentState
  } catch {
    return null
  }
}

export const writeEnvironment = (
  ctx: Ctx,
  runtimeDir: string,
  state: EnvironmentState,
): Promise<void> =>
  ctx.fs.atomicWrite(environmentFile(runtimeDir), `${JSON.stringify(state, null, 2)}\n`, {
    mode: 0o600,
  })

/** One at a time starts or stops it; the others wait as long as a start may take. */
export const withEnvironment = <T>(
  ctx: Ctx,
  runtimeDir: string,
  waitMs: number,
  action: () => Promise<T>,
): Promise<T> =>
  ctx.fs.withLock(join(runtimeDir, "environment.lock"), action, {
    waitMs,
    label: "the running environment",
  })

/** The parts with a process QualityLayer started for this task. */
export const ownParts = (state: EnvironmentState | null): PartState[] =>
  state?.parts.filter(({ owner }) => owner !== undefined) ?? []

/** Unused this long, it stops. Each part a start gets to counts as use. */
export const IDLE_MS = 3_600_000

/** Whether a start is under way; after so long its number belongs to another process. */
export const isStarting = ({ starting, usedAt }: EnvironmentState, now: number): boolean =>
  starting !== undefined && now - usedAt < IDLE_MS && pidAlive(starting)

/** What the App and `environment status` show of it. */
export type EnvironmentView = {
  state: "starting" | "running" | "failed" | "stopped"
  parts: Pick<PartState, "id" | "state" | "open">[]
  /** What did not start, and why. */
  failed?: { id: string; why: string }
}

export function environmentView(state: EnvironmentState, now: number): EnvironmentView {
  const parts = state.parts.map(({ id, state, open }) => ({
    id,
    state,
    ...(open === undefined ? {} : { open }),
  }))
  if (isStarting(state, now)) return { state: "starting", parts }
  const failed = state.parts.find((part) => part.state === "failed")
  if (failed) return { state: "failed", parts, failed: { id: failed.id, why: failed.why ?? "" } }
  const running =
    state.parts.length > 0 &&
    state.parts.every((part) => part.state === "running" && (part.shared || runs(part)))
  return { state: running ? "running" : "stopped", parts }
}
