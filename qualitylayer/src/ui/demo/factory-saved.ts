// The factory files a person saved in this demo session, by repository and factory: they stand there as
// in a real repository, saved and not committed yet.
import type { FactoryGitVisibility, FactoryRef, FactorySpec } from "../../factory-contracts.ts"
import { editedSpec } from "../factory/factory-yaml-read.ts"

type Named = Pick<FactoryRef, "projectId" | "factoryId">

const saved = new Map<string, Map<string, string>>()
const keyOf = ({ projectId, factoryId }: Named) => `${projectId}:${factoryId}`
const filesOf = (ref: Named): ReadonlyMap<string, string> => saved.get(keyOf(ref)) ?? new Map()

export function saveDemoFactory(
  ref: Named,
  files: readonly { relPath: string; content: string }[],
) {
  const written = files.map(({ relPath, content }) => [relPath, content] as const)
  saved.set(keyOf(ref), new Map([...filesOf(ref), ...written]))
}

export const savedDemoFile = (ref: Named, relPath: string): string | undefined =>
  filesOf(ref).get(relPath)

/** The factory with what was saved in it. */
export function savedDemoSpec(ref: Named, spec: FactorySpec): FactorySpec {
  const yaml = savedDemoFile(ref, "factory.yaml")
  return yaml === undefined ? spec : editedSpec(spec, yaml)
}

export const demoGitOf = (ref: Named): FactoryGitVisibility => {
  const files = [...filesOf(ref).keys()]
  return {
    overall: files.length > 0 ? "uncommitted" : "committed",
    runtimeFilesStillIgnored: false,
    files: files.map((relPath) => ({ relPath, state: "tracked-dirty" })),
  }
}
