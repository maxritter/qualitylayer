// The factory.yaml a person saved in this demo session, by repository and factory: the panel's values
// stand there as in a real repository, saved and not committed yet.
import type { FactoryGitVisibility, FactoryRef, FactorySpec } from "../../factory-contracts.ts"
import { editedSpec } from "../factory/factory-yaml-read.ts"

const YAML = "factory.yaml"
const texts = new Map<string, string>()
const keyOf = ({ projectId, factoryId }: Pick<FactoryRef, "projectId" | "factoryId">) =>
  `${projectId}:${factoryId}`

type Named = Pick<FactoryRef, "projectId" | "factoryId">

export function saveDemoFactory(
  ref: Named,
  files: readonly { relPath: string; content: string }[],
) {
  const yaml = files.find(({ relPath }) => relPath === YAML)
  if (yaml) texts.set(keyOf(ref), yaml.content)
}

export const savedDemoYaml = (ref: Named, relPath = YAML): string | undefined =>
  relPath === YAML ? texts.get(keyOf(ref)) : undefined

/** The factory with what was saved in it. */
export function savedDemoSpec(ref: Named, spec: FactorySpec): FactorySpec {
  const yaml = savedDemoYaml(ref)
  return yaml === undefined ? spec : editedSpec(spec, yaml)
}

export const demoGitOf = (ref: Named): FactoryGitVisibility => {
  const changed = savedDemoYaml(ref) !== undefined
  return {
    overall: changed ? "uncommitted" : "committed",
    runtimeFilesStillIgnored: false,
    files: changed ? [{ relPath: YAML, state: "tracked-dirty" }] : [],
  }
}
