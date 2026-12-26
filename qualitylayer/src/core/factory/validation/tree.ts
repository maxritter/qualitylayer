// The files of a factory as validation reads them, and its blueprint as flat lists of scopes and stages.
import { EXT, type Fields } from "../document-values.ts"
import { isRecord } from "../plain-record.ts"
import type { FrontmatterDocument, ParsedYamlDocument } from "../yaml-cst.ts"

export type LoadedFactoryTree = {
  factory: Fields | null
  factoryParsed: ParsedYamlDocument | null
  overlayFactoryParsed: ParsedYamlDocument | null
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

export function collectScopes(blueprint: unknown): FlatScope[] {
  const out: FlatScope[] = []
  const walk = (scope: Fields, path: string, worker: unknown) => {
    const rawStages = isRecord(scope.stages) ? scope.stages : {}
    const stages: Record<string, Fields> = {}
    for (const [k, v] of Object.entries(rawStages)) {
      if (isRecord(v)) stages[k] = v
    }
    out.push({ path, worker, start: isRecord(scope.start) ? scope.start : null, stages })
    for (const [key, stage] of Object.entries(stages)) {
      if (isRecord(stage.stages)) walk(stage, `${path}/stages/${key}`, stage.worker)
    }
  }
  if (isRecord(blueprint)) walk(blueprint, "/blueprint", blueprint.worker)
  return out
}

export const stagesOf = (scopes: readonly FlatScope[]): FlatStage[] =>
  scopes.flatMap((scope) =>
    Object.entries(scope.stages).map(([key, stage]) => ({
      key,
      stage,
      scope,
      path: `${scope.path}/stages/${key}`,
    })),
  )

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
