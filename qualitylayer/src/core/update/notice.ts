// A newer QualityLayer, told to the build once per version: read from the update file the App's
// shell keeps in the home folder (`update.json`), never from the network. Upgrading replaces the
// binary every helper calls, so it is safe only at a step boundary: with no helper running, and in
// Implement after the current slice's commit.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { activity } from "../helpers.ts"
import type { Task } from "../task/store.ts"
import { readUpdate } from "./state.ts"

export type UpdateNotice = { version: string; safe_now: boolean }

/** The notice for `task`, once per version; null when nothing newer is known or it was told. */
export async function updateNotice(
  ctx: Ctx,
  task: Task,
): Promise<{ notice: UpdateNotice; text: string } | null> {
  const update = await readUpdate(ctx)
  if (update.available === null || update.available === update.current) return null
  const marker = join(task.runtimeDir, `update-told-${update.available}`)
  if (await ctx.fs.exists(marker)) return null
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.writeFile(marker, `${ctx.clock.now()}\n`)
  const running = (await activity(ctx, task)).some((row) => row.state === "running")
  const safe = !running
  const when = safe
    ? "Upgrading is safe now: no helper is running."
    : task.stage === "implement"
      ? "Wait for a step boundary before upgrading, with no helper running, since every helper calls the binary an upgrade replaces."
      : "Wait for a step boundary before upgrading: once the running helpers have reported, since every helper calls the binary an upgrade replaces."
  return {
    notice: { version: update.available, safe_now: safe },
    text: `**QualityLayer ${update.available} is out** (this is ${update.current}). ${when} Tell the person: the App installs it.`,
  }
}
