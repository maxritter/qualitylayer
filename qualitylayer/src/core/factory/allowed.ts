// What a changed factory newly allows: the one comparison for `factory plan`, the App's bar over a draft,
// `draft save` and the start of a task. It compares what every way passes, never how many approvals there
// are, so a new way that leads past one shows. Browser-safe.
import type { FactorySpec } from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { ownValue } from "../own-value.ts"
import { type Definition, type Facts, factsOf } from "./allowed-facts.ts"
import type { Held } from "./allowed-held.ts"

export type { Definition, Facts } from "./allowed-facts.ts"
export { factsOf } from "./allowed-facts.ts"

export type Loosening = {
  what:
    | "approval"
    | "review"
    | "check"
    | "command"
    | "script"
    | "event"
    | "outward"
    | "repositories"
  /** The stage, file or part of the definition it stands in. */
  where: string
  needs_words: boolean
  /** What the factory may do from now on, as one short sentence without an end. */
  because: string
}
export type Tightening = Omit<Loosening, "needs_words">

type Ways = Facts["ways"]
/** What every way passes, or every way through one stage; null where no way goes there. */
function always(ways: Ways, stage: string | null): Set<string> | null {
  const through = ways.filter(({ path }) => stage === null || path.includes(stage))
  const [first, ...rest] = through.map(({ holds }) => new Set(holds))
  return first ? new Set([...first].filter((key) => rest.every((holds) => holds.has(key)))) : null
}

/** What a run was sure to pass before and is not any more, on the whole or from one of its stages on. */
function lost(before: Facts, after: Facts): string[] {
  const stages = new Set(before.ways.flatMap(({ path }) => path))
  const gone = [null, ...stages].flatMap((stage) => {
    const now = always(after.ways, stage)
    return now ? [...(always(before.ways, stage) ?? [])].filter((key) => !now.has(key)) : []
  })
  return [...new Set(gone)]
}

const ORDER: readonly Loosening["what"][] = [
  ...(["approval", "review", "outward", "check", "command", "script", "event"] as const),
  "repositories",
]
const inOrder = <T extends Pick<Loosening, "what" | "because">>(entries: T[]): T[] =>
  entries.toSorted(
    (a, b) => ORDER.indexOf(a.what) - ORDER.indexOf(b.what) || byCode(a.because, b.because),
  )

/** The lost facts worth a line: "no longer required" says nothing beside "skipped". */
function told(keys: readonly string[], held: Facts["held"]): { key: string; fact: Held }[] {
  const facts = keys.flatMap((key) => {
    const fact = ownValue(held, key)
    return fact ? [{ key, fact }] : []
  })
  const places = new Set(
    facts.filter(({ key }) => !key.startsWith("stage:")).map(({ fact }) => fact.where),
  )
  return facts.filter(({ key, fact }) => {
    if (fact.of !== undefined) return !keys.includes(fact.of)
    // A stage that only held what is named already needs no line of its own.
    return !key.startsWith("stage:") || !places.has(fact.where)
  })
}

const PASSED_BY = /^Skip the approval in /

function lessHeld(before: Facts, after: Facts): Loosening[] {
  const still = new Set(after.ways.flatMap(({ holds }) => holds))
  return told(lost(before, after), before.held).map(({ key, fact }) => ({
    what: fact.what,
    where: fact.where,
    needs_words: fact.theirs,
    because: still.has(key)
      ? fact.lost.replace(PASSED_BY, "Lead past the approval in ")
      : fact.lost,
  }))
}

const LISTS = [
  ["commands", "command"],
  ["scripts", "script"],
  ["events", "event"],
  ["repositories", "repositories"],
] as const

/** What stands in `after` and did not before. */
function newlyListed(before: Facts | null, after: Facts): Loosening[] {
  const fresh = LISTS.flatMap(([list, what]) =>
    Object.entries(after[list])
      .filter(([key]) => !before || !Object.hasOwn(before[list], key))
      .map(([, { where, words }]) => ({ what, where, needs_words: false, because: words })),
  )
  const outward = Object.entries(after.outward)
    .filter(([key]) => !before || !Object.hasOwn(before.outward, key))
    .map(([, { where, words, unasked }]): Loosening => {
      // A new factory takes nothing away: what it may do alone is for whoever switches it on.
      return { what: "outward", where, needs_words: before !== null && unasked, because: words }
    })
  return [...fresh, ...outward]
}

/** Stages that stop fixing earlier than before. */
function fewerRounds(before: Facts, after: Facts): Loosening[] {
  const passed = new Set(before.ways.flatMap(({ path }) => path))
  return Object.entries(after.rounds).flatMap(([stage, { where, kind, max }]): Loosening[] => {
    const was = ownValue(before.rounds, stage)?.max ?? Number.POSITIVE_INFINITY
    if (!passed.has(stage) || max >= was) return []
    const because = `Stop fixing after ${max} ${max === 1 ? kind.replace(/s$/, "") : kind}`
    return [{ what: "review", where, needs_words: false, because }]
  })
}

