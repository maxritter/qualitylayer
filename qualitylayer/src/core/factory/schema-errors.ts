// Turns Ajv's errors into diagnostics: one per mistake, with its line in the YAML the person wrote.
import type { ErrorObject } from "ajv/dist/2020.js"
import type { FactoryDiagnostic } from "../../factory-contracts.ts"
import { given } from "./document-values.ts"
import { didYouMean } from "./near-name.ts"
import { buildAjvFixHint } from "./schema-hints.ts"
import type { ParsedYamlDocument } from "./yaml-cst.ts"
import { decodeJsonPointer, yamlPositionAt } from "./yaml-position.ts"

export type AjvSourceContext = {
  parsed?: ParsedYamlDocument | null
  basePath?: readonly (string | number)[]
  line?: number
}

type Position = { line?: number; column?: number }

/** The property a schema does not know, for the two keywords that name one. */
function unknownPropertyOf(e: ErrorObject): string | undefined {
  const params = e.params as { additionalProperty?: string; unevaluatedProperty?: string }
  return params.additionalProperty || params.unevaluatedProperty
}

type SchemaPart = { properties?: object; allOf?: readonly { $ref?: string }[] }
/** The named definitions of a schema. */
export type SchemaDefs = Readonly<Record<string, SchemaPart>>

/** The keys the schema knows at this place, those of the definitions it takes in included. */
function knownKeys({ parentSchema }: ErrorObject, defs: SchemaDefs) {
  const { properties = {}, allOf = [] } = (parentSchema ?? {}) as SchemaPart
  const taken = allOf.flatMap(({ $ref }) => defs[$ref?.replace("#/$defs/", "") ?? ""] ?? [])
  return [properties, ...taken.map((each) => each.properties ?? {})].flatMap(Object.keys)
}

/** The sentence for one mistyped word, with the word that was meant; null when none is near. */
function typoMessage(e: ErrorObject, defs: SchemaDefs): string | null {
  const property = unknownPropertyOf(e)
  const values = (e.params as { allowedValues?: readonly unknown[] }).allowedValues ?? []
  const [word, known] =
    property === undefined
      ? [e.data, values.filter((value) => typeof value === "string")]
      : [property, knownKeys(e, defs)]
  const meant = typeof word === "string" ? didYouMean(word, known) : ""
  if (meant === "") return null
  const what = property === undefined ? "no value it takes" : "no key here"
  return `${e.instancePath || "/"} "${word}" is ${what}.${meant}`
}

export function formatAjvMessage(e: ErrorObject, defs: SchemaDefs = {}): string {
  const typo = typoMessage(e, defs)
  if (typo !== null) return typo
  const property = unknownPropertyOf(e)
  const extra = property ? ` (${property})` : ""
  return `${e.instancePath || "/"} ${e.message ?? "invalid"}${extra}`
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
  const inFile = source.parsed && parsedPosition(source.parsed, holder, property)
  return inFile ?? given({ line: source.line })
}

/**
 * The errors of a choice (`oneOf`, `anyOf`), by the shape that raised them. Ajv lists them shape by shape
 * right before the choice, and an error holds the part of the schema it comes from, not its path there.
 * One from a definition that a shape takes in belongs to the same shape as the error before it.
 */
function errorsByShape(
  choice: ErrorObject,
  errors: readonly ErrorObject[],
  defs: SchemaDefs,
): Map<number, ErrorObject[]> {
  const shapes = new Map<number, ErrorObject[]>()
  const texts = (choice.schema as readonly { $ref?: string }[]).map((shape) =>
    JSON.stringify(defs[shape.$ref?.replace("#/$defs/", "") ?? ""] ?? shape),
  )
  let shape = -1
  for (const error of errors.slice(0, errors.indexOf(choice))) {
    if (!error.instancePath.startsWith(choice.instancePath)) {
      shape = -1
      continue
    }
    const from = JSON.stringify(error.parentSchema)
    const own = texts.findIndex((text, at) => at >= shape && text.includes(from))
    if (own !== -1) shape = own
    if (shape !== -1) shapes.set(shape, [...(shapes.get(shape) ?? []), error])
  }
  return shapes
}

/** How far a value is from a shape: another kind of value, then a key it lacks, then every other complaint. */
function distanceTo(choice: ErrorObject, shape: readonly ErrorObject[]): [number, number, number] {
  const here = shape.filter(({ instancePath }) => instancePath === choice.instancePath)
  const count = (keyword: string) => here.filter((error) => error.keyword === keyword).length
  // `const` names one other value; an `enum` beside it says more.
  return [count("type"), count("required") + count("const"), shape.length]
}

/** What a choice reports beside the shape the value comes closest to; none when it has no shapes. */
function redundantErrors(
  choice: ErrorObject,
  errors: readonly ErrorObject[],
  defs: SchemaDefs,
): ErrorObject[] {
  const shapes = [...errorsByShape(choice, errors, defs).values()]
  if (shapes.length < 2) return []
  const [, ...others] = shapes
    .map((shape) => ({ shape, far: distanceTo(choice, shape) }))
    .toSorted((a, b) => a.far[0] - b.far[0] || a.far[1] - b.far[1] || a.far[2] - b.far[2])
  return [choice, ...others.flatMap(({ shape }) => shape)]
}

/**
 * One mistake, one error. For a value that fits none of several shapes Ajv reports every shape's
 * complaint, the choice itself and each `if`: what stays is the shape the value comes closest to.
 */
function plainErrors(errors: readonly ErrorObject[], defs: SchemaDefs): ErrorObject[] {
  const choices = errors.filter(({ keyword }) => keyword === "oneOf" || keyword === "anyOf")
  const conditions = errors.length > 1 ? errors.filter(({ keyword }) => keyword === "if") : []
  const dropped = new Set<ErrorObject>([
    ...conditions,
    ...choices.flatMap((choice) => redundantErrors(choice, errors, defs)),
  ])
  return errors.filter((error) => !dropped.has(error))
}

export function schemaDiagnostics(
  errors: readonly ErrorObject[],
  at: {
    ref: string
    code: string
    file: string
    source: AjvSourceContext | undefined
    defs: SchemaDefs
  },
): FactoryDiagnostic[] {
  return plainErrors(errors, at.defs).map((error) => {
    const { line, column } = at.source ? resolveAjvPosition(error, at.source) : {}
    return {
      severity: "error",
      code: at.code,
      message: formatAjvMessage(error, at.defs),
      file: at.file,
      ...(line !== undefined ? { line } : {}),
      ...(column !== undefined ? { column } : {}),
      hint: buildAjvFixHint(error, at.ref),
    }
  })
}
