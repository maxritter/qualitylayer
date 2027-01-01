// Strict Ajv 2020-12 schema registry reading pinned schemas directly from `#factory-components`.
// Works identically in source/dev mode and inside standalone compiled binaries.

import Ajv2020Default, { type AnySchemaObject } from "ajv/dist/2020.js"
import { catalog } from "#factory-components"
import type { FactoryDiagnostic } from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { ownValue } from "../own-value.ts"
import {
  type AjvSourceContext,
  formatAjvMessage,
  type SchemaDefs,
  schemaDiagnostics,
} from "./schema-errors.ts"
import { buildAjvFixHint } from "./schema-hints.ts"

type AjvCtor = typeof Ajv2020Default
const Ajv2020: AjvCtor =
  (Ajv2020Default as unknown as { default?: AjvCtor }).default ?? Ajv2020Default

const SCHEMA_PREFIX = "schemas/"
const OFS_SCHEMA_PREFIX = "schemas/ofs-v0.2.0/schemas/"

let cachedCatalogFileMap: Map<string, string> | undefined
let cachedOfsAjv: InstanceType<AjvCtor> | undefined
let cachedQlAjv: InstanceType<AjvCtor> | undefined

function getCatalogFileMap(): Map<string, string> {
  if (!cachedCatalogFileMap) {
    cachedCatalogFileMap = new Map(catalog.files.map((file) => [file.path, file.text]))
  }
  return cachedCatalogFileMap
}

function readCatalogJson(path: string): AnySchemaObject {
  const raw = getCatalogFileMap().get(path)
  if (raw === undefined) throw new Error(`Missing catalog schema: ${path}`)
  return JSON.parse(raw) as AnySchemaObject
}

let cachedDefs: SchemaDefs | undefined
/** The definitions of the x-qualitylayer schema, by name. */
function qlDefs(): SchemaDefs {
  cachedDefs ??= readCatalogJson(`${SCHEMA_PREFIX}x-qualitylayer.schema.json`).$defs as SchemaDefs
  return cachedDefs
}

const QL_SCHEMA_NAMES = [
  "x-qualitylayer.schema.json",
  "render.schema.json",
  "component.schema.json",
  "check-result.schema.json",
  "bridge.schema.json",
  "imports-lock.schema.json",
  "local-state.schema.json",
  "standard-overlay.schema.json",
] as const

function getOfsAjv(): InstanceType<AjvCtor> {
  if (!cachedOfsAjv) {
    const ajv = new Ajv2020({ strict: false, allErrors: true, verbose: true })
    for (const file of catalog.files) {
      if (file.path.startsWith(OFS_SCHEMA_PREFIX) && file.path.endsWith(".schema.json")) {
        const id = file.path.slice(OFS_SCHEMA_PREFIX.length)
        ajv.addSchema(readCatalogJson(file.path), id)
      }
    }
    cachedOfsAjv = ajv
  }
  return cachedOfsAjv
}

// Strict about unknown keywords, formats, numbers, and tuples; strictRequired/strictTypes
// are relaxed solely for if/then refinements whose shape is declared on the parent schema.
function getQlAjv(): InstanceType<AjvCtor> {
  if (!cachedQlAjv) {
    const ajv = new Ajv2020({
      strict: true,
      strictRequired: false,
      strictTypes: false,
      allErrors: true,
      allowUnionTypes: true,
      // A message names the word that was meant, so it needs the words the schema knows.
      verbose: true,
    })
    ajv.addKeyword("x-ql-locations")
    for (const name of QL_SCHEMA_NAMES) {
      ajv.addSchema(readCatalogJson(`${SCHEMA_PREFIX}${name}`), name)
    }
    cachedQlAjv = ajv
  }
  return cachedQlAjv
}

type SchemaReport = {
  code: string
  file: string
  diagnostics: FactoryDiagnostic[]
  lineOrSource: number | AjvSourceContext | undefined
}

const sourceOf = (lineOrSource: number | AjvSourceContext | undefined) =>
  typeof lineOrSource === "number" ? { line: lineOrSource } : lineOrSource

function runAjv(
  ajv: InstanceType<AjvCtor>,
  ref: string,
  value: unknown,
  { code, file, diagnostics, lineOrSource }: SchemaReport,
): boolean {
  const validate = ajv.getSchema(ref)
  if (!validate) throw new Error(`Unknown schema ref: ${ref}`)
  if (validate(value)) return true
  const source = sourceOf(lineOrSource)
  diagnostics.push(
    ...schemaDiagnostics(validate.errors ?? [], { ref, code, file, source, defs: qlDefs() }),
  )
  return false
}