/** What `after` may do that `before` may not; without one before, all that reaches outside its stages. */
const looserThan = (before: Facts | null, after: Facts): Loosening[] =>
  inOrder([
    ...(before ? [...lessHeld(before, after), ...fewerRounds(before, after)] : []),
    ...newlyListed(before, after),
  ])

/** What `after` asks or checks that `before` does not. */
const stricterThan = (before: Facts | null, after: Facts): Tightening[] =>
  before
    ? inOrder(
        told(lost(after, before), after.held).map(({ fact: { what, where, gained } }) => ({
          ...{ what, where, because: gained },
        })),
      )
    : []

/** The parts the comparison above judges, or that only say where something stands. */
const JUDGED = [
  /(^|\.)(span|diagnostics|relDir|builtIn|valid|id|label|displayName|description|outputs)$/,
  /^(name|kind|background|components|preservedFiles|commands(\.[^.]+)?|setup|repositories|timezone|pr\.merge)$/,
  /(^|\.)prPolicy$/,
  /^blueprint\.(stageOrder|start)$/,
  /^blueprint\.stages\.[^.]+(\.(to|gateOrder|suite|parallel|work|partOf|when|loop\.maxRounds|gates\.[^.]+))?$/,
  /^suites\.[^.]+(\.steps\.[^.]+(\.(kind|use|run|component|required|mode|enabled|onFail|when|whenChanged))?)?$/,
  /^reviews\.[^.]+(\.(mode|when|required|blockingSeverities|component))?$/,
  /^automations\.[^.]+(\.(enabledInDefinition|triggers|commands|repositories|automationFile))?$/,
]
const SEPARATE = /(^|\.)(span|diagnostics|components|prPolicy)$/

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** A list whose entries have names, by name: one that moved is the same one. */
function byName(value: unknown): unknown {
  const named =
    Array.isArray(value) && value.length > 0 && value.every((each) => isPlain(each) && each.id)
  return named
    ? Object.fromEntries((value as { id: string }[]).map((each) => [each.id, each]))
    : value
}

/** The places where the two differ, as deep as both have them. */
function differing(was: unknown, is: unknown, at = ""): string[] {
  const [before, after] = [byName(was), byName(is)]
  if (SEPARATE.test(at)) return []
  if (isPlain(before) && isPlain(after))
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) =>
      differing(before[key], after[key], at === "" ? key : `${at}.${key}`),
    )
  const same = JSON.stringify(before) === JSON.stringify(after)
  return same || JUDGED.some((known) => known.test(at)) ? [] : [at]
}

/** Whether an approval, a check or a review reads this parameter: what its default changes is judged there. */
const readBy = ({ blueprint, suites, reviews }: FactorySpec, parameter: string): boolean => {
  const gates = Object.values(blueprint.stages).map((stage) => stage.gates)
  return JSON.stringify([gates, suites, reviews]).includes(`"param":${JSON.stringify(parameter)}`)
}

/** Settings that are different and that no line of the comparison judges, so they are named. */
const notCompared = (before: FactorySpec, after: FactorySpec): string[] =>
  differing(before, after)
    .filter((at) => {
      const [, parameter] = /^parameters\.([^.]+)\.default$/.exec(at) ?? []
      return parameter === undefined || !readBy(after, parameter)
    })
    .map((at) => at.replace(/^blueprint\./, ""))
    .sort(byCode)

export type Allowed = {
  looser: Loosening[]
  stricter: Tightening[]
  /** Settings that differ and that nobody judged here. */
  unjudged: string[]
}

const isDefinition = (before: Definition | Facts): before is Definition => "spec" in before

/** What changes from one version to the next; the one before can be known by its facts alone. */
export function allowedBy(before: Definition | Facts | null, after: Definition): Allowed {
  const was = before && (isDefinition(before) ? factsOf(before) : before)
  const is = factsOf(after)
  return {
    looser: looserThan(was, is),
    stricter: stricterThan(was, is),
    unjudged: before && isDefinition(before) ? notCompared(before.spec, after.spec) : [],
  }
}

/** What the person gives up, as `Only the person gives up …` goes on. */
export const givenUp = (looser: readonly Loosening[]): string[] =>
  looser
    .filter((entry) => entry.needs_words)
    .map(({ what, where, because }) => {
      if (what === "approval") return `the approval in ${where}`
      const whole = /^Skip (the review “.+”)$/.exec(because)?.[1]
      return whole ?? `their say in this: ${because}`
    })
