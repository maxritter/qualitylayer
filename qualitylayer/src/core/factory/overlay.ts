// Thin overlay resolution (`blueprint.extends: ql/standard` + `x-qualitylayer.requires: "^1"`)
// and 1-click Eject. The personal override of ql/standard lives in standard-overlay.ts.
import { type Document, isCollection, stringify as stringifyYaml } from "yaml"
import { type FactoryDiagnostic, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { satisfiesBlueprintRequires } from "./blueprint-requires.ts"
import { type RawTreeFile, sha256Text } from "./components/digest.ts"
import { isRecord, recordOrEmpty } from "./plain-record.ts"
import { dropRetiredFromOverlay } from "./retired-parameters.ts"
import {
  BUILTIN_BLUEPRINT_NAMES,
  type BuiltinBlueprintName,
  readBuiltinBlueprintFiles,
  STANDARD_BLUEPRINT_VERSION,
} from "./standard.ts"
import { editYamlPreservingCst, parseYamlCst } from "./yaml-cst.ts"

export { satisfiesBlueprintRequires } from "./blueprint-requires.ts"
export {
  readStandardOverlay,
  standardOverridePath,
  updateStandardOverlayParameters,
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

export type OverlayExpansion = {
  files: Record<string, RawTreeFile>
  extendsRef?: string
  extendsRequires?: string
}

type OverlayDoc = {
  value: Record<string, unknown>
  extendsRef: string
  requires: string | undefined
}

/** The factory's document when it extends a blueprint, or null when it stands on its own. */
function readOverlayDoc(content: string): OverlayDoc | null {
  const { value } = parseYamlCst(content, "factory.yaml", [])
  if (!isRecord(value)) return null
  const blueprint = recordOrEmpty(value.blueprint)
  if (typeof blueprint.extends !== "string" || blueprint.extends === "") return null
  const { requires } = recordOrEmpty(blueprint["x-qualitylayer"])
  return {
    value,
    extendsRef: blueprint.extends,
    requires: typeof requires === "string" ? requires : undefined,
  }
}

function builtinBlueprintOf(extendsRef: string): BuiltinBlueprintName | undefined {
  if (extendsRef === STANDARD_FACTORY_ID) return "standard"
  return BUILTIN_BLUEPRINT_NAMES.find((name) => extendsRef === `ql/blueprint/${name}`)
}

/** The built-in blueprint's files with the overlay's fields and files laid over them. */
function mergeOverBlueprint(
  name: BuiltinBlueprintName,
  overlay: Record<string, unknown>,
  rawFiles: Record<string, RawTreeFile>,
): Record<string, RawTreeFile> {
  const baseTree = readBuiltinBlueprintFiles(name)
  const baseParsed = parseYamlCst(baseTree.files["factory.yaml"]?.content ?? "", "factory.yaml", [])

  // Strip `extends` and `blueprint.x-qualitylayer` in the expanded executable representation while
  // preserving every overlay field and file override.
  const overlayDoc = structuredClone(overlay)
  if (isRecord(overlayDoc.blueprint)) {
    delete overlayDoc.blueprint.extends
    delete overlayDoc.blueprint["x-qualitylayer"]
  }
  dropRetiredFromOverlay(overlayDoc)
  const mergedDoc = deepMergeOverlay(recordOrEmpty(baseParsed.value), overlayDoc)
  const mergedYaml = stringifyYaml(mergedDoc, { version: "1.1", lineWidth: 120 })
  return {
    ...baseTree.files,
    ...rawFiles,
    "factory.yaml": { content: mergedYaml, sha256: sha256Text(mergedYaml) },
  }
}

/**
 * Expands a thin overlay factory (`blueprint.extends: ql/standard` + `x-qualitylayer.requires`)
 * against the built-in open catalog blueprint so validation and execution see the complete tree.
 */
export function expandFactoryOverlay(
  rawFiles: Record<string, RawTreeFile>,
  diagnostics: FactoryDiagnostic[],
): OverlayExpansion {
  const factoryFile = rawFiles["factory.yaml"]
  const overlay = factoryFile ? readOverlayDoc(factoryFile.content) : null
  if (!overlay) return { files: rawFiles }
  const { extendsRef, requires } = overlay

  // Explicitly catch the v2 mistake `ql/standard@^1` (OFS forbids @ on non-warp aliases).
  if (extendsRef.startsWith("ql/") && extendsRef.includes("@")) {
    diagnostics.push({
      severity: "error",
      code: "ql.extends-syntax",
      message: `Invalid blueprint.extends "${extendsRef}": OFS forbids @version on ql/* refs`,
      file: "factory.yaml",
      hint: 'Write `extends: ql/standard` with `blueprint.x-qualitylayer.requires: "^1"` instead.',
    })
    return { files: rawFiles, extendsRef }
  }

  const source = { extendsRef, ...(requires ? { extendsRequires: requires } : {}) }
  const builtinName = builtinBlueprintOf(extendsRef)
  if (!builtinName) return { files: rawFiles, ...source }

  if (requires && !satisfiesBlueprintRequires(requires, STANDARD_BLUEPRINT_VERSION)) {
    diagnostics.push({
      severity: "error",
      code: "ql.extends-requires",
      message: `blueprint.x-qualitylayer.requires "${requires}" is not satisfied by built-in ${extendsRef} (${STANDARD_BLUEPRINT_VERSION})`,
      file: "factory.yaml",
    })
  }
  return { files: mergeOverBlueprint(builtinName, overlay.value, rawFiles), ...source }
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
  const { files } = expandFactoryOverlay(input.sourceFiles, [])
  return Object.entries(files)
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
