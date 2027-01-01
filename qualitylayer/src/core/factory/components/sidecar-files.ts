// The files beside component.yaml: data.schema.json (<= 64 KiB, no remote $ref), example.json,
// example-result.json, and what a stage or skill component must bring.
import type { CatalogKind } from "../../../factory-contracts.ts"
import { errorText, isRecord } from "../plain-record.ts"
import { stageWithoutRetired } from "../retired-keys.ts"
import { validateAgainstCustomDataSchema, validateQlDef, validateQlSchemaFile } from "../schemas.ts"
import { parseYamlCst } from "../yaml-cst.ts"
import { fileProblem, type ManifestSource } from "./manifest-source.ts"

const MAX_DATA_SCHEMA_BYTES = 64 * 1024
const REMOTE_REF_PATTERN = /^(?:https?|file):/i

function hasRemoteSchemaRef(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasRemoteSchemaRef)
  if (!isRecord(value)) return false
  for (const [key, inner] of Object.entries(value)) {
    if ((key === "$ref" || key === "$dynamicRef") && typeof inner === "string") {
      if (REMOTE_REF_PATTERN.test(inner.trim())) return true
    } else if (hasRemoteSchemaRef(inner)) {
      return true
    }
  }
  return false
}

/** The JSON of one sidecar file, or null once its syntax error is reported. */
function readJsonFile(
  source: ManifestSource,
  file: string,
  content: string,
  code: string,
): { value: unknown } | null {
  try {
    return { value: JSON.parse(content) as unknown }
  } catch (cause) {
    source.diagnostics.push(fileProblem(file, code, `Invalid JSON in ${file}: ${errorText(cause)}`))
    return null
  }
}

function readDataSchema(source: ManifestSource, content: string): unknown | null {
  const file = "data.schema.json"
  if (Buffer.byteLength(content, "utf8") > MAX_DATA_SCHEMA_BYTES) {
    source.diagnostics.push(
      fileProblem(
        file,
        "ql.component.schema-too-large",
        `data.schema.json exceeds ${MAX_DATA_SCHEMA_BYTES} byte limit`,
      ),
    )
    return null
  }
  const parsed = readJsonFile(source, file, content, "ql.component.schema-json")
  if (parsed === null) return null
  if (hasRemoteSchemaRef(parsed.value)) {
    source.diagnostics.push(
      fileProblem(
        file,
        "ql.component.remote-ref",
        "Remote $ref (http/https/file) is forbidden in data.schema.json",
      ),
    )
    return null
  }
  return parsed.value
}

/** Validates the data.schema.json + example.json sidecars. */
export function readDataSidecars(source: ManifestSource): {
  dataSchema: unknown | null
  example: unknown | null
} {
  const schemaFile = source.rawFiles["data.schema.json"]
  const exampleFile = source.rawFiles["example.json"]
  const dataSchema = schemaFile ? readDataSchema(source, schemaFile.content) : null
  if (!exampleFile) {
    if (schemaFile) {
      source.diagnostics.push(
        fileProblem(
          "example.json",
          "ql.component.example-missing",
          "example.json is required whenever data.schema.json is present",
        ),
      )
    }
    return { dataSchema, example: null }
  }
  const parsed = readJsonFile(
    source,
    "example.json",
    exampleFile.content,
    "ql.component.example-json",
  )
  const example = parsed?.value ?? null
  if (dataSchema !== null && example !== null) {
    validateAgainstCustomDataSchema(dataSchema, example, "example.json", source.diagnostics)
  }
  return { dataSchema, example }
}

/** Validates example-result.json if present. */
export function checkExampleResult(source: ManifestSource): void {
  const file = "example-result.json"
  const content = source.rawFiles[file]?.content
  if (content === undefined) return
  const parsed = readJsonFile(source, file, content, "ql.component.example-result-json")
  if (parsed) {
    validateQlSchemaFile("check-result.schema.json", parsed.value, file, source.diagnostics)
  }
}

function checkStageYaml({ rawFiles, diagnostics }: ManifestSource): void {
  const stageFile = rawFiles["stage.yaml"]
  if (!stageFile) {
    diagnostics.push(
      fileProblem(
        "stage.yaml",
        "ql.component.stage-missing",
        "Stage component requires stage.yaml",
      ),
    )
    return
  }
  const parsedStage = parseYamlCst(stageFile.content, "stage.yaml", diagnostics)
  const stage = isRecord(parsedStage.value) ? stageWithoutRetired(parsedStage.value) : {}
  if (isRecord(stage["x-qualitylayer"])) {
    validateQlDef("stage", stage["x-qualitylayer"], "stage.yaml#/x-qualitylayer", diagnostics, {
      parsed: parsedStage,
      basePath: ["x-qualitylayer"],
    })
  }
}

/** Validates the files a stage or a skill cannot do without. */
export function checkRequiredFiles(source: ManifestSource, kind: CatalogKind): void {
  if (kind === "stage") {
    checkStageYaml(source)
    if (!source.rawFiles["prompt.md"]) {
      source.diagnostics.push(
        fileProblem(
          "prompt.md",
          "ql.component.prompt-missing",
          "Stage component requires prompt.md",
        ),
      )
    }
  }
  if (kind === "skill" && !source.rawFiles["SKILL.md"]) {
    source.diagnostics.push(
      fileProblem("SKILL.md", "ql.component.skill-missing", "Skill component requires SKILL.md"),
    )
  }
}
