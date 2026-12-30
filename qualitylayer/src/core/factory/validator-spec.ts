// Projects validated OFS v0.2.0 + x-qualitylayer documents into the frozen `FactorySpec` DTO.
import {
  type FactoryDiagnostic,
  type FactoryJiraPolicy,
  type FactoryParameterDef,
  type FactoryPrPolicy,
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
  stringsOf,
  textOf,
} from "./document-values.ts"
import { stageOrderFrom } from "./graph.ts"
import { isRecord, recordOrEmpty } from "./plain-record.ts"
import { buildAutomations, factoryPolicy } from "./spec/automations.ts"
import { parseEdges } from "./spec/conditions.ts"
import { buildEnvironment } from "./spec/environment.ts"
import { buildReviews } from "./spec/reviews.ts"
import { buildStagesMap, type StageSources } from "./spec/stages.ts"
import { buildSuites } from "./spec/suites.ts"
import { buildWorkers, permissionCeilingOf } from "./spec/workers.ts"
import type { FrontmatterDocument } from "./yaml-cst.ts"

function workspaceOf(raw: unknown): FactorySpec["workspace"] {
  const workspace = recordOrEmpty(raw)
  const worktree = recordOrEmpty(workspace.worktree)
  return {
    mode: oneOf(workspace.mode, ["checkout", "branch", "worktree"] as const) ?? "launch-choice",
    locked: workspace.locked === true,
    branchTemplate: textOf(workspace.branch) ?? "{type}/{slug}",
    ...given({
      worktreeRoot: textOf(worktree.root),
      // Cleanup never takes a dirty, foreign or active worktree, whatever the file asks for.
      cleanup: isRecord(worktree.cleanup)
        ? {
            when: oneOf(worktree.cleanup.when, ["merged"] as const) ?? "never",
            requireClean: true as const,
            requireOwned: true as const,
            requireInactive: true as const,
          }
        : undefined,
    }),
  }
}

function permissionsOf(raw: unknown): FactorySpec["permissions"] {
  if (!isRecord(raw)) return undefined
  return {
    ...given({ max: permissionCeilingOf(raw.max) }),
    unattendedMax: raw.unattendedMax === "own" ? "own" : "fewer",
  }
}

const repositoriesOf = (raw: unknown) =>
  listOf(raw).flatMap((entry) => {
    const { owner, name, codeForge, deferred } = recordOrEmpty(entry)
    if (typeof owner !== "string" || typeof name !== "string") return []
    return [{ owner, name, ...given({ codeForge: textOf(codeForge), deferred: flagOf(deferred) }) }]
  })

function jiraWriteBackOf(raw: unknown): FactoryJiraPolicy["writeBack"] {
  if (!isRecord(raw)) return undefined
  return {
    mode: raw.mode === "manual" ? "manual" : "off",
    include: listOf(raw.include) as NonNullable<FactoryJiraPolicy["writeBack"]>["include"],
  }
}

function jiraOf(raw: unknown): FactoryJiraPolicy | undefined {
  if (!isRecord(raw)) return undefined
  return {
    ...given({ projects: stringsOf(raw.projects) }),
    read: raw.read === "off" || raw.read === false ? "off" : "on-link",
    ...given({ writeBack: jiraWriteBackOf(raw.writeBack) }),
  }
}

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
    ...given({ category: textOf(root.category), icon: textOf(root.icon) }),
    taskTypes: Array.isArray(root.taskTypes)
      ? (root.taskTypes as ("feature" | "bugfix")[])
      : ["feature", "bugfix"],
    ...given({ baseBranch: textOf(root.baseBranch) }),
    workspace: workspaceOf(root.workspace),
    ...given({ permissions: permissionsOf(root.permissions) }),
    repositories: repositoriesOf(input.doc.repositories),
    parameters: parseParameterDefs(root.parameters) as Record<string, FactoryParameterDef>,
    suites: buildSuites(root, input.parsedDoc),
    reviews: buildReviews(root),
    ...given({
      environment: buildEnvironment(root.environment),
      pr: recordOf(root.pr) as FactoryPrPolicy | undefined,
      jira: jiraOf(root.jira),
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
