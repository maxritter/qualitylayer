// Thin overlay resolution (`blueprint.extends: ql/standard` + `x-qualitylayer.requires: "^1"`)
// and 1-click Eject. The personal override of ql/standard lives in standard-overlay.ts.
import { type Document, isCollection, stringify as stringifyYaml } from "yaml"
import { type FactoryDiagnostic, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { satisfiesBlueprintRequires } from "./blueprint-requires.ts"
import type { RawTreeFile } from "./components/digest.ts"
import type { Fields } from "./document-values.ts"
import { isRecord, recordOrEmpty } from "./plain-record.ts"
import { withoutRetiredKeys } from "./retired-keys.ts"
import { dropRetiredFromOverlay } from "./retired-parameters.ts"
import type { StageParts } from "./stage-checks.ts"
import { expandStages, hasShorthand } from "./stage-shorthand.ts"
import { nameSurfaces } from "./stage-surfaces.ts"
import {
  BUILTIN_BLUEPRINT_NAMES,
  type BuiltinBlueprintName,
  readBuiltinBlueprintFiles,
  STANDARD_BLUEPRINT_VERSION,
} from "./standard.ts"
import { editYamlPreservingCst, parseYamlCst } from "./yaml-cst.ts"

export {
  readStandardOverlay,
  standardOverridePath,
  writeStandardOverlay,
} from "./standard-overlay.ts"

function deepMergeOverlay(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = structuredClone(base)
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (isRecord(value) && isRecord(out[key])) {
      out[key] = deepMergeOverlay(out[key], value)
    } else {
      out[key] = structuredClone(value)
    }
  }
  return out
}

/** A factory with everything it builds on: one document, and the files that belong to it. */
export type Definition = {
  doc: Fields
  files: Record<string, RawTreeFile>
  /** What a built-in's own short form stands for here. */
  parts: StageParts
  extendsRef?: string
  extendsRequires?: string
}

function builtinBlueprintOf(extendsRef: string): BuiltinBlueprintName | undefined {
  if (extendsRef === STANDARD_FACTORY_ID) return "standard"
  return BUILTIN_BLUEPRINT_NAMES.find((name) => extendsRef === `ql/blueprint/${name}`)
}

/** The built-in blueprint's document and files with the factory's own laid over them. */
function mergeOverBlueprint(
  name: BuiltinBlueprintName,
  own: Fields,
  rawFiles: Record<string, RawTreeFile>,
): Definition {
  const { files } = readBuiltinBlueprintFiles(name)
  const parsed = parseYamlCst(files["factory.yaml"]?.content ?? "", "factory.yaml", [])
  const shipped = withoutRetiredKeys(recordOrEmpty(parsed.value), "factory")
  nameSurfaces(shipped)
  // A factory that does not use the short form itself may change the stages a built-in's stands for.
  const base = hasShorthand(own)
    ? { doc: shipped, parts: { stages: {}, suites: {} } }
    : expandStages(shipped, { ...files, ...rawFiles }, [])

  // Without `extends` and `blueprint.x-qualitylayer`: the document stands on its own from here.
  const overlay = structuredClone(own)
  if (isRecord(overlay.blueprint)) {
    delete overlay.blueprint.extends
    delete overlay.blueprint["x-qualitylayer"]
  }
  dropRetiredFromOverlay(overlay, rawFiles)
  return {
    doc: deepMergeOverlay(base.doc, overlay),
    files: { ...files, ...rawFiles },
    parts: base.parts,
  }
}

