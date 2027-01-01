// The version of a factory the person last accepted in a repository: the one its newest task started
// with, or a change that took something from them, which they agreed to or saved themselves. A start pins
// its factory's definition, whatever that one task chose to leave out, so only such a change is kept here.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactorySpec } from "../../factory-contracts.ts"
import { assertSafeRuntimeId } from "../factory-runtime/paths.ts"
import { listFactoryRuns } from "../factory-runtime/pin-store.ts"
import { projectRuntimeDir } from "../paths.ts"
import { type Definition, type Facts, factsOf } from "./allowed.ts"

type Factory = { projectId: string; factoryId: string }
type Kept = { at: number; facts: Facts }

const keptPath = (ctx: Ctx, { projectId, factoryId }: Factory): string =>
  join(
    projectRuntimeDir(ctx, projectId),
    "factory-accepted",
    `${assertSafeRuntimeId(factoryId, "factory id")}.json`,
  )

export async function noteAccepted(ctx: Ctx, factory: Factory, spec: FactorySpec): Promise<void> {
  const path = keptPath(ctx, factory)
  const kept: Kept = { at: ctx.clock.now(), facts: factsOf({ spec }) }
  await ctx.fs.mkdir(join(path, ".."))
  await ctx.fs.atomicWrite(path, `${JSON.stringify(kept)}\n`)
}

async function readKept(ctx: Ctx, factory: Factory): Promise<Kept | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(keptPath(ctx, factory))) as Kept
  } catch {
    return null
  }
}

/** Null where no task started with it here and the person agreed to no change of it. */
export async function lastAccepted(ctx: Ctx, factory: Factory): Promise<Definition | Facts | null> {
  const kept = await readKept(ctx, factory)
  const [run] = await listFactoryRuns(ctx, { ...factory, checkoutId: "" })
  if (!run) return kept?.facts ?? null
  return kept && kept.at > run.createdAt ? kept.facts : { spec: run.pinnedSpec }
}
