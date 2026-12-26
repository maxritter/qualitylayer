// What a factory task's pinned parameters change in the Verify and Implement readers that still
// read Settings: approvals, build session, reviews, scans and Sonar. A task
// honors every explicit choice (launch, overlay, import) and a custom factory's own defaults;
// Standard's built-in defaults defer to Settings so a task started before any overlay keeps
// today's behaviour.
import type { Ctx } from "../../ctx.ts"
import { type ResolvedFactoryRun, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import type { ScanKind } from "../code-quality/scanners/scan.ts"
import { type Config, readConfig } from "../config.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { REVIEW_MODES, type ReviewMode } from "../review-modes.ts"
import { given, oneOf } from "./document-values.ts"

type Value = string | boolean | number
export type TaskParameters = Readonly<Record<string, Value>>

export function chosenParameters(run: ResolvedFactoryRun | null | undefined): TaskParameters {
  if (!run) return {}
  const standard = run.factoryId === STANDARD_FACTORY_ID
  const chosen: Record<string, Value> = {}
  for (const [id, entry] of Object.entries(run.parameters))
    if (!standard || entry.origin !== "factory") chosen[id] = entry.value
  if (standard) return chosen
  const reviewed = verifyReviewMode(run)
  const session = buildSessionMode(run)
  return {
    ...given({ independentReview: reviewed, sessionMode: session }),
    ...namedScans(run),
    ...chosen,
  }
}

/** The build session a factory writes on its build stage itself (`session: { start: fresh }`). */
function buildSessionMode({ pinnedSpec }: ResolvedFactoryRun): "same" | "fresh" | undefined {
  const start = Object.values(pinnedSpec.blueprint.stages).find(
    (stage) => stage.surface === "build",
  )?.session.start
  if (start === "fresh") return "fresh"
  return start === "same" || start === "continue" ? "same" : undefined
}

/** Verify's own reviewer is the code review a factory's Verify stage names, in the mode it names. */
function verifyReviewMode(run: ResolvedFactoryRun): Value | undefined {
  const { blueprint, reviews } = run.pinnedSpec
  const named = Object.values(blueprint.stages)
    .filter((stage) => stage.surface === "verify")
    .flatMap((stage) => stage.parallel ?? [])
    .map((id) => reviews[id])
    .find((review) => review?.kind === "code" || review?.kind === "independent")
  if (!named) return undefined
  const { mode } = named
  if (typeof mode === "object" && mode !== null) return run.parameters[mode.param]?.value
  return mode ?? "always"
}

export async function taskParameters(
  ctx: Ctx,
  task: { runtimeDir?: string } | null | undefined,
): Promise<TaskParameters> {
  if (!task?.runtimeDir) return {}
  return chosenParameters(await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null))
}

const modeOf = (value: Value | undefined): ReviewMode | undefined =>
  REVIEW_MODES.includes(value as ReviewMode) ? (value as ReviewMode) : undefined

/** Settings › Security scans with the task's pinned mode. */
export function securityScansWith(
  scans: Config["securityScans"],
  p: TaskParameters,
): Config["securityScans"] {
  const mode = modeOf(p.securityScans)
  return mode ? { ...scans, enabled: mode !== "off", mode } : scans
}

/** Settings › Second opinion with the task's pinned mode; "auto" keeps each point that asks for more. */
function secondOpinionWith(
  settings: Config["secondOpinion"],
  mode: ReviewMode,
): Config["secondOpinion"] {
  if (mode === "off") return { ...settings, enabled: false }
  const atLeastRisky = (point: Config["secondOpinion"]["plan"]) => {
    if (mode === "always") return mode
    return point === "off" ? "risky" : point
  }
  return {
    ...settings,
    enabled: true,
    plan: atLeastRisky(settings.plan),
    change: atLeastRisky(settings.change),
  }
}

/** What starts the build: the task's session choice, else the handover an older task pinned. */
function planHandoverOf({
  sessionMode,
  planHandover,
}: TaskParameters): Config["planHandover"] | undefined {
  if (sessionMode === "same") return "continue"
  if (sessionMode === "fresh") return "fresh"
  return oneOf(planHandover, ["continue", "fresh"] as const)
}

function gateModeOf({
  finalApproval,
  planApproval,
}: TaskParameters): Config["gateMode"] | undefined {
  if (finalApproval === "skip") return "autonomous"
  if (planApproval === "ask") return "two-gates"
  return planApproval === "skip" ? "verify-only" : undefined
}

/** Settings with the task's pinned choices laid over them. */
export function applyTaskParameters(config: Config, p: TaskParameters): Config {
  const independent = modeOf(p.independentReview)
  const second = modeOf(p.secondOpinion)
  return {
    ...config,
    securityScans: securityScansWith(config.securityScans, p),
    ...given({
      independentReview: independent && { enabled: independent !== "off", mode: independent },
      designReview: modeOf(p.designReview),
      secondOpinion: second && secondOpinionWith(config.secondOpinion, second),
      planHandover: planHandoverOf(p),
      gateMode: gateModeOf(p),
    }),
  }
}

export async function taskConfig(
  ctx: Ctx,
  task: { runtimeDir?: string } | null | undefined,
): Promise<Config> {
  return applyTaskParameters(await readConfig(ctx), await taskParameters(ctx, task))
}

const SCANS: readonly { kind: ScanKind; toggle: string; use: string }[] = [
  { kind: "secrets", toggle: "scanSecrets", use: "betterleaks" },
  { kind: "dependencies", toggle: "scanDependencies", use: "osv-scanner" },
  { kind: "workflows", toggle: "scanWorkflows", use: "zizmor" },
  { kind: "code", toggle: "scanRiskyCode", use: "opengrep" },
]

/** The scans a factory's own suites name: Verify runs those. One that names none leaves it to Settings. */
function namedScans({ pinnedSpec }: ResolvedFactoryRun): { factoryScans?: string } {
  const uses = new Set<string>(
    Object.values(pinnedSpec.suites ?? {}).flatMap(({ steps }) =>
      steps.map((step) => (step.kind === "builtin" ? step.use : "")),
    ),
  )
  const named = SCANS.filter(({ use }) => uses.has(use)).map(({ kind }) => kind)
  return named.length === 0 || named.length === SCANS.length
    ? {}
    : { factoryScans: named.join(" ") }
}

/** The scans a task runs; undefined runs every scan. Settings' "Always" asks for all of them. */
export function scanKindsOf(p: TaskParameters, settings?: ReviewMode): ScanKind[] | undefined {
  const factory =
    typeof p.factoryScans === "string" && settings !== "always" ? p.factoryScans.split(" ") : null
  const kinds = SCANS.filter(
    ({ kind, toggle }) => p[toggle] !== false && (factory === null || factory.includes(kind)),
  ).map(({ kind }) => kind)
  return kinds.length === SCANS.length ? undefined : kinds
}

/** Sonar's gate is reported unless the task turned it off. */
export const sonarEnabled = (p: TaskParameters): boolean => p.sonar !== false
