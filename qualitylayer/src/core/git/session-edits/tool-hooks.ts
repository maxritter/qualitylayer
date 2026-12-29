// Whether QualityLayer's hooks see what a session of the task does, before and after each tool call.

import { join } from "node:path"
import type { Ctx } from "../../../ctx.ts"
import { asObject } from "./records.ts"

const toolHooksFile = (runtimeDir: string) => join(runtimeDir, "tool-hooks.json")

/**
 * Notes, with the task, that the session `key` ran QualityLayer's hook before (`pre`) or after
 * (`post`) a tool call for it. Written once per session and hook; no expiry.
 */
export async function noteToolHook(
  ctx: Ctx,
  runtimeDir: string,
  key: string,
  which: "pre" | "post",
): Promise<void> {
  let seen: Record<string, unknown> = {}
  try {
    seen = asObject(JSON.parse(await ctx.fs.readFile(toolHooksFile(runtimeDir)))) ?? {}
  } catch {
    // None noted yet.
  }
  const session = asObject(seen[key]) ?? {}
  if (session[which] === true) return
  await ctx.fs.mkdir(runtimeDir)
  await ctx.fs.atomicWrite(
    toolHooksFile(runtimeDir),
    `${JSON.stringify({ ...seen, [key]: { ...session, [which]: true } })}\n`,
  )
}

/**
 * Whether a session of the task ran both tool hooks for it: its edits and commits are seen as
 * they happen. This is hook presence, not a surviving edit record.
 */
export async function toolHooksSeen(ctx: Ctx, runtimeDir: string): Promise<boolean> {
  try {
    const seen = asObject(JSON.parse(await ctx.fs.readFile(toolHooksFile(runtimeDir)))) ?? {}
    return Object.values(seen).some((session) => {
      const hooks = asObject(session)
      return hooks?.pre === true && hooks.post === true
    })
  } catch {
    return false
  }
}
