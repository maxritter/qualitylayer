// What a factory's definition promises and permits, as plain facts that two versions can be compared by:
// what every way through it passes, what runs on this computer, what starts it and what leaves it.
// Browser-safe: the App compares a draft with the same words as the command line.
import type {
  AutomationPolicy,
  FactoryCheckCommon,
  FactoryGateDef,
  FactoryReviewDef,
  FactorySpec,
  FactoryStageDef,
  FactorySuiteStep,
  ModeInput,
  OutwardAction,
  ParamRef,
} from "../../factory-contracts.ts"
import { ownValue } from "../own-value.ts"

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
type Listed = Readonly<Record<string, { where: string; words: string }>>
export type Facts = {
  /** Every way through the factory, with what it passes, by the keys of `held`. */
  ways: readonly { path: readonly string[]; holds: readonly string[] }[]
  held: Readonly<Record<string, Held>>
  commands: Listed
  /** Files and components that bring a program of their own, with their digest in the key. */
  scripts: Listed
  events: Listed
  outward: Readonly<Record<string, { where: string; words: string; unasked: boolean }>>
  repositories: Listed
  /** How many rounds of fixing a stage goes before it stops; absent without a limit. */
  rounds: Readonly<Record<string, { where: string; kind: string; max: number }>>
}

/** A definition as it is compared: what was read, and the digests of its files where they are known. */
export type Definition = { spec: FactorySpec; files?: Readonly<Record<string, string>> }

const defaultOf = (spec: FactorySpec, param: string) => ownValue(spec.parameters, param)?.default
const settled = <T>(spec: FactorySpec, value: T | ParamRef | undefined): unknown =>
  typeof value === "object" && value !== null && "param" in value
    ? defaultOf(spec, value.param)
    : value

/** Whether the factory's own defaults leave this approval out. */
function skippedByDefault(spec: FactorySpec, { skipWhen }: FactoryGateDef): boolean {
  if (!skipWhen) return false
  const value = defaultOf(spec, skipWhen.param)
  return "is" in skipWhen ? value === skipWhen.is : skipWhen.in.some((each) => each === value)
}

const BACK = new Set<string | undefined>([
  "gate.changes-requested",
  "suite.failed",
  "reviews.blocking",
])
const MOST_WAYS = 2000

const approvalsAt = (spec: FactorySpec, stage: FactoryStageDef): string[] =>
  spec.background || spec.kind === "automation"
    ? []
    : Object.values(stage.gates)
        .filter((gate) => gate.kind === "approve" && !skippedByDefault(spec, gate))
        .map((gate) => `${stage.id}/${gate.id}`)

/** The stages a run can go on to from here, without the ways that send the change back. */
function onwardFrom(spec: FactorySpec, stage: FactoryStageDef): string[] {
  const skipped = (gate: string | undefined) => {
    const named = gate === undefined ? undefined : ownValue(stage.gates, gate)
    return named !== undefined && skippedByDefault(spec, named)
  }
  const open = stage.to.filter(({ fact, gate }) => {
    if (BACK.has(fact)) return false
    if (fact === "gate.skipped") return skipped(gate)
    return fact !== "gate.approved" || !skipped(gate)
  })
  return [...new Set(open.map((edge) => edge.stage))].filter((id) => id !== stage.id)
}

