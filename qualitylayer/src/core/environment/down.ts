// Stops a task's environment, and keeps its logs small while it runs.

import type { Ctx } from "../../ctx.ts"
import { removeCopies } from "./place.ts"
import { capLog, endProcess } from "./process.ts"
import {
  type EnvironmentState,
  readEnvironment,
  withEnvironment,
  writeEnvironment,
} from "./state.ts"

/** A start that is under way is waited for: what it starts is on file then. */
const WAIT_MS = 10 * 60_000

/**
 * Stops what QualityLayer started for this task; a shared part stays. `still` is asked once nobody else
 * is at it: a start that came first may have made the reason to stop an old one.
 */
export async function environmentDown(
  ctx: Ctx,
  runtimeDir: string,
  still: (state: EnvironmentState) => Promise<boolean> = async () => true,
): Promise<void> {
  if ((await readEnvironment(ctx, runtimeDir)) === null) return
  await withEnvironment(ctx, runtimeDir, WAIT_MS, async () => {
    const state = await readEnvironment(ctx, runtimeDir)
    if (state === null || !(await still(state))) return
    await Promise.all(state.parts.map(endProcess))
    for (const part of state.parts) {
      delete part.owner
      delete part.process
      if (part.state !== "failed") part.state = "waiting"
    }
    await removeCopies(state.copied)
    delete state.copied
    delete state.starting
    await writeEnvironment(ctx, runtimeDir, state)
  })
}

export const capLogs = async (ctx: Ctx, { parts }: EnvironmentState): Promise<void> => {
  for (const { log } of parts) await capLog(ctx, log)
}
