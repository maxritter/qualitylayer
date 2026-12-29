// Worker role staffing, cross-family model-maker verification, fallback chains,
// permission ceilings and required tools.
import type { Ctx } from "../../ctx.ts"
import {
  FACTORY_ROLES,
  type FactoryGitVisibility,
  type FactoryLaunchSelection,
  type FactoryReviewDef,
  type FactoryRoleId,
  type FactorySpec,
  type FactoryTeammateReadiness,
  type LocalRoleBinding,
} from "../../factory-contracts.ts"
import { installedBinary, runnableFile } from "../agents/binary.ts"
import { NATIVE_AGENTS, type NativeAgent } from "../agents/ids.ts"
import { type Config, readConfig } from "../config.ts"
import { readFactoriesLocalState } from "../factory-runtime/local-state.ts"
import { ownValue } from "../own-value.ts"
import type { RawTreeFile } from "./components/digest.ts"
import { computeGitVisibility } from "./discovery.ts"
import { repositoryPagesOf } from "./page-sources.ts"
import { NOT_IN_GIT } from "./personal.ts"
import { personalDir } from "./personal-dir.ts"
import {
  localComponentFiles,
  requiredToolsOf,
  unsupportedCapabilitiesOf,
} from "./readiness-checks.ts"
import type { Staffing } from "./worker-attempt.ts"
import { resolveWorkerCandidate } from "./worker-binding.ts"

async function detectAvailableAgents(ctx: Ctx, config: Config): Promise<Set<NativeAgent>> {
  const available = new Set<NativeAgent>()
  for (const agent of NATIVE_AGENTS) {
    if (!config.agents[agent].enabled) continue
    const bin = await installedBinary(ctx, agent)
    // Discovery can cache a path after the program was removed.
    if (bin !== null && runnableFile(bin)) available.add(agent)
  }
  return available
}

/** The role a review's `uses` gives its reviewer: named there, or by the parameter it points at. */
function reviewRoleOf(
  { uses }: FactoryReviewDef,
  spec: FactorySpec,
  chosen: FactoryLaunchSelection["parameters"],
): FactoryRoleId | undefined {
  const role =
    typeof uses === "object"
      ? (ownValue(chosen, uses.param) ?? spec.parameters[uses.param]?.default)
      : uses
  return FACTORY_ROLES.find((each) => each === role)
}

/** What the reviews ask of the workers that run them. */
function reviewerNeeds(spec: FactorySpec, chosen: FactoryLaunchSelection["parameters"]) {
  const differentFamily = new Set<string>()
  const roles = new Map<string, FactoryRoleId>()
  for (const review of Object.values(spec.reviews)) {
    if (!review.worker) continue
    if (review.familyConstraint === "different-family") differentFamily.add(review.worker)
    const role = reviewRoleOf(review, spec, chosen)
    if (role) roles.set(review.worker, role)
  }
  return { differentFamily, roles }
}

function staffWorkers(
  staffing: Staffing,
  spec: FactorySpec,
  chosen: FactoryLaunchSelection["parameters"],
): LocalRoleBinding[] {
  // The foreman comes first: its model family is what a different-family review must not share.
  const foreman = spec.workers[spec.blueprint.foreman]
  const builder = foreman
    ? resolveWorkerCandidate(staffing, foreman, {
        builderFamily: null,
        needsDifferentFamily: false,
      })
    : null
  const { differentFamily, roles } = reviewerNeeds(spec, chosen)
  return Object.values(spec.workers).map((declared) => {
    if (builder && declared.id === builder.workerId) return builder
    const uses = roles.get(declared.id)
    return resolveWorkerCandidate(staffing, uses ? { ...declared, uses } : declared, {
      builderFamily: builder?.modelFamily ?? null,
      needsDifferentFamily: differentFamily.has(declared.id),
    })
  })
}

/** Git's view of every file the factory consists of, its repository pages and components included. */
async function gitVisibilityOf(
  ctx: Ctx,
  checkoutRoot: string,
  spec: FactorySpec,
  files: { own: readonly string[]; components: readonly string[] },
): Promise<FactoryGitVisibility> {
  if (spec.builtIn) return { overall: "committed", files: [], runtimeFilesStillIgnored: true }
  if (personalDir(spec.relDir) !== undefined) return NOT_IN_GIT
  const own =
    spec.relDir === null
      ? []
      : [
          ...files.own.map((relPath) => `${spec.relDir}/${relPath}`),
          ...(await repositoryPagesOf(ctx, checkoutRoot, spec)),
        ]
  return computeGitVisibility(ctx, checkoutRoot, [...own, ...files.components])
}

const BLOCKING_STATUSES: readonly LocalRoleBinding["status"][] = [
  "missing-cli",
  "missing-auth",
  "permission-blocked",
  "unsupported-capability",
]

type MachineNeeds = Pick<
  FactoryTeammateReadiness,
  "unsupportedCapabilities" | "bindings" | "requiredTools"
>

const meetsAll = (needs: MachineNeeds): boolean =>
  needs.unsupportedCapabilities.length === 0 &&
  !needs.bindings.some(({ status }) => BLOCKING_STATUSES.includes(status)) &&
  !needs.requiredTools.some((tool) => tool.required && !tool.available)

/**
 * Evaluates full teammate readiness on this machine for a factory selection:
 * unsupported OFS capabilities, worker/role bindings, required tools, and Git visibility.
 */
export async function resolveTeammateReadiness(
  ctx: Ctx,
  checkoutRoot: string,
  spec: FactorySpec,
  rawFiles: Record<string, RawTreeFile>,
  selection: FactoryLaunchSelection,
): Promise<FactoryTeammateReadiness> {
  const scope = { projectId: selection.ref.projectId, checkoutId: selection.ref.checkoutId }
  const config = await readConfig(ctx)
  const available = await detectAvailableAgents(ctx, config)
  // Built-ins listed without a repository have no checkout, so nothing is chosen for them here.
  const local = scope.projectId
    ? (await readFactoriesLocalState(ctx, scope.projectId)).checkouts[scope.checkoutId]
    : undefined
  const staffing: Staffing = {
    config,
    available,
    localRoleMaps: local?.roleMaps ?? {},
    factoryId: spec.id,
    factoryPermissionMax: spec.permissions?.max,
  }

  const needs: MachineNeeds = {
    unsupportedCapabilities: unsupportedCapabilitiesOf(rawFiles),
    bindings: staffWorkers(staffing, spec, selection.parameters),
    requiredTools: await requiredToolsOf(ctx, spec, local?.localTools ?? {}),
  }
  return {
    ref: selection.ref,
    validDefinition: spec.valid,
    readyOnThisMachine: spec.valid && meetsAll(needs),
    ...needs,
    gitVisibility: await gitVisibilityOf(ctx, checkoutRoot, spec, {
      own: Object.keys(rawFiles),
      components: await localComponentFiles(ctx, checkoutRoot, spec, scope),
    }),
  }
}