/** Every way from the start to an end, each with the approvals that stop it. */
export function pathsWithApprovals(spec: FactorySpec): { path: string[]; approvals: string[] }[] {
  const { start, stages, stageOrder } = spec.blueprint
  const ways: { path: string[]; approvals: string[] }[] = []
  const go = (id: string, path: string[], approvals: string[]): void => {
    const stage = ownValue(stages, id)
    if (ways.length >= MOST_WAYS || path.includes(id)) return
    if (!stage) {
      ways.push({ path, approvals })
      return
    }
    const onward = onwardFrom(spec, stage)
    const takes = (through: string[], passed: string[]) => {
      if (onward.length === 0) ways.push({ path: through, approvals: passed })
      for (const next of onward) go(next, through, passed)
    }
    takes([...path, id], [...approvals, ...approvalsAt(spec, stage)])
    // A stage with a condition is left out of some runs, and what it holds with it.
    if (stage.when) takes(path, approvals)
  }
  const starts = start.length > 0 ? start.map((edge) => edge.stage) : stageOrder.slice(0, 1)
  for (const id of new Set(starts)) go(id, [], [])
  return ways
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

function waysOf(spec: FactorySpec): Pick<Facts, "ways" | "held"> {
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

/** Every command the definition runs here, with the place it stands at. */
function commandsOf(spec: FactorySpec): (readonly [string | undefined, string])[] {
  const { environment: product, pr } = spec
  const steps = Object.values(spec.suites).flatMap((suite) =>
    suite.steps.map((step) => {
      const run = step.kind === "custom" ? step.run : undefined
      const given = step.kind === "builtin" ? step.with?.command : undefined
      return [run ?? given, suite.label ?? suite.id] as const
    }),
  )
  return [
    ...steps,
    ...Object.values(spec.blueprint.stages).map(
      (stage) => [stage.work, stage.displayName] as const,
    ),
    ...Object.values(spec.commands ?? {}).map((run) => [run, "commands"] as const),
    [spec.setup, "setup"],
    ...(product?.parts ?? []).map((part) => [part.run, `environment ${part.id}`] as const),
    [product?.signIn?.run, "environment"],
    ...Object.values(pr?.watch?.gates ?? {}).map((gate) => [gate.run, "pull request"] as const),
    ...Object.values(spec.automations).flatMap((each) =>
      Object.values(each.commands ?? {}).map((run) => [run, each.id] as const),
    ),
  ]
}

const SCRIPTS = /^scripts\//

function scriptsOf({ spec, files = {} }: Definition): [string, { where: string; words: string }][] {
  const own = Object.entries(files)
    .filter(([path]) => SCRIPTS.test(path))
    .map(([path, digest]) => [path, digest, "the script"] as const)
  const parts = Object.entries(spec.components)
    .filter(
      ([, { origin, kind }]) => origin !== "builtin" && (kind === "check" || kind === "stage"),
    )
    .map(([ref, { digest }]) => [ref, digest, "the component"] as const)
  return [...own, ...parts].map(([path, digest, kind]) => [
    `${path} ${digest}`,
    { where: path, words: `Run ${kind} \`${path}\` as it is now` },
  ])
}

function eventsOf(spec: FactorySpec): [string, { where: string; words: string }][] {
  return Object.values(spec.automations)
    .filter((each) => each.enabledInDefinition)
    .flatMap((each) =>
      each.triggers.map((trigger): [string, { where: string; words: string }] => {
        const cron = trigger.schedule?.cronUtc
        const when = cron
          ? `on the schedule \`${cron}\``
          : `at ${trigger.provider} ${trigger.event.replaceAll("_", " ")}`
        const { provider, event, filter = {} } = trigger
        return [
          JSON.stringify([each.id, provider, event, filter, cron, cron && spec.timezone]),
          { where: each.id, words: `Start by itself ${when}` },
        ]
      }),
    )
}

type Outward = [key: string, words: string, unasked: boolean]

function outwardBy({ prPolicy }: AutomationPolicy): (Outward | false)[] {
  const { ownPrs: own, teammatePrs: theirs } = prPolicy ?? {}
  return [
    own?.push === "auto" && ["push", "Push to your pull requests without asking", true],
    own?.reply === "auto" && ["reply", "Reply on your pull requests without asking", true],
    own?.merge === "confirm" && ["merge", "Merge your pull requests after asking you", false],
    own?.merge === "when-approved" && [
      "merge-alone",
      "Merge your pull requests once they are approved",
      true,
    ],
    theirs?.review === "auto" && ["review", "Post reviews for others without asking", true],
    theirs?.approve === "auto" && ["approve", "Approve others' pull requests without asking", true],
  ]
}

const ACTIONS: Readonly<Partial<Record<OutwardAction, string>>> = {
  "pr.create": "a pull request",
  "pr.update": "a change to the pull request",
  "pr.reply": "a reply on the pull request",
  "pr.review": "a review on the pull request",
  "pr.merge-own": "the merge of the pull request",
}

function outwardOf(spec: FactorySpec): Facts["outward"] {
  const own: (Outward | false)[] = [
    ...outwardBy(spec),
    spec.pr?.merge === "own-on-request" && [
      "merge",
      "Merge your pull requests when you ask",
      false,
    ],
  ]
  const placed = [
    ...own.map((each) => [each, "the factory"] as const),
    ...Object.values(spec.automations).flatMap((each) =>
      outwardBy(each).map((action) => [action, each.id] as const),
    ),
  ]
  const offered = Object.values(spec.blueprint.stages).flatMap(({ displayName, gates }) =>
    Object.values(gates).flatMap(({ kind, action }) => {
      if (kind !== "publish" || !action) return []
      const words = `Offer you ${ACTIONS[action] ?? action}`
      return [[`offer:${action}`, { where: displayName, words, unasked: false }] as const]
    }),
  )
  return Object.fromEntries([
    ...placed.flatMap(([each, where]) =>
      each ? [[each[0], { where, words: each[1], unasked: each[2] }] as const] : [],
    ),
    ...offered,
  ])
}

function repositoriesOf(spec: FactorySpec): Listed {
  const named = [
    ...spec.repositories.map(({ owner, name }) => `${owner}/${name}`),
    ...Object.values(spec.automations).flatMap((each) => each.repositories ?? []),
  ]
  return Object.fromEntries(
    named.map((name) => [name, { where: name, words: `Work in \`${name}\`` }]),
  )
}

const KINDS: Readonly<Partial<Record<FactoryStageDef["surface"], string>>> = {
  reviews: "review rounds",
  checks: "check rounds",
}

function roundsOf(spec: FactorySpec): Facts["rounds"] {
  return Object.fromEntries(
    Object.values(spec.blueprint.stages).flatMap(({ id, displayName, surface, loop }) =>
      loop.maxRounds === null
        ? []
        : [[id, { where: displayName, kind: KINDS[surface] ?? "rounds", max: loop.maxRounds }]],
    ),
  )
}

export function factsOf(definition: Definition): Facts {
  const { spec } = definition
  return {
    ...waysOf(spec),
    commands: Object.fromEntries(
      commandsOf(spec).flatMap(([run, where]) =>
        run ? [[run, { where, words: `Run \`${run}\` on this computer` }]] : [],
      ),
    ),
    scripts: Object.fromEntries(scriptsOf(definition)),
    events: Object.fromEntries(eventsOf(spec)),
    outward: outwardOf(spec),
    repositories: repositoriesOf(spec),
    rounds: roundsOf(spec),
  }
}
