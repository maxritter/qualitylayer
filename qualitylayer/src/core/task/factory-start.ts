import { engineMissing } from "#engine"
import type { Ctx } from "../../ctx.ts"
import {
  type FactoryLaunchSelection,
  type ResolvedFactoryRun,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { readConfig } from "../config.ts"
import { canonicalFactoryId } from "../factory/discovery.ts"
import { pinFactoryClosureForCheckout } from "../factory/pin.ts"
import { onlyByName } from "../factory-runtime/background.ts"
import { checkoutIdOf } from "../factory-runtime/paths.ts"
import { assertCompletableGraph } from "../factory-runtime/reducer.ts"
import type { GateMode } from "../flow.ts"
import type { RepoRef } from "../paths.ts"

type Launch = { factory: FactoryLaunchSelection; factoryRun: ResolvedFactoryRun }
// Preserve explicit intake across the shared next and existing-plan adapters without process globals.
const launch = Symbol("task factory")
type LaunchContext = Ctx & { [launch]?: Launch }

/** The kind of task a factory starts: its only one when it allows one, else the one asked for. */
export function factoryTaskType<T extends string>(
  run: ResolvedFactoryRun | undefined,
  asked: T,
): T | "feature" | "bugfix" {
  const [only, ...others] = run?.pinnedSpec.taskTypes ?? []
  return only !== undefined && others.length === 0 ? only : asked
}

export async function resolveTaskLaunch(
  ctx: LaunchContext,
  repo: Pick<RepoRef, "id" | "root">,
  options: {
    factory?: FactoryLaunchSelection
    factoryRun?: ResolvedFactoryRun
    factoryId?: string
    /** This task's own parameters (`task start --param`), already validated. */
    parameters?: Readonly<Record<string, string | boolean | number>>
    gateMode?: GateMode
    board?: { id: string }
    type?: string
  },
): Promise<Launch> {
  const missing = engineMissing()
  if (missing !== null) throw new Error(missing)
  const scoped = ctx[launch]
  if (
    scoped &&
    scoped.factoryRun.projectId === repo.id &&
    scoped.factoryRun.checkoutId === checkoutIdOf(repo.root)
  )
    return scoped
  const defaults =
    options.factoryRun || options.factory || options.factoryId
      ? undefined
      : (await readConfig(ctx)).defaultFactory
  const factoryId = canonicalFactoryId(
    options.factoryId ??
      options.factory?.ref.factoryId ??
      options.factoryRun?.factoryId ??
      defaults?.projects[repo.id] ??
      defaults?.default ??
      STANDARD_FACTORY_ID,
  )
  const ref = { projectId: repo.id, checkoutId: checkoutIdOf(repo.root), factoryId }
  const factory: FactoryLaunchSelection = {
    definitionDigest: "",
    overlayRevision: "",
    ...options.factory,
    ref,
    parameters: {
      ...options.factory?.parameters,
      ...options.parameters,
      ...(options.gateMode
        ? {
            approvalCadence: options.gateMode,
            planApproval: options.gateMode === "two-gates" ? "ask" : "skip",
          }
        : {}),
    },
  }
  const run =
    options.factoryRun ??
    (await pinFactoryClosureForCheckout(
      ctx,
      repo.root,
      factory,
      options.board
        ? { kind: "manual", by: "board", boardCardId: options.board.id }
        : {
            kind: "manual",
            by: ctx.env.get("QUALITYLAYER_SESSION")?.startsWith("app-run:") ? "app" : "cli",
          },
    ))
  if (run.projectId !== repo.id || canonicalFactoryId(run.factoryId) !== factoryId)
    throw new Error("Factory selection does not match this project.")
  // A review factory reads a pull request someone names, and a background one asks nobody, so each
  // starts only when it is chosen itself.
  if (
    run.trigger.kind === "manual" &&
    (run.pinnedSpec.kind === "automation" || (defaults && onlyByName(run.pinnedSpec)))
  )
    throw new Error(`Factory "${factoryId}" cannot start a task. Choose a task factory.`)
  const graph = assertCompletableGraph(run.pinnedSpec)
  if (!graph.ok) throw new Error(graph.message)
  return { factory, factoryRun: run }
}

export async function withTaskLaunch(
  ctx: Ctx,
  repo: RepoRef,
  options: Parameters<typeof resolveTaskLaunch>[2],
): Promise<LaunchContext> {
  return { ...ctx, [launch]: await resolveTaskLaunch(ctx, repo, options) }
}
