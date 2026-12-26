// Turns Ajv's errors into diagnostics: one per mistake, with its line in the YAML the person wrote.
import type { ErrorObject } from "ajv/dist/2020.js"
import type { FactoryDiagnostic } from "../../factory-contracts.ts"
import { given } from "./document-values.ts"
import { buildAjvFixHint } from "./schema-hints.ts"
import type { ParsedYamlDocument } from "./yaml-cst.ts"
import { decodeJsonPointer, yamlPositionAt } from "./yaml-position.ts"

export type AjvSourceContext = {
  parsed?: ParsedYamlDocument | null
  overlayParsed?: ParsedYamlDocument | null
  basePath?: readonly (string | number)[]
  line?: number
}

type Position = { line?: number; column?: number }

/** The property a schema does not know, for the two keywords that name one. */
function unknownPropertyOf(e: ErrorObject): string | undefined {
  const params = e.params as { additionalProperty?: string; unevaluatedProperty?: string }
  return params.additionalProperty || params.unevaluatedProperty
}

export function formatAjvMessage(e: ErrorObject): string {
  const property = unknownPropertyOf(e)
  const extra = property ? ` (${property})` : ""
  return `${e.instancePath || "/"} ${e.message ?? "invalid"}${extra}`
}

/** The place in a thin overlay file, only when that file itself holds the value. */
function overlayPosition(
  overlay: ParsedYamlDocument,
  holder: readonly (string | number)[],
  property: string | undefined,
): Position | undefined {
  const exact = property
    ? yamlPositionAt(overlay, [...holder, property], { strict: true })
    : undefined
  return exact ?? yamlPositionAt(overlay, holder, { strict: true })
}

function parsedPosition(
  parsed: ParsedYamlDocument,
  holder: readonly (string | number)[],
  property: string | undefined,
): Position | undefined {
  const target = property ? [...holder, property] : holder
  return yamlPositionAt(parsed, target, { strict: true }) ?? yamlPositionAt(parsed, holder)
}

function resolveAjvPosition(e: ErrorObject, source: AjvSourceContext): Position {
  const holder = [...(source.basePath ?? []), ...decodeJsonPointer(e.instancePath)]
  const property = unknownPropertyOf(e)
  // When validating an expanded overlay, prefer the exact line in the user's thin overlay file if present.
  const inOverlay = source.overlayParsed && overlayPosition(source.overlayParsed, holder, property)
  if (inOverlay) return inOverlay
  const inFile = source.parsed && parsedPosition(source.parsed, holder, property)
  return inFile ?? given({ line: source.line })
}

/** The errors of a choice (`oneOf`, `anyOf`), by the shape that raised them. */
function errorsByShape(
  choice: ErrorObject,
  errors: readonly ErrorObject[],
): Map<string, ErrorObject[]> {
  const shapes = new Map<string, ErrorObject[]>()
  for (const error of errors) {
    if (!error.schemaPath.startsWith(`${choice.schemaPath}/`)) continue
    const shape = /^\/(\d+)\//.exec(error.schemaPath.slice(choice.schemaPath.length))?.[1]
    if (shape === undefined || !error.instancePath.startsWith(choice.instancePath)) continue
    shapes.set(shape, [...(shapes.get(shape) ?? []), error])
  }
  return shapes
}

/** How many of the keys a shape names the value holds. */
function heldKeys([first]: readonly ErrorObject[]): number {
  const data = first?.data as object
  return ((first?.schema as string[] | undefined) ?? []).filter((key) => key in data).length
}

/** What a choice reports beside the shape the value comes closest to; none when it cannot tell. */
function redundantErrors(choice: ErrorObject, errors: readonly ErrorObject[]): ErrorObject[] {
  const shapes = [...errorsByShape(choice, errors).values()]
  const missesKeys = (shape: readonly ErrorObject[]) =>
    shape.every(
      ({ keyword, instancePath }) => keyword === "required" && instancePath === choice.instancePath,
    )
  // Only shapes told apart by what they require are compared; other choices keep every complaint.
  if (shapes.length < 2 || !shapes.every(missesKeys)) return []
  const [, ...others] = shapes.toSorted((a, b) => heldKeys(b) - heldKeys(a) || a.length - b.length)
  return [choice, ...others.flat()]
}

/**
 * One mistake, one error. For a value that fits none of several shapes Ajv reports every shape's
 * complaint, the choice itself and each `if`: what stays is the shape the value comes closest to.
 */
function plainErrors(errors: readonly ErrorObject[]): ErrorObject[] {
  const choices = errors.filter(({ keyword }) => keyword === "oneOf" || keyword === "anyOf")
  const conditions = errors.length > 1 ? errors.filter(({ keyword }) => keyword === "if") : []
  const dropped = new Set<ErrorObject>([
    ...conditions,
    ...choices.flatMap((choice) => redundantErrors(choice, errors)),
  ])
  return errors.filter((error) => !dropped.has(error))
}

export function schemaDiagnostics(
  errors: readonly ErrorObject[],
  at: { ref: string; code: string; file: string; source: AjvSourceContext | undefined },
): FactoryDiagnostic[] {
  return plainErrors(errors).map((error) => {
    const { line, column } = at.source ? resolveAjvPosition(error, at.source) : {}
    return {
      severity: "error",
      code: at.code,
      message: formatAjvMessage(error),
      file: at.file,
      ...(line !== undefined ? { line } : {}),
      ...(column !== undefined ? { column } : {}),
      hint: buildAjvFixHint(error, at.ref),
    }
  })
}
