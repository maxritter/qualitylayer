// Projects validated OFS v0.2.0 + x-qualitylayer documents into the frozen `FactorySpec` DTO.
import {
  type FactoryDiagnostic,
  type FactoryParameterDef,
  type FactoryPrPolicy,
  type FactorySkill,
  type FactorySpec,
  OFS_SCHEMA_VERSION,
  QL_FACTORY_PROFILE,
} from "../../factory-contracts.ts"
import { parseParameterDefs } from "./components/manifest.ts"
import {
  EXT,
  type Fields,
  flagOf,
  given,
  listOf,
  oneOf,
  recordOf,
  textOf,
} from "./document-values.ts"
import { stageOrderFrom } from "./graph.ts"
import { recordOrEmpty } from "./plain-record.ts"
import { buildAutomations, factoryPolicy } from "./spec/automations.ts"
import { parseEdges } from "./spec/conditions.ts"
import { buildEnvironment } from "./spec/environment.ts"
import { buildReviews } from "./spec/reviews.ts"
import { buildStagesMap, type StageSources } from "./spec/stages.ts"
import { buildSuites } from "./spec/suites.ts"
import { buildWorkers } from "./spec/workers.ts"
import type { FrontmatterDocument } from "./yaml-cst.ts"

const repositoriesOf = (raw: unknown) =>
  listOf(raw).flatMap((entry) => {
    const { owner, name, codeForge, deferred } = recordOrEmpty(entry)
    if (typeof owner !== "string" || typeof name !== "string") return []
    return [{ owner, name, ...given({ codeForge: textOf(codeForge), deferred: flagOf(deferred) }) }]
  })

function blueprintOf(raw: unknown, sources: StageSources): FactorySpec["blueprint"] {
  const blueprint = recordOrEmpty(raw)
  const foreman = textOf(blueprint.worker) ?? "lead"
  const stages = buildStagesMap(recordOrEmpty(blueprint.stages), {
    sources,
    baseSegments: ["blueprint", "stages"],
    defaultWorker: foreman,
  })
  const start = parseEdges(recordOrEmpty(blueprint.start).to, sources.parsedDoc, [
    "blueprint",
    "start",
    "to",
  ])
  return { foreman, start, stages, stageOrder: stageOrderFrom(start, stages) }
}

export function assembleFactorySpec(
  input: StageSources & {
    id: string
    builtIn: boolean
    relDir: string | null
    extendsRef?: string
    extendsRequires?: string
    doc: Fields
    workers: Record<string, FrontmatterDocument>
    automations: Record<string, FrontmatterDocument>
    preservedFiles: readonly string[]
    skills: readonly FactorySkill[]
    diagnostics: readonly FactoryDiagnostic[]
  },
): FactorySpec {
  const root = recordOrEmpty(input.doc[EXT])
  const policy = factoryPolicy(root)
  return {
    id: input.id,
    schemaVersion: OFS_SCHEMA_VERSION,
    profile: QL_FACTORY_PROFILE,
    name: textOf(input.doc.name) ?? input.id,
    ...given({ description: textOf(input.doc.description) }),
    builtIn: input.builtIn,
    ...given({
      extendsRef: input.extendsRef || undefined,
      extendsRequires: input.extendsRequires || undefined,
    }),
    relDir: input.relDir,
    kind: oneOf(root.kind, ["review", "automation"] as const) ?? "task",
    ...given({ background: root.runs === "background" ? (true as const) : undefined }),
    ...given({ icon: textOf(root.icon) }),
    taskTypes: Array.isArray(root.taskTypes)
      ? (root.taskTypes as ("feature" | "bugfix")[])
      : ["feature", "bugfix"],
    ...given({ baseBranch: textOf(root.baseBranch) }),
    ...given({
      timezone: textOf(root.timezone),
      setup: textOf(root.setup),
      commands: recordOf(root.commands) as FactorySpec["commands"],
      skills: input.skills.length > 0 ? input.skills : undefined,
    }),
    repositories: repositoriesOf(input.doc.repositories),
    parameters: parseParameterDefs(root.parameters) as Record<string, FactoryParameterDef>,
    suites: buildSuites(root, input.parsedDoc),
    reviews: buildReviews(root),
    ...given({
      environment: buildEnvironment(root.environment),
      pr: recordOf(root.pr) as FactoryPrPolicy | undefined,
    }),
    blueprint: blueprintOf(input.doc.blueprint, input),
    workers: buildWorkers(input.workers),
    dispatchMode: policy.dispatchMode,
    automations: buildAutomations(policy, input.automations),
    components: input.components,
    preservedFiles: input.preservedFiles,
    diagnostics: input.diagnostics,
    valid: !input.diagnostics.some((d) => d.severity === "error"),
  }
}
