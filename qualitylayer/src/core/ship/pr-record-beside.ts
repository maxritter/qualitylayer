// The small files beside `pull-request.json`: what was handed over (`pr-hand.ts`), the hold (`pr-hold.ts`)
// and what the gates last answered (`pr-gates.ts`). A read of the pull request never loses them.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import type { PrGate, PrHanded, PrHold } from "./pr-record.ts"
import { isRecord } from "./pr-record-rows.ts"

export const handedPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "pull-request-handed.json")

/**
 * The held threads and remarks the person handed to the agent, by GitHub's id, with when and the marks of the
 * comments the hand-over covers: only the person writes this file (`pr-hand.ts`), so a read of the pull request
 * never loses a hand-over it did not see.
 */
export async function readHanded(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  url: string,
): Promise<Map<string, PrHanded>> {
  const handed = new Map<string, PrHanded>()
  try {
    const kept = JSON.parse(await ctx.fs.readFile(handedPath(task))) as unknown
    if (!isRecord(kept) || kept.url !== url || !isRecord(kept.threads)) return handed
    for (const [id, over] of Object.entries(kept.threads)) {
      if (!isRecord(over) || typeof over.at !== "number" || !Array.isArray(over.comments)) continue
      const comments = over.comments.filter((c): c is string => typeof c === "string")
      handed.set(id, { at: over.at, comments })
    }
  } catch {
    // no hand-over yet
  }
  return handed
}

/** A file only QualityLayer writes, where it is about the request at this address. */
async function readAbout<T>(ctx: Ctx, path: string, url: string): Promise<T | null> {
  try {
    const { url: about, ...kept } = JSON.parse(await ctx.fs.readFile(path)) as { url: string }
    return about === url ? (kept as T) : null
  } catch {
    return null
  }
}

export const holdPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "pull-request-hold.json")

/** The hold on the request at this address, which only `pr-hold.ts` writes. */
export const readHold = (
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  url: string,
): Promise<PrHold | null> => readAbout(ctx, holdPath(task), url)

export const gatesPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "pull-request-gates.json")

/** What the factory's gates last answered for the request at this address; only `pr-gates.ts` writes it. */
export const readGates = async (
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  url: string,
): Promise<PrGate[]> =>
  (await readAbout<{ gates: PrGate[] }>(ctx, gatesPath(task), url))?.gates ?? []
