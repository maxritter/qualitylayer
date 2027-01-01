// The blueprint's stage graph: every stage as a `FactoryStageDef`.
import type {
  ComponentRef,
  FactoryStageDef,
  LegacyStepProjection,
  StageGuardrails,
  StageSurface,
  WhenCondition,
} from "../../../factory-contracts.ts"
import { ownValue } from "../../own-value.ts"
import type { PinnedComponentClosure } from "../components/expand.ts"
import {
  extensionOf,
  type Fields,
  given,
  oneOf,
  recordOf,
  stringsOf,
  textOf,
} from "../document-values.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import type { FrontmatterDocument, ParsedYamlDocument } from "../yaml-cst.ts"
import { yamlSpanAt } from "../yaml-position.ts"
import { parseEdges } from "./conditions.ts"
import { buildGates } from "./gates.ts"
import { blocksOf, NO_PAGE, pageOf, planSectionsOf } from "./stage-content.ts"
import { loopOf, parseMemoryPolicy, runnerOf, sessionOf } from "./stage-policies.ts"

/** The factory's files and components a stage refers to. */
export type StageSources = {
  parsedDoc: ParsedYamlDocument | null
  prompts: Record<string, FrontmatterDocument>
  pages: Readonly<Record<string, string>>
  components: PinnedComponentClosure
  /** The stages a short form stands for, each with the stage it is written on. */
  partOf: Readonly<Record<string, string>>
}

type StageScope = {
  sources: StageSources
  baseSegments: readonly (string | number)[]
  defaultWorker: string
}

function defaultStepProjection(
  surface: StageSurface,
  explicit: unknown,
  previous: LegacyStepProjection | null,
): LegacyStepProjection | null {
  if (explicit === "plan" || explicit === "implement" || explicit === "verify") return explicit
  if (surface === "plan") return "plan"
  if (surface === "build") return "implement"
  if (surface === "checks" || surface === "reviews" || surface === "verify") return "verify"
  return previous ?? "implement"
}

function promptOf(raw: unknown): { file: string | undefined; inline: string | undefined } {
  const prompt = recordOrEmpty(raw)
  return { file: textOf(prompt.file), inline: textOf(raw) ?? textOf(prompt.inline) }
}

function stageDef(
  key: string,
  raw: Fields,
  scope: StageScope,
  previousStep: LegacyStepProjection | null,
): FactoryStageDef {
  const { sources } = scope
  const { parsedDoc } = sources
  const stagePath = [...scope.baseSegments, key]
  const ext = extensionOf(raw)
  const surface = (textOf(ext.surface) ?? "stage") as StageSurface
  const prompt = promptOf(raw.prompt)
  const blocks = blocksOf(ext, sources.components)
  const partOf = ownValue(sources.partOf, key)
  const gates = buildGates(raw.gates, parsedDoc, [...stagePath, "gates"])
  return {
    id: key,
    ...given({
      when: recordOf(ext.when) as WhenCondition | undefined,
      guardrails: recordOf(ext.guardrails) as StageGuardrails | undefined,
    }),
    displayName: textOf(raw.displayName) ?? key,
    ...given({ description: textOf(raw.description) }),
    worker: textOf(raw.worker) ?? scope.defaultWorker,
    ...given({
      inputs: textOf(raw.inputs),
      outputs: textOf(raw.outputs),
      promptFile: prompt.file || undefined,
      promptInline: prompt.inline || undefined,
    }),
    gates,
    gateOrder: Object.keys(gates),
    to: parseEdges(raw.to, parsedDoc, [...stagePath, "to"]),
    surface,
    stepProjection: defaultStepProjection(surface, ext.step, previousStep),
    ...given({ icon: textOf(ext.icon) }),
    runner: runnerOf(ext, surface),
    session: sessionOf(ext, surface),
    loop: loopOf(ext),
    memory: parseMemoryPolicy(ext.memory),
    ...given({
      planSections: planSectionsOf({ ext, surface, blocks, promptFile: prompt.file, sources }),
      page: pageOf(ext, sources.pages),
      noPage: ext.page === NO_PAGE ? (true as const) : undefined,
      buildBlocks: blocks.build.length > 0 ? blocks.build : undefined,
      verifyBlocks: blocks.verify.length > 0 ? blocks.verify : undefined,
      component: textOf(ext.component) as ComponentRef | undefined,
      suite: textOf(ext.suite),
      work: textOf(ext.work),
      parallel: stringsOf(ext.parallel),
      needs: oneOf(ext.needs, ["environment"] as const),
      partOf,
      // One a short form stands for is found where that is written.
      span: yamlSpanAt(parsedDoc, [...scope.baseSegments, partOf ?? key], "factory.yaml"),
    }),
  }
}

export function buildStagesMap(
  rawStages: Fields,
  scope: StageScope,
): Record<string, FactoryStageDef> {
  const stages: Record<string, FactoryStageDef> = {}
  let previousStep: LegacyStepProjection | null = null
  for (const [key, raw] of Object.entries(rawStages)) {
    if (!isRecord(raw)) continue
    const stage = stageDef(key, raw, scope, previousStep)
    previousStep = stage.stepProjection
    stages[key] = stage
  }
  return stages
}
