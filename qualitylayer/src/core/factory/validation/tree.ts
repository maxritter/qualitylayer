// The files of a factory as validation reads them, and its blueprint as flat lists of scopes and stages.
import type { FactorySkill } from "../../../factory-contracts.ts"
import { EXT, type Fields } from "../document-values.ts"
import { isRecord } from "../plain-record.ts"
import type { StageParts } from "../stage-checks.ts"
import type { FrontmatterDocument, ParsedYamlDocument } from "../yaml-cst.ts"

export type LoadedFactoryTree = {
  /** Every stage written out. */
  factory: Fields | null
  /** The factory's own file, for the lines a message names. */
  factoryParsed: ParsedYamlDocument | null
  /** factory.yaml as it is written, with what it extends: the schemas read this one. */
  written: Fields | null
  /** The stages and suites a short form stands for, each with the stage it is written on. */
  parts: StageParts
  skills: FactorySkill[]
  /** The folders under `skills/`, and the files under `scripts/`. */
  skillFolders: string[]
  scripts: string[]
  workers: Record<string, FrontmatterDocument>
  automations: Record<string, FrontmatterDocument>
  runners: Record<string, Fields | null>
  runnersParsed: Record<string, ParsedYamlDocument | null>
  webhooks: Record<string, Fields | null>
  webhooksParsed: Record<string, ParsedYamlDocument | null>
  imports: Record<string, Fields | null>
  importsParsed: Record<string, ParsedYamlDocument | null>
  prompts: Record<string, FrontmatterDocument>
  /** The page outlines, by path: `pages/plan.md`. */
  pages: Record<string, string>
  scorers: Record<string, { file: string; doc: FrontmatterDocument }>
  benchmarkSuites: Record<
    string,
    { file: string; value: Fields | null; parsed?: ParsedYamlDocument | null }
  >
  benchmarkTasks: Record<
    string,
    {
      file: string
      value: Fields | null
      parsed?: ParsedYamlDocument | null
    }
  >
  has: (relPath: string) => boolean
}

export type FlatScope = {
  path: string
  worker: unknown
  start: Fields | null
  stages: Record<string, Fields>
}

export type FlatStage = {
  key: string
  stage: Fields
  scope: FlatScope
  path: string
}

export const edgesOf = (to: unknown): Fields[] => {
  if (typeof to === "string") return [{ stage: to }]
  if (Array.isArray(to)) return to.filter(isRecord)
  return []
}

/** The stage each edge leads to; empty for an edge that names none. */
export const targetsOf = (to: unknown): string[] =>
  edgesOf(to).map((edge) => String(edge.stage ?? ""))

/** The blueprint as its one scope; a stage inside a stage is refused (stage-rules.ts). */
export function scopeOf(blueprint: unknown): FlatScope | null {
  if (!isRecord(blueprint)) return null
  const stages = Object.fromEntries(
    Object.entries(isRecord(blueprint.stages) ? blueprint.stages : {}).flatMap(([key, stage]) =>
      isRecord(stage) ? [[key, stage]] : [],
    ),
  )
  return {
    path: "/blueprint",
    worker: blueprint.worker,
    start: isRecord(blueprint.start) ? blueprint.start : null,
    stages,
  }
}

/** The stages of the blueprint; one a short form stands for is found where that is written. */
export const stagesOf = (scope: FlatScope | null, { stages: partOf }: StageParts): FlatStage[] =>
  scope === null
    ? []
    : Object.entries(scope.stages).map(([key, stage]) => ({
        key,
        stage,
        scope,
        path: `${scope.path}/stages/${partOf[key] ?? key}`,
      }))

/** The prompt file of a stage, and the `x-qualitylayer` block of its frontmatter. */
export function stagePromptOf(
  model: LoadedFactoryTree,
  stage: Fields,
): { file: string | null; ext: Fields | null } {
  const file = isRecord(stage.prompt) ? stage.prompt.file : null
  if (typeof file !== "string") return { file: null, ext: null }
  const ext = model.prompts[file]?.frontmatter?.[EXT]
  return { file, ext: isRecord(ext) ? ext : null }
}
