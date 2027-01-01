// What a factory's definition promises and permits, as plain facts that two versions can be compared by:
// what every way through it passes, what runs on this computer, what starts it and what leaves it.
// Browser-safe: the App compares a draft with the same words as the command line.
import type {
  AutomationPolicy,
  FactorySpec,
  FactoryStageDef,
  OutwardAction,
} from "../../factory-contracts.ts"
import { type Ways, waysOf } from "./allowed-held.ts"

type Listed = Readonly<Record<string, { where: string; words: string }>>
export type Facts = Ways & {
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
