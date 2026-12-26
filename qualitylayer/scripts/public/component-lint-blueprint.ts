// The lint of a blueprint's factory.yaml: its profile and the prompt, worker and brief files it names.
import { QL_FACTORY_PROFILE } from "../../src/factory-contracts.ts"
import { isRecord, type Lint, parseYamlSafe, recordOf } from "./component-lint.ts"

/** The error for a `{ file: … }` reference whose file the component does not carry. */
function missingFile({ dir, byPath }: Lint, reference: unknown, what: string): string[] {
  const file = recordOf(reference)?.file
  if (typeof file !== "string" || byPath.has(`${dir}/${file}`)) return []
  return [`${dir}/factory.yaml: ${what} missing (${file})`]
}

function lintBlueprintStage(lint: Lint, key: string, stage: Record<string, unknown>): string[] {
  const { dir, byPath } = lint
  const errors = missingFile(lint, stage.prompt, `stage ${key} prompt file`)
  if (typeof stage.worker === "string" && !byPath.has(`${dir}/workers/${stage.worker}/worker.md`)) {
    errors.push(`${dir}/factory.yaml: stage ${key} worker missing (${stage.worker})`)
  }
  return errors
}

export function lintBlueprint(lint: Lint): void {
  const { dir, byPath, errors } = lint
  const factoryText = byPath.get(`${dir}/factory.yaml`)
  if (factoryText === undefined) {
    errors.push(`${dir}: blueprint missing factory.yaml`)
    return
  }
  const parsed = parseYamlSafe(factoryText, `${dir}/factory.yaml`, errors)
  if (!isRecord(parsed)) {
    errors.push(`${dir}/factory.yaml: must parse as an object`)
    return
  }
  if (parsed.schemaVersion !== "0.2.0") {
    errors.push(`${dir}/factory.yaml: schemaVersion must be "0.2.0"`)
  }
  const xql = recordOf(parsed["x-qualitylayer"])
  if (xql?.profile !== QL_FACTORY_PROFILE) {
    errors.push(`${dir}/factory.yaml: x-qualitylayer.profile must be ${QL_FACTORY_PROFILE}`)
  }
  const stages = recordOf(recordOf(parsed.blueprint)?.stages) ?? {}
  for (const [key, stage] of Object.entries(stages)) {
    if (isRecord(stage)) errors.push(...lintBlueprintStage(lint, key, stage))
  }
  for (const [id, review] of Object.entries(recordOf(xql?.reviews) ?? {})) {
    errors.push(...missingFile(lint, recordOf(review)?.brief, `review ${id} brief`))
  }
}
