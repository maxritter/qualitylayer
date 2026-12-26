// The lint of a component's data files: its JSON schema, the example it requires and a check's
// example result.
import { QL_CHECK_RESULT_FORMAT } from "../../src/factory-contracts.ts"
import { type Example, isRecord, type Lint, parseJsonSafe, recordOf } from "./component-lint.ts"

const REMOTE_REF = /^(?:https?|file):/i
const MAX_SCHEMA_BYTES = 64 * 1024

function hasRemoteRef(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasRemoteRef)
  if (!isRecord(value)) return false
  for (const [key, inner] of Object.entries(value)) {
    if ((key === "$ref" || key === "$dynamicRef") && typeof inner === "string") {
      if (REMOTE_REF.test(inner.trim())) return true
    } else if (hasRemoteRef(inner)) {
      return true
    }
  }
  return false
}

/** Checks data.schema.json and hands back the example it requires. */
export function lintDataSchema({ dir, byPath, errors }: Lint): Example {
  const schemaText = byPath.get(`${dir}/data.schema.json`)
  if (schemaText === undefined) return null
  if (Buffer.byteLength(schemaText) > MAX_SCHEMA_BYTES)
    errors.push(`${dir}/data.schema.json: exceeds ${MAX_SCHEMA_BYTES} byte limit`)
  const schema = parseJsonSafe(schemaText, `${dir}/data.schema.json`, errors)
  if (hasRemoteRef(schema?.data)) errors.push(`${dir}/data.schema.json: remote $ref is forbidden`)
  const exampleText = byPath.get(`${dir}/example.json`)
  if (exampleText === undefined) {
    errors.push(`${dir}: data.schema.json requires example.json`)
    return null
  }
  return parseJsonSafe(exampleText, `${dir}/example.json`, errors)
}

export function lintExampleResult({ dir, byPath, errors }: Lint): void {
  const text = byPath.get(`${dir}/example-result.json`)
  if (text === undefined) return
  const parsed = parseJsonSafe(text, `${dir}/example-result.json`, errors)
  if (parsed === null) return
  const result = recordOf(parsed.data)
  if (result?.format !== QL_CHECK_RESULT_FORMAT || !Array.isArray(result.findings))
    errors.push(`${dir}/example-result.json: invalid ${QL_CHECK_RESULT_FORMAT} fixture`)
}
