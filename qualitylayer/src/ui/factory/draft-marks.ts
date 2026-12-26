// What a draft does to a factory's stages: new, changed or removed, and where the removed ones stood.
import { ownValue } from "../../core/own-value.ts"
import type {
  FactoryDraftFile,
  FactoryEdgeDef,
  FactorySpec,
  FactoryStageDef,
} from "../../factory-contracts.ts"

export type StageMark = "new" | "changed" | "removed"
export type DrawnStage = { id: string; stage: FactoryStageDef; mark?: StageMark }

const plain = (value: unknown): string =>
  JSON.stringify(value, (key, inner) => (key === "span" ? undefined : inner)) ?? ""

/** Everything a stage runs with: its own keys, its agent, its checks and its reviews. */
function stageText(spec: FactorySpec, stage: FactoryStageDef): string {
  const { to: _to, ...own } = stage
  return plain([
    own,
    spec.workers[stage.worker],
    stage.suite ? spec.suites[stage.suite] : null,
    (stage.parallel ?? []).map((id) => spec.reviews[id]),
  ])
}

/** The instruction files a stage reads, with those of the stages inside it. */
const promptFiles = (stage: FactoryStageDef): string[] => [
  ...(stage.promptFile ? [stage.promptFile] : []),
  ...Object.values(stage.scope?.stages ?? {}).flatMap(promptFiles),
]

/** A way on to a stage that came or went is that stage's change, not this one's. */
const waysOn = (edges: readonly FactoryEdgeDef[], kept: (id: string) => boolean) =>
  edges.filter((edge) => kept(edge.stage))

function sameWays(before: FactoryStageDef, after: FactoryStageDef, kept: (id: string) => boolean) {
  const [from, to] = [waysOn(before.to, kept), waysOn(after.to, kept)]
  const moved = from.length !== before.to.length || to.length !== after.to.length
  return moved || plain(from) === plain(to)
}

/** A factory's stages in the order they run. */
export const stagesInOrder = ({ blueprint }: FactorySpec): DrawnStage[] =>
  blueprint.stageOrder.flatMap((id) => {
    const stage = blueprint.stages[id]
    return stage ? [{ id, stage }] : []
  })

/** The draft's stages in order, with the removed ones after the stage they followed. */
export function drawnStages(
  live: FactorySpec,
  draft: FactorySpec,
  files: readonly FactoryDraftFile[],
): DrawnStage[] {
  const before = live.blueprint
  const after = draft.blueprint
  const kept = (id: string) =>
    id === "end" || (Object.hasOwn(before.stages, id) && Object.hasOwn(after.stages, id))
  const touched = new Set(files.map((file) => file.relPath))
  const markOf = (stage: FactoryStageDef): StageMark | undefined => {
    const old = ownValue(before.stages, stage.id)
    if (!old) return "new"
    const same =
      stageText(live, old) === stageText(draft, stage) &&
      sameWays(old, stage, kept) &&
      !promptFiles(stage).some((file) => touched.has(file))
    return same ? undefined : "changed"
  }
  const drawn = stagesInOrder(draft).map((entry): DrawnStage => {
    const mark = markOf(entry.stage)
    return { ...entry, ...(mark ? { mark } : {}) }
  })
  for (const [index, id] of before.stageOrder.entries()) {
    const stage = before.stages[id]
    if (!stage || Object.hasOwn(after.stages, id)) continue
    const previous = before.stageOrder[index - 1]
    drawn.splice(drawn.findIndex((entry) => entry.id === previous) + 1, 0, {
      id,
      stage,
      mark: "removed",
    })
  }
  return drawn
}

export const countMarks = (stages: readonly DrawnStage[], mark: StageMark): number =>
  stages.filter((entry) => entry.mark === mark).length