export function validateOfsSchema(
  schemaFile: string,
  value: unknown,
  file: string,
  diagnostics: FactoryDiagnostic[],
  lineOrSource?: number | AjvSourceContext,
): boolean {
  const code = `ofs.schema:${schemaFile.replace(/\.schema\.json$/, "")}`
  return runAjv(getOfsAjv(), schemaFile, value, { code, file, diagnostics, lineOrSource })
}

export function validateQlDef(
  def: string,
  value: unknown,
  file: string,
  diagnostics: FactoryDiagnostic[],
  lineOrSource?: number | AjvSourceContext,
): boolean {
  const code = `ql.schema:${def}`
  const ref = `x-qualitylayer.schema.json#/$defs/${def}`
  return runAjv(getQlAjv(), ref, value, { code, file, diagnostics, lineOrSource })
}

export function validateQlSchemaFile(
  schemaFile: (typeof QL_SCHEMA_NAMES)[number],
  value: unknown,
  file: string,
  diagnostics: FactoryDiagnostic[],
  lineOrSource?: number | AjvSourceContext,
): boolean {
  const code = `ql.schema:${schemaFile.replace(/\.schema\.json$/, "")}`
  return runAjv(getQlAjv(), schemaFile, value, { code, file, diagnostics, lineOrSource })
}

/** Compiles an untrusted component `data.schema.json` safely with Draft 2020-12 and validates `data`. */
export function validateAgainstCustomDataSchema(
  schemaObj: unknown,
  data: unknown,
  file: string,
  diagnostics: FactoryDiagnostic[],
): boolean {
  const localAjv = new Ajv2020({
    strict: false,
    allErrors: true,
    allowUnionTypes: true,
    loadSchema: undefined,
  })
  try {
    const validate = localAjv.compile(schemaObj as AnySchemaObject)
    const valid = Boolean(validate(data))
    if (!valid) {
      for (const error of validate.errors ?? []) {
        diagnostics.push({
          severity: "error",
          code: "ql.component.data-schema",
          message: formatAjvMessage(error),
          file,
          hint: buildAjvFixHint(error, "component.schema.json"),
        })
      }
    }
    return valid
  } catch (cause) {
    diagnostics.push({
      severity: "error",
      code: "ql.component.schema-invalid",
      message: cause instanceof Error ? cause.message : String(cause),
      file,
      hint: "Fix the Draft 2020-12 JSON Schema syntax in data.schema.json.",
    })
    return false
  }
}

export const SCHEMA_ALIASES: Readonly<Record<string, string>> = {
  "x-qualitylayer": "schemas/x-qualitylayer.schema.json",
  component: "schemas/component.schema.json",
  render: "schemas/render.schema.json",
  "check-result": "schemas/check-result.schema.json",
  bridge: "schemas/bridge.schema.json",
  "imports-lock": "schemas/imports-lock.schema.json",
  "local-state": "schemas/local-state.schema.json",
  "standard-overlay": "schemas/standard-overlay.schema.json",
  factory: "schemas/ofs-v0.2.0/schemas/factory.schema.json",
  worker: "schemas/ofs-v0.2.0/schemas/worker.schema.json",
  automation: "schemas/ofs-v0.2.0/schemas/automation.schema.json",
  runner: "schemas/ofs-v0.2.0/schemas/runner.schema.json",
  webhook: "schemas/ofs-v0.2.0/schemas/webhook.schema.json",
  import: "schemas/ofs-v0.2.0/schemas/import.schema.json",
  scorer: "schemas/ofs-v0.2.0/schemas/scorer.schema.json",
  "benchmark-suite": "schemas/ofs-v0.2.0/schemas/benchmark-suite.schema.json",
  "benchmark-task": "schemas/ofs-v0.2.0/schemas/benchmark-task.schema.json",
  common: "schemas/ofs-v0.2.0/schemas/common.schema.json",
  "component-exports": "schemas/ofs-v0.2.0/schemas/component-exports.schema.json",
  settings: "schemas/ofs-v0.2.0/schemas/settings.schema.json",
}

export function listSchemaNames(): string[] {
  return Object.keys(SCHEMA_ALIASES).sort(byCode)
}

export function getSchemaText(name: string): { path: string; text: string } | null {
  const normalized = name.replace(/\.schema\.json$/, "")
  const path = ownValue(SCHEMA_ALIASES, normalized)
  if (!path) return null
  const text = getCatalogFileMap().get(path)
  return text === undefined ? null : { path, text }
}