/** The factory with the built-in it extends, so that checking and running see all of it. */
export function mergeBlueprint(
  own: Fields,
  rawFiles: Record<string, RawTreeFile>,
  diagnostics: FactoryDiagnostic[],
): Definition {
  const alone: Definition = { doc: own, files: rawFiles, parts: { stages: {}, suites: {} } }
  const blueprint = recordOrEmpty(own.blueprint)
  const extendsRef = blueprint.extends
  if (typeof extendsRef !== "string" || extendsRef === "") return alone
  const { requires } = recordOrEmpty(blueprint["x-qualitylayer"])

  // Explicitly catch the v2 mistake `ql/standard@^1` (OFS forbids @ on non-warp aliases).
  if (extendsRef.startsWith("ql/") && extendsRef.includes("@")) {
    diagnostics.push({
      severity: "error",
      code: "ql.extends-syntax",
      message: `Invalid blueprint.extends "${extendsRef}": OFS forbids @version on ql/* refs`,
      file: "factory.yaml",
      hint: 'Write `extends: ql/standard` with `blueprint.x-qualitylayer.requires: "^1"` instead.',
    })
    return { ...alone, extendsRef }
  }

  const source = {
    extendsRef,
    ...(typeof requires === "string" ? { extendsRequires: requires } : {}),
  }
  const builtinName = builtinBlueprintOf(extendsRef)
  if (!builtinName) return { ...alone, ...source }

  if (
    typeof requires === "string" &&
    !satisfiesBlueprintRequires(requires, STANDARD_BLUEPRINT_VERSION)
  ) {
    diagnostics.push({
      severity: "error",
      code: "ql.extends-requires",
      message: `blueprint.x-qualitylayer.requires "${requires}" is not satisfied by built-in ${extendsRef} (${STANDARD_BLUEPRINT_VERSION})`,
      file: "factory.yaml",
    })
  }
  return { ...mergeOverBlueprint(builtinName, own, rawFiles), ...source }
}

type EjectNaming = { displayName?: string; repoOwner?: string; repoName?: string }

/** The factory's own name and repository, with nothing left that ties it to a blueprint. */
function detachFromBlueprint(doc: Document, naming: EjectNaming): void {
  if (naming.displayName) doc.set("name", naming.displayName)
  if (naming.repoOwner && naming.repoName) {
    doc.set("repositories", [{ owner: naming.repoOwner, name: naming.repoName }])
  }
  const blueprint = doc.get("blueprint", true)
  if (isCollection(blueprint)) {
    blueprint.delete("extends")
    blueprint.delete("x-qualitylayer")
  }
}

/** The comment lines a factory.yaml opens with. */
const openingComment = (content: string): string => /^(?:#.*\n)*/.exec(content)?.[0] ?? ""

/** A built-in's opening comment is about the built-in; its copy says what it is instead. */
function withCopyHeader(content: string): string {
  const [, ref = "", name] = /^# (ql\/(?:blueprint\/)?([\w-]+)): /.exec(content) ?? []
  const source = BUILTIN_BLUEPRINT_NAMES.find((each) => each === name)
  if (!source) return content
  const builtin = readBuiltinBlueprintFiles(source).files["factory.yaml"]?.content ?? ""
  const opening = openingComment(builtin)
  if (!content.startsWith(opening)) return content
  return [
    `# A full copy of ${ref}, yours to change. Later updates to ${ref} do not reach it.`,
    "# Open Factory Spec 0.2.0. Everything QualityLayer-specific sits under x-qualitylayer (profile 1).",
    content.slice(opening.length),
  ].join("\n")
}

/**
 * 1-click Eject: materializes `ql/standard` (or an expanded overlay factory) into completely
 * self-contained, portable `.qualitylayer/factories/<name>/` files with zero commercial headers.
 */
export function buildEjectedFactoryFiles(
  input: { sourceFiles: Record<string, RawTreeFile>; targetName: string } & EjectNaming,
): ReadonlyArray<{ relPath: string; content: string }> {
  const source = input.sourceFiles["factory.yaml"]?.content ?? ""
  const own = recordOrEmpty(parseYamlCst(source, "factory.yaml", []).value)
  const { doc, files, extendsRef } = mergeBlueprint(
    withoutRetiredKeys(own, "factory"),
    input.sourceFiles,
    [],
  )
  const text =
    extendsRef && doc !== own ? stringifyYaml(doc, { version: "1.1", lineWidth: 120 }) : source
  return Object.entries({ ...files, "factory.yaml": { content: text } })
    .filter(([relPath]) => relPath !== "component.yaml")
    .map(([relPath, file]) => ({
      relPath,
      content:
        relPath === "factory.yaml"
          ? withCopyHeader(
              editYamlPreservingCst(file.content, (doc) => detachFromBlueprint(doc, input)),
            )
          : file.content,
    }))
    .sort((a, b) => byCode(a.relPath, b.relPath))
}
