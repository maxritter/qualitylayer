// Every `workers/<name>/worker.md` as the worker the engine staffs.
import type {
  FactoryWorkerDef,
  OfsWorkerRole,
  PermissionCeiling,
  WorkerBindingSpec,
  WorkerFallbackEntry,
} from "../../../factory-contracts.ts"
import { extensionOf, flagOf, given, oneOf, recordOf, textOf } from "../document-values.ts"
import { recordOrEmpty } from "../plain-record.ts"
import type { FrontmatterDocument } from "../yaml-cst.ts"

export const permissionCeilingOf = (value: unknown): PermissionCeiling | undefined =>
  oneOf(value, ["own", "fewer"] as const)

function buildWorker(id: string, frontmatter: unknown): FactoryWorkerDef {
  const ext = extensionOf(frontmatter)
  const pin = recordOf(ext.pin) as WorkerBindingSpec | undefined
  return {
    id,
    workerRole: (textOf(recordOrEmpty(frontmatter).workerRole) ?? "custom") as OfsWorkerRole,
    ...given({ uses: (textOf(ext.uses) || undefined) as FactoryWorkerDef["uses"], pin }),
    allowOverride: flagOf(ext.allowOverride) ?? pin === undefined,
    ...given({
      fallback: Array.isArray(ext.fallback) ? (ext.fallback as WorkerFallbackEntry[]) : undefined,
      smallChangeRole: textOf(ext.smallChangeRole) as FactoryWorkerDef["smallChangeRole"],
      subagentRole: textOf(ext.subagentRole) as FactoryWorkerDef["subagentRole"],
    }),
    readOnly: ext.readOnly === true,
    ...given({ permissionMax: permissionCeilingOf(recordOrEmpty(ext.permission).max) }),
    instructionsFile: `workers/${id}/worker.md`,
  }
}

export const buildWorkers = (
  documents: Record<string, FrontmatterDocument>,
): Record<string, FactoryWorkerDef> =>
  Object.fromEntries(
    Object.entries(documents).map(([id, { frontmatter }]) => [id, buildWorker(id, frontmatter)]),
  )
