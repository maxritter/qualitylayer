// What a stage has to say, read from its definition: the same rows for every stage of every factory.
import type { FactorySpec, FactoryStageDef } from "../../../factory-contracts.ts"
import { plural } from "../factory-helpers.ts"
import { type ConfigRow, standardConfigGroups } from "../standard-config.ts"
import { type BlockGroup, stageBlockGroups } from "./stage-blocks.ts"

export const APPROVALS = ["planApproval", "finalApproval"] as const
const PLACED: ReadonlySet<string> = new Set([...APPROVALS, "sessionMode"])

const rowsAt = (spec: FactorySpec, stageId: string): readonly ConfigRow[] =>
  standardConfigGroups(spec).find((group) => group.stageId === stageId)?.rows ?? []

/** The parameters no stage has for itself. */
export const wholeRows = (spec: FactorySpec): readonly ConfigRow[] => {
  const { stageOrder } = spec.blueprint
  return standardConfigGroups(spec)
    .filter((group) => !stageOrder.includes(group.stageId))
    .flatMap((group) => group.rows)
}

export function stageRows(spec: FactorySpec, stageId: string) {
  const all = rowsAt(spec, stageId)
  const approval = all.find(({ id }) => id === "planApproval" || id === "finalApproval")
  const session = all.find(({ id }) => id === "sessionMode")
  const checks = all.filter(({ id }) => !PLACED.has(id))
  return { all, approval, session, checks }
}

export const stagesOf = ({ blueprint }: FactorySpec): FactoryStageDef[] =>
  blueprint.stageOrder.flatMap((id) => blueprint.stages[id] ?? [])

/** A session that goes on from the stage before needs no row of its own. */
export const startsFresh = ({ session }: FactoryStageDef): boolean => session?.start === "fresh"

/** What happens after a stage nobody has to approve. */
export function goesOn(spec: FactorySpec, stage: FactoryStageDef): string {
  const { stageOrder, stages } = spec.blueprint
  const at = stageOrder.indexOf(stage.id)
  const next = stage.to.find(({ stage: id }) => id === "end" || stageOrder.indexOf(id) > at)?.stage
  const name = next ? stages[next]?.displayName : undefined
  return name ? `None, goes on to ${name}` : "None"
}

export const asksPerson = (stage: FactoryStageDef): boolean =>
  stage.gateOrder.some((id) => stage.gates[id]?.kind === "approve")

type Held = { param?: unknown }
const byParameter = (spec: FactorySpec, held: unknown): string | null => {
  const param = typeof held === "object" && held !== null ? (held as Held).param : undefined
  return typeof param === "string" && Object.hasOwn(spec.parameters, param) ? param : null
}

/** The reviews of a stage that are not switched off. */
export const reviewsOn = (spec: FactorySpec, stage: FactoryStageDef): string[] =>
  (stage.parallel ?? []).filter((id) => {
    const param = byParameter(spec, spec.reviews[id]?.mode)
    const value = param ? spec.parameters[param]?.default : undefined
    return value !== "off" && value !== false
  })

/** The checks and reviews a control above does not set already, and the stage's other blocks. */
export function stageLists(
  spec: FactorySpec,
  stage: FactoryStageDef,
  hasOwnPage: boolean,
): BlockGroup[] {
  const steps = stage.suite ? (spec.suites[stage.suite]?.steps ?? []) : []
  const setAbove: Record<string, (id: string) => boolean> = {
    Checks: (id) => {
      const step = steps.find((each) => each.id === id)
      const mode = step && "mode" in step ? step.mode : undefined
      return byParameter(spec, step?.enabled) !== null || byParameter(spec, mode) !== null
    },
    Reviews: (id) => byParameter(spec, spec.reviews[id]?.mode) !== null,
  }
  const groups = stageBlockGroups(spec, stage, hasOwnPage).map(({ title, blocks }) => ({
    title,
    blocks: blocks.filter(({ id }) => !setAbove[title]?.(id)),
  }))
  const named = (title: string, as = title) =>
    groups.filter((group) => group.title === title).map(({ blocks }) => ({ title: as, blocks }))
  const apart = new Set(["Checks", "Reviews", "Its page"])
  const rest = groups.filter(({ title }) => !apart.has(title)).flatMap(({ blocks }) => blocks)
  return [
    ...named("Checks"),
    ...named("Reviews"),
    { title: "Building blocks", blocks: rest },
    ...named("Its page", "Page"),
  ].filter(({ blocks }) => blocks.length > 0)
}

const COUNTED: Readonly<Record<string, string>> = { Checks: "check", Reviews: "review" }

/** "2 checks" and "1 review" of a stage, without those a control sets. */
export const checkWords = (spec: FactorySpec, stage: FactoryStageDef): string[] =>
  stageLists(spec, stage, false).flatMap(({ title, blocks }) => {
    const word = COUNTED[title]
    return word ? [plural(blocks.length, word)] : []
  })

/** The rows of a stage, or of every one, with a value of their own; with the parameters that differ. */
export const changedRows = (
  spec: FactorySpec,
  stageId: string | null,
  changed: ReadonlySet<string>,
): { id: string; ids: string[] }[] =>
  standardConfigGroups(spec)
    .filter((group) => stageId === null || group.stageId === stageId)
    .flatMap(({ rows }) => rows)
    .map(({ id, children }) => ({
      id,
      ids: [id, ...children.map((child) => child.id)].filter((each) => changed.has(each)),
    }))
    .filter(({ ids }) => ids.length > 0)
