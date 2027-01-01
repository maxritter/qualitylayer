// The schema of factory.yaml: its Open Factory Spec fields and every x-qualitylayer block in it.
import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { EXT, type Fields } from "../document-values.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import { validateOfsSchema, validateQlDef } from "../schemas.ts"
import { decodeJsonPointer } from "../yaml-position.ts"
import { addDiag } from "./diagnostics.ts"
import { edgesOf, type FlatScope, type LoadedFactoryTree } from "./tree.ts"

type Place = { path: string; segments: readonly (string | number)[] }

const inside = (place: Place, ...segments: readonly (string | number)[]): Place => ({
  path: [place.path, ...segments].join("/"),
  segments: [...place.segments, ...segments],
})

type FactoryYamlCheck = {
  model: LoadedFactoryTree
  out: FactoryDiagnostic[]
  /** Whether factory.yaml has an x-qualitylayer block of its own. */
  isQualityLayer: boolean
  /** The places where an x-qualitylayer block is read. */
  readAt: Set<string>
}

const sourceAt = (model: LoadedFactoryTree, { segments }: Place) => ({
  parsed: model.factoryParsed,
  basePath: segments,
})

/** Checks the block a mapping holds; false when it holds none. */
function checkExtension(
  { model, out, readAt }: FactoryYamlCheck,
  def: string,
  holder: unknown,
  place: Place,
): boolean {
  const block = recordOrEmpty(holder)[EXT]
  if (block === undefined) return false
  const at = inside(place, EXT)
  readAt.add(at.path)
  validateQlDef(def, block, `factory.yaml#${at.path}`, out, sourceAt(model, at))
  return true
}

/** The same check for a block QualityLayer needs. A plain OFS factory gets one message, not one here. */
function requireExtension(
  check: FactoryYamlCheck,
  def: string,
  holder: unknown,
  place: Place,
  missing: { code: string; message: string },
): void {
  if (checkExtension(check, def, holder, place) || !check.isQualityLayer) return
  addDiag(check.out, missing.code, `factory.yaml#${place.path}`, missing.message)
}

function checkEdges(check: FactoryYamlCheck, to: unknown, place: Place): void {
  for (const [at, edge] of edgesOf(to).entries())
    checkExtension(check, "edge", edge, inside(place, at))
}

function checkStage(check: FactoryYamlCheck, stage: Fields, place: Place): void {
  requireExtension(check, "stage", stage, place, {
    code: "ql.surface",
    message: "no x-qualitylayer.surface",
  })
  for (const [name, gate] of Object.entries(recordOrEmpty(stage.gates))) {
    requireExtension(check, "gate", gate, inside(place, "gates", name), {
      code: "ql.gate-kind",
      message: "no x-qualitylayer.kind",
    })
  }
  checkEdges(check, stage.to, inside(place, "to"))
  // A stage inside a stage is refused as a whole (stage-rules.ts).
  for (const path of extensionPaths(stage.stages, `${place.path}/stages`)) check.readAt.add(path)
}

/** Returns the places where an x-qualitylayer block is read. */
export function checkFactoryYaml(
  model: LoadedFactoryTree,
  doc: Fields,
  scope: FlatScope | null,
  out: FactoryDiagnostic[],
): ReadonlySet<string> {
  const top: Place = { path: "", segments: [] }
  const isQualityLayer = doc[EXT] !== undefined
  const check: FactoryYamlCheck = { model, out, isQualityLayer, readAt: new Set() }
  validateOfsSchema("factory.schema.json", doc, "factory.yaml", out, sourceAt(model, top))
  if (!checkExtension(check, "factoryRoot", doc, top)) {
    addDiag(
      out,
      "ql.profile",
      "factory.yaml",
      "no x-qualitylayer block: readable as OFS, not runnable as a QualityLayer factory",
    )
  }
  checkExtension(check, "blueprintExt", doc.blueprint, inside(top, "blueprint"))
  if (scope !== null) {
    const place: Place = { path: scope.path, segments: decodeJsonPointer(scope.path) }
    checkEdges(check, scope.start?.to, inside(place, "start", "to"))
    for (const [key, stage] of Object.entries(scope.stages))
      checkStage(check, stage, inside(place, "stages", key))
  }
  return check.readAt
}

function extensionPaths(value: unknown, path = "", out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const [at, item] of value.entries()) extensionPaths(item, `${path}/${at}`, out)
  } else if (isRecord(value)) {
    for (const [key, inner] of Object.entries(value)) {
      if (key === EXT) out.push(`${path}/${EXT}`)
      else extensionPaths(inner, `${path}/${key}`, out)
    }
  }
  return out
}

/** Reports every x-qualitylayer block at a place where nothing reads it. */
export function checkExtensionPlaces(
  doc: Fields,
  readAt: ReadonlySet<string>,
  out: FactoryDiagnostic[],
): void {
  for (const path of extensionPaths(doc)) {
    if (readAt.has(path)) continue
    addDiag(out, "ql.location", `factory.yaml#${path}`, "x-qualitylayer is not read at this place")
  }
}
