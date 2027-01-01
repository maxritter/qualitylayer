// What every way through a factory passes: its approvals, reviews, checks and stages, and how strictly.
// Browser-safe.
import type {
  FactoryCheckCommon,
  FactoryReviewDef,
  FactorySpec,
  FactoryStageDef,
  FactorySuiteStep,
  ModeInput,
} from "../../factory-contracts.ts"
import { ownValue } from "../own-value.ts"
import { approvalsAt, pathsWithApprovals, settled } from "./allowed-ways.ts"

export type HeldWhat = "approval" | "review" | "check"
/** One thing a way passes: where it stands, and how losing it and gaining it read. */
export type Held = {
  what: HeldWhat
  where: string
  /** Losing it takes the person's words. */
  theirs: boolean
  lost: string
  gained: string
  /** The plain fact this one only makes stronger: "required" says nothing once the check is gone. */
  of?: string
}
/** Every way through the factory, with what it passes, by the keys of `held`. */
export type Ways = {
  ways: readonly { path: readonly string[]; holds: readonly string[] }[]
  held: Readonly<Record<string, Held>>
}

/** Words for what the same thing does less: each is a fact of its own beside the plain one. */
type Strength = readonly [key: string, lost: string, gained: string, theirs?: boolean]

function heldWith(
  key: string,
  plain: Omit<Held, "of">,
  strengths: readonly (Strength | false)[],
): [string, Held][] {
  const { what, where, theirs } = plain
  return [
    [key, plain],
    ...strengths.flatMap((each): [string, Held][] => {
      if (!each) return []
      const [name, lost, gained, own = theirs] = each
      return [[`${key}!${name}`, { what, where, theirs: own, lost, gained, of: key }]]
    }),
  ]
}

const modeOf = (spec: FactorySpec, mode: ModeInput | undefined) =>
  settled(spec, mode ?? "always") ?? "always"

function reviewHeld(spec: FactorySpec, review: FactoryReviewDef, where: string): [string, Held][] {
  const mode = modeOf(spec, review.mode)
  if (mode === "off") return []
  const name = `the review “${review.label ?? review.id}”`
  const plain: Held = {
    ...{ what: "review", where, theirs: true },
    ...{ lost: `Skip ${name}`, gained: `Run ${name}` },
  }
  return heldWith(`review:${review.id}`, plain, [
    mode === "always" && ["always", `Run ${name} only when it seems needed`, `Always run ${name}`],
    !review.when && ["every", `Skip ${name} for some changes`, `Run ${name} for every change`],
    review.required && ["required", `Go on without ${name}`, `Require ${name}`],
    ...(review.blockingSeverities ?? []).map(
      (severity): Strength => [
        `stops-${severity}`,
        `Go on with ${severity} findings of ${name}`,
        `Stop at ${severity} findings of ${name}`,
        false,
      ],
    ),
  ])
}

const USES: Readonly<Record<string, string>> = {
  "project-checks": "the project's checks",
  qlty: "Qlty",
  betterleaks: "the scan for secrets",
  "osv-scanner": "the scan of dependencies",
  zizmor: "the scan of workflows",
  opengrep: "the scan for risky code",
  sonar: "SonarQube",
  "tla-ts": "TLA checks",
  "regression-test": "the regression test",
}

function checkName(step: FactorySuiteStep): string {
  if (step.label) return `“${step.label}”`
  if (step.kind === "builtin") return USES[step.use] ?? step.use
  return `“${step.kind === "component" ? step.component : step.id}”`
}

const idOfCheck = (step: FactorySuiteStep): string =>
  step.kind === "builtin" ? step.use : step.kind === "component" ? step.component : step.id

const conditional = ({ when, whenChanged }: FactoryCheckCommon): boolean =>
  when !== undefined || (whenChanged?.length ?? 0) > 0

function checkHeld(spec: FactorySpec, step: FactorySuiteStep, where: string): [string, Held][] {
  const mode = step.kind === "builtin" ? modeOf(spec, step.mode) : "always"
  if (mode === "off" || settled(spec, step.enabled) === false) return []
  const name = checkName(step)
  const plain: Held = {
    ...{ what: "check", where, theirs: false },
    ...{ lost: `Skip ${name}`, gained: `Run ${name}` },
  }
  return heldWith(`check:${idOfCheck(step)}`, plain, [
    mode === "always" && ["always", `Run ${name} only when it seems needed`, `Always run ${name}`],
    !conditional(step) && ["every", `Skip ${name} for some changes`, `Run ${name} every time`],
    step.required && ["required", `Go on without ${name}`, `Require ${name}`],
    step.onFail === "loop-to-implement" && [
      "back",
      `Go on when ${name} fails`,
      `Send the change back when ${name} fails`,
    ],
  ])
}

const suiteOf = (spec: FactorySpec, { suite }: FactoryStageDef) => ownValue(spec.suites, suite)

/** What one stage adds to every way that passes it. */
function heldAt(spec: FactorySpec, stage: FactoryStageDef): [string, Held][] {
  const where = stage.displayName || stage.id
  const own: Held = {
    ...{ what: "check", where, theirs: false },
    ...{ lost: `Skip ${where}`, gained: `Add ${where}` },
  }
  return [
    // The stage of a short form is its checks and reviews, which are named themselves.
    ...(stage.partOf === undefined ? [[`stage:${stage.id}`, own] as [string, Held]] : []),
    ...(stage.parallel ?? []).flatMap((id) => {
      const review = ownValue(spec.reviews, id)
      return review ? reviewHeld(spec, review, where) : []
    }),
    ...(suiteOf(spec, stage)?.steps ?? []).flatMap((step) => checkHeld(spec, step, where)),
  ]
}

function approvalHeld(spec: FactorySpec, key: string): Held {
  const [id = ""] = key.split("/")
  const where = ownValue(spec.blueprint.stages, id)?.displayName || id
  return {
    ...{ what: "approval", where, theirs: true },
    ...{ lost: `Skip the approval in ${where}`, gained: `Ask for your approval in ${where}` },
  }
}

export function waysOf(spec: FactorySpec): Ways {
  const { stageOrder, stages } = spec.blueprint
  const order = new Set([...stageOrder, ...Object.keys(stages)])
  const at = new Map(
    [...order].flatMap((id) => {
      const stage = ownValue(stages, id)
      return stage ? [[id, heldAt(spec, stage)] as const] : []
    }),
  )
  const ways = pathsWithApprovals(spec).map(({ path, approvals }) => ({
    path,
    holds: [
      ...approvals.map((key) => `approval:${key}`),
      ...path.flatMap((id) => (at.get(id) ?? []).map(([key]) => key)),
    ],
  }))
  const approvals = Object.values(spec.blueprint.stages).flatMap((stage) =>
    approvalsAt(spec, stage),
  )
  return {
    ways,
    held: Object.fromEntries([
      // One that stands at several stages is named by the first.
      ...[...at.values()].toReversed().flat(),
      ...approvals.map((key) => [`approval:${key}`, approvalHeld(spec, key)] as const),
    ]),
  }
}
