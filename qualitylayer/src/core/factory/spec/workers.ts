// Every `workers/<name>/worker.md` as the worker the engine staffs.
import type {
  FactoryWorkerDef,
  OfsWorkerRole,
  WorkerBindingSpec,
  WorkerFallbackEntry,
} from "../../../factory-contracts.ts"
import { extensionOf, flagOf, given, recordOf, textOf } from "../document-values.ts"
import { recordOrEmpty } from "../plain-record.ts"
import type { FrontmatterDocument } from "../yaml-cst.ts"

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
    }),
    readOnly: ext.readOnly === true,
    instructionsFile: `workers/${id}/worker.md`,
  }
}

export const buildWorkers = (
  documents: Record<string, FrontmatterDocument>,
): Record<string, FactoryWorkerDef> =>
  Object.fromEntries(
    Object.entries(documents).map(([id, { frontmatter }]) => [id, buildWorker(id, frontmatter)]),
  )
