// Immutable content-addressed run closure pinning (`pinFormat: 2`).
// Captures factory files, resolved component digests, personal standard overlay,
// parameter origins, worker bindings, git HEAD, and dirty factory files at launch.
import { randomUUID } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import {
  type FactoryLaunchSelection,
  type FactoryParameterDef,
  type FactorySpec,
  type ResolvedFactoryRun,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { CONSENT_CHANGED, consentDigest } from "../factory-runtime/round-consent.ts"
import { ownValue } from "../own-value.ts"
import { sha256Text } from "./components/digest.ts"
import { loadFactoryForCheckout } from "./discovery.ts"
import { effectiveStandard, harmonize } from "./overlay-defaults.ts"
import { pageSourcesOf, withSharedPages } from "./page-sources.ts"
import { pinnedTextsOf } from "./pinned-texts.ts"
import { resolveTeammateReadiness } from "./roles.ts"

type PinnedParameters = ResolvedFactoryRun["parameters"]
type PinnedParameter = PinnedParameters[string]
type ParameterValues = Readonly<Record<string, PinnedParameter["value"] | undefined>>

function refuseInvalid(spec: FactorySpec): void {
  if (spec.valid) return
  const first = spec.diagnostics.find((each) => each.severity === "error")
  // An outline's error says how to fix its line, so the line is named.
  const at = first?.code === "ql.page" ? `${first.file}:${first.line ?? 1}: ` : ""
  throw new Error(
    `Cannot pin invalid factory "${spec.id}": ${at}${first?.message ?? "validation failed"}`,
  )
}

type Loaded = Awaited<ReturnType<typeof loadFactoryForCheckout>>

/** What is pinned is what was chosen: by the person now, or by their yes to a trigger. */
async function refuseChangedDefinition(
  ctx: Ctx,
  checkoutRoot: string,
  { spec, treeDigest }: Loaded,
  { definitionDigest }: FactoryLaunchSelection,
  trigger: ResolvedFactoryRun["trigger"],
): Promise<void> {
  if (trigger.kind === "manual") {
    if (definitionDigest && definitionDigest !== treeDigest)
      throw new Error("The selected factory changed. Reload its definition before starting.")
    return
  }
  const automation = ownValue(spec.automations, trigger.automationId)
  const now =
    automation && (await consentDigest(ctx, checkoutRoot, { spec, automation, treeDigest }))
  if (now !== definitionDigest) throw new Error(CONSENT_CHANGED)
}

function refuseChangedDefaults(
  { overlayRevision, definitionDigest }: FactoryLaunchSelection,
  revision: string,
): void {
  // Older launch forms echoed the definition hash here.
  const isCurrent = overlayRevision === definitionDigest || overlayRevision === revision
  if (overlayRevision && !isCurrent)
    throw new Error("Standard defaults changed. Reload them before starting.")
}

/** A card started from the Board always stops at both approvals. */
const BOARD_APPROVALS: ReadonlyMap<string, string> = new Map([
  ["approvalCadence", "two-gates"],
  ["planApproval", "ask"],
  ["finalApproval", "ask"],
])

/** Resolves parameters by precedence: launch > personal standard overlay > factory default. */
function resolveParameters(
  spec: FactorySpec,
  chosen: { launch: ParameterValues; overlay: ParameterValues; fromBoard: boolean },
): PinnedParameters {
  const resolve = ([id, def]: [string, FactoryParameterDef]): [string, PinnedParameter] => {
    const approval = chosen.fromBoard ? BOARD_APPROVALS.get(id) : undefined
    const launch = def.scope === "task" && !def.locked ? ownValue(chosen.launch, id) : undefined
    const overlay = def.locked ? undefined : ownValue(chosen.overlay, id)
    const value = approval ?? launch
    if (value !== undefined) return [id, { value, origin: "launch" }]
    if (overlay !== undefined) return [id, { value: overlay, origin: "overlay" }]
    return [id, { value: def.default, origin: "factory" }]
  }
  return Object.fromEntries(Object.entries(spec.parameters).map(resolve))
}

const DIRTY_STATES: readonly string[] = ["tracked-dirty", "staged", "untracked"]

/** The factory as pinned: a pull request opens as the task's own parameter says. */
const withPullRequestMode = (spec: FactorySpec, { pullRequest }: PinnedParameters): FactorySpec =>
  spec.pr && pullRequest
    ? { ...spec, pr: { ...spec.pr, draft: pullRequest.value === "draft" } }
    : spec

export async function pinFactoryClosureForCheckout(
  ctx: Ctx,
  checkoutRoot: string,
  selection: FactoryLaunchSelection,
  trigger: ResolvedFactoryRun["trigger"],
): Promise<ResolvedFactoryRun> {
  const loaded = await loadFactoryForCheckout(ctx, checkoutRoot, selection.ref)
  refuseInvalid(loaded.spec)

  const standard = loaded.spec.id === STANDARD_FACTORY_ID
  const overlayState = standard
    ? await effectiveStandard(ctx, loaded.spec, selection.ref.projectId, checkoutRoot)
    : null
  const scope = { projectId: selection.ref.projectId, checkoutId: selection.ref.checkoutId }
  const own = overlayState?.spec ?? loaded.spec
  const { spec, skipped } = await withSharedPages(ctx, checkoutRoot, scope, own)
  const overrides = standard ? harmonize({ ...selection.parameters }) : selection.parameters
  await refuseChangedDefinition(ctx, checkoutRoot, loaded, selection, trigger)
  if (overlayState) refuseChangedDefaults(selection, overlayState.revision)
  const parameters = resolveParameters(spec, {
    launch: overrides,
    overlay: overlayState?.overrides ?? {},
    fromBoard: trigger.kind === "manual" && trigger.by === "board",
  })

  const readiness = await resolveTeammateReadiness(
    ctx,
    checkoutRoot,
    loaded.spec,
    loaded.rawFiles,
    selection,
  )

  const headRes = await ctx.git.run(checkoutRoot, ["rev-parse", "HEAD"])
  const gitHeadAtStart = headRes.code === 0 ? headRes.stdout.trim() || null : null
  const dirtyFactoryFiles = readiness.gitVisibility.files
    .filter((f) => DIRTY_STATES.includes(f.state))
    .map((f) => f.relPath)

  const definitionDigest = sha256Text(
    JSON.stringify({
      treeDigest: loaded.treeDigest,
      components: loaded.spec.components,
      overlayRevision: overlayState?.revision ?? "",
      parameters,
      // Only pages from outside the factory's folder: its own are part of the tree.
      ...(spec === own ? {} : { pages: pageSourcesOf(spec) }),
    }),
  )

  const bindings = Object.fromEntries(
    readiness.bindings.map((binding) => [binding.workerId, binding]),
  )

  const pinnedTexts = await pinnedTextsOf(ctx, checkoutRoot, scope, spec, loaded.rawFiles)
  const now = ctx.clock.now()
  return {
    reducerVersion: 1,
    pinFormat: 2,
    runId: `run-${randomUUID()}`,
    projectId: selection.ref.projectId,
    checkoutId: selection.ref.checkoutId,
    taskSlug: null,
    factoryId: loaded.spec.id,
    factoryName: loaded.spec.name,
    definitionDigest,
    gitHeadAtStart,
    dirtyFactoryFiles,
    trigger,
    parameters,
    bindings,
    pinnedSpec: withPullRequestMode(spec, parameters),
    pinnedTexts,
    ...(skipped.length > 0 ? { skippedPages: skipped } : {}),
    scopeStack: [
      {
        frameId: "root",
        scopeStageId: null,
        workerId: loaded.spec.blueprint.foreman,
      },
    ],
    revision: 0,
    executingStageId: null,
    executingAttemptId: null,
    returnBudgetsUsed: {},
    budgetEpoch: 0,
    status: "starting",
    attempts: [],
    createdAt: now,
    updatedAt: now,
  }
}
