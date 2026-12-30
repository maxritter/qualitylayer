// A task keeps the factory it started with. When the files of the repository's or the person's own factory
// change meanwhile, `next` and `done` tell the agent once per change, with what is new by name.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactorySpec, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { computeRecordTreeDigest } from "../factory/components/digest.ts"
import { loadFactoryForCheckout } from "../factory/discovery.ts"
import { findFactoryFolder } from "../factory/personal.ts"
import type { Task } from "../task/store.ts"
import { pinnedRunOf } from "./stage-text.ts"

type Names = Map<string, string>

/** A factory's stages, reviews and checks, each by its place and with its name. */
function namesOf({ blueprint, reviews, suites }: FactorySpec): Names {
  const steps = Object.values(suites).flatMap((suite) =>
    suite.steps.map(
      ({ id, label = id }) => [`check ${suite.id}/${id}`, `check “${label}”`] as const,
    ),
  )
  return new Map([
    ...Object.values(blueprint.stages).map(
      ({ id, displayName }) => [`stage ${id}`, `stage “${displayName}”`] as const,
    ),
    ...Object.values(reviews).map(
      ({ id, label = id }) => [`review ${id}`, `review “${label}”`] as const,
    ),
    ...steps,
  ])
}

const only = (these: Names, others: Names): string[] =>
  [...these].flatMap(([key, name]) => (others.has(key) ? [] : [name]))

function changedWords({ factoryName, pinnedSpec }: ResolvedFactoryRun, now: FactorySpec): string {
  const [before, after] = [namesOf(pinnedSpec), namesOf(now)]
  const [added, removed] = [only(after, before), only(before, after)]
  const what = [
    added.length > 0 ? `new: ${added.join(", ")}` : "",
    removed.length > 0 ? `removed: ${removed.join(", ")}` : "",
  ].filter(Boolean)
  const byHand = added.some((name) => name.startsWith("review "))
    ? "; for the new review, `qualitylayer review ask` has one more reviewer read this change, and a helper of yours can follow the review's own text"
    : ""
  return `The factory ${factoryName} changed since this task started (${what.join("; ") || "its texts changed"}), and this task keeps the one it started with${byHand}.`
}

/** The digest of the factory's files where they are others than the run started with; else null. */
async function otherFiles(ctx: Ctx, task: Task, run: ResolvedFactoryRun): Promise<string | null> {
  const { filesDigest, factoryId, pinnedSpec } = run
  if (filesDigest === undefined || pinnedSpec.builtIn) return null
  const folder = await findFactoryFolder(ctx, task.repoRoot, factoryId).catch(() => null)
  // Another factory that took its name is no change to tell.
  if (folder?.relDir !== pinnedSpec.relDir) return null
  const digest = computeRecordTreeDigest(folder.files)
  return digest === filesDigest ? null : digest
}

/** What the agent hears of a change to the task's factory; null when nothing changed or it was said. */
export async function factoryChanged(ctx: Ctx, task: Task): Promise<string | null> {
  const run = await pinnedRunOf(ctx, task)
  const digest = run && (await otherFiles(ctx, task, run))
  const said = join(task.runtimeDir, "factory-change-said")
  if (!digest || (await ctx.fs.readFile(said).catch(() => "")) === digest) return null
  // A file half written is told once the factory can run again.
  const now = await loadFactoryForCheckout(ctx, task.repoRoot, run).catch(() => null)
  if (!now?.spec.valid) return null
  await ctx.fs.atomicWrite(said, digest)
  return changedWords(run, now.spec)
}
