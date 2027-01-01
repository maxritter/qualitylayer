// Complete factory loader & validator combining YAML 1.2 CST parsing, overlay expansion,
// Ajv 2020 OFS + x-qualitylayer validation, 43+ cross-file rules, OFS §3 scorers/benchmarks,
// and component closure resolution into `FactorySpec`.
import type { Ctx } from "../../ctx.ts"
import {
  type ComponentScope,
  FACTORIES_REPO_DIR,
  type FactoryDiagnostic,
  type FactoryDraftPayload,
  type FactorySpec,
  RESERVED_FACTORY_NAMES,
} from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { isSafeRelPath, linkProblem, type RawTreeFile, sha256Text } from "./components/digest.ts"
import {
  type ComponentReferenceSite,
  type PinnedComponentClosure,
  resolveFactoryComponentClosure,
} from "./components/expand.ts"
import { given, recordOf } from "./document-values.ts"
import { type Definition, mergeBlueprint } from "./overlay.ts"
import { draftedFolder } from "./personal.ts"
import { personalDir } from "./personal-dir.ts"
import { withoutRetiredKeys } from "./retired-keys.ts"
import { expandStages } from "./stage-shorthand.ts"
import { nameSurfaces } from "./stage-surfaces.ts"
import { readBuiltinBlueprintFiles } from "./standard.ts"
import { enrichDiagnostics } from "./validation/diagnostics.ts"
import { graphProblem } from "./validation/graph-rules.ts"
import { type ReadDefinition, readFactoryTree } from "./validation/read-tree.ts"
import { TRIGGER_CODE } from "./validation/trigger-rules.ts"
import { runFactoryValidationRules } from "./validator-rules.ts"
import { assembleFactorySpec } from "./validator-spec.ts"
import { parseYamlCst } from "./yaml-cst.ts"

export type ValidateFactoryInput = {
  id: string
  builtIn: boolean
  relDir: string | null
  rawFiles: Record<string, RawTreeFile>
  /** Links found instead of files, as paths from the checkout: none of them was read. */
  links?: readonly string[]
  /** It lies saved where it runs: a key that promises what nobody can hold is a warning, no refusal. */
  saved?: boolean
  ctx?: Ctx
  checkoutRoot?: string
  scope?: ComponentScope
}

const reservedNameProblem = (id: string): FactoryDiagnostic => ({
  severity: "error",
  code: "ql.reserved-name",
  message: `Factory folder name "${id}" is reserved (reserved: ${RESERVED_FACTORY_NAMES.join(", ")})`,
  file: "factory.yaml",
  line: 1,
  hint: `Rename the folder (reserved: ${RESERVED_FACTORY_NAMES.join(", ")}). To validate the built-in blueprint, run \`qualitylayer factory validate ql/standard\`.`,
})

const MISSING_FACTORY_YAML: FactoryDiagnostic = {
  severity: "error",
  code: "ofs.layout",
  message: "missing",
  file: "factory.yaml",
  line: 1,
  hint: "Create a valid OFS v0.2.0 factory.yaml in the factory directory.",
}

/** The components the factory names; none are resolved without a checkout to find them in. */
async function componentClosure(
  { ctx, checkoutRoot, scope, relDir }: ValidateFactoryInput,
  sites: readonly ComponentReferenceSite[],
  diagnostics: FactoryDiagnostic[],
): Promise<PinnedComponentClosure> {
  if (!ctx || !checkoutRoot || !scope || sites.length === 0) return {}
  const personal = scope.personal ?? personalDir(relDir)
  const { closure } = await resolveFactoryComponentClosure(
    ctx,
    checkoutRoot,
    personal === undefined ? scope : { ...scope, personal },
    sites,
    diagnostics,
  )
  return closure
}

/**
 * A schedule or webhook works in one repository, so the person's own factory cannot have one, unless
 * it is a round: that one is switched on in a repository and names the ones it covers.
 */
const personalTriggerProblems = ({ automations, background }: FactorySpec): FactoryDiagnostic[] =>
  (background ? [] : Object.values(automations)).map(({ automationFile }) => ({
    severity: "error",
    code: "ql.personal-trigger",
    message:
      "A schedule or webhook needs a repository's factory. This one is yours for every repository.",
    file: automationFile,
    line: 1,
    hint: `Remove it, or copy the factory to the ${FACTORIES_REPO_DIR}/ folder of the repository it should work in.`,
  }))

export type ValidatedFactory = {
  valid: boolean
  diagnostics: FactoryDiagnostic[]
  spec: FactorySpec
  /** The factory's files with those it inherits. */
  files: Record<string, RawTreeFile>
}

/** What the file says, with what it extends and every stage written out. */
function readDefinition(
  { builtIn, saved = false, rawFiles }: ValidateFactoryInput,
  diagnostics: FactoryDiagnostic[],
): ReadDefinition & Pick<Definition, "files" | "extendsRef" | "extendsRequires"> {
  const source = rawFiles["factory.yaml"]
  const parsed = source ? parseYamlCst(source.content, "factory.yaml", diagnostics) : null
  const read = recordOf(parsed?.value)
  const none = { stages: {}, suites: {} }
  if (!read) return { files: rawFiles, parsed, written: null, doc: null, parts: none }
  const report = { file: "factory.yaml", parsed, saved, out: diagnostics }
  const own = withoutRetiredKeys(read, "factory", builtIn ? undefined : report)
  const merged = mergeBlueprint(own, rawFiles, diagnostics)
  // Until version 17: a saved factory that extends was never told about a bare `off`.
  if (saved && merged.extendsRef)
    for (const each of diagnostics) if (each.code === "ql.yaml11") each.severity = "warning"
  const written = structuredClone(merged.doc)
  nameSurfaces(written)
  const { doc, parts } = expandStages(written, merged.files, diagnostics)
  return {
    ...merged,
    parsed,
    written,
    doc,
    parts: {
      stages: { ...merged.parts.stages, ...parts.stages },
      suites: { ...merged.parts.suites, ...parts.suites },
    },
  }
}

export async function validateFactoryFiles(input: ValidateFactoryInput): Promise<ValidatedFactory> {
  const links = input.links ?? []
  const diagnostics: FactoryDiagnostic[] = links.map(linkProblem)
  if (!input.builtIn && RESERVED_FACTORY_NAMES.includes(input.id))
    diagnostics.push(reservedNameProblem(input.id))

  const definition = readDefinition(input, diagnostics)
  const { files } = definition
  // A link in the place of factory.yaml is reported as the link it is.
  if (!files["factory.yaml"] && links.length === 0) diagnostics.push({ ...MISSING_FACTORY_YAML })

  const { model, preservedFiles } = readFactoryTree(
    definition,
    { saved: input.saved === true, builtIn: input.builtIn },
    diagnostics,
  )
  const { componentSites } = runFactoryValidationRules(model, diagnostics)
  // Until version 18: nobody was told that a trigger starts nothing, and the others of its file did.
  if (input.saved)
    for (const each of diagnostics) if (each.code === TRIGGER_CODE) each.severity = "warning"
  const spec = assembleFactorySpec({
    id: input.id,
    builtIn: input.builtIn,
    relDir: input.relDir,
    ...given({ extendsRef: definition.extendsRef, extendsRequires: definition.extendsRequires }),
    doc: model.factory ?? {},
    parsedDoc: model.factoryParsed,
    partOf: model.parts.stages,
    workers: model.workers,
    automations: model.automations,
    prompts: model.prompts,
    pages: model.pages,
    components: await componentClosure(input, componentSites, diagnostics),
    preservedFiles: preservedFiles.sort(byCode),
    skills: model.skills,
    diagnostics,
  })

  // A mistake already named would only be named again by what it leads to.
  const stuck = spec.valid ? graphProblem(spec) : null
  if (stuck) {
    enrichDiagnostics(model, [stuck])
    diagnostics.push(stuck)
    spec.valid = false
  }
  const triggers = personalDir(input.relDir) === undefined ? [] : personalTriggerProblems(spec)
  if (triggers.length > 0) {
    diagnostics.push(...triggers)
    spec.valid = false
  }
  return { valid: spec.valid, diagnostics, spec, files }
}

export async function validateFactoryDraftPayload(
  ctx: Ctx,
  checkoutRoot: string,
  draft: FactoryDraftPayload,
): Promise<{ valid: boolean; diagnostics: FactoryDiagnostic[]; spec?: FactorySpec }> {
  const pathDiagnostics: FactoryDiagnostic[] = []
  const isBuiltInStandard = draft.ref.factoryId === "ql/standard"
  const folder = isBuiltInStandard ? null : await draftedFolder(ctx, checkoutRoot, draft)

  // Overlay submitted draft file(s) onto the existing factory directory (or built-in ql/standard)
  // so single-file edits from Factory Studio (e.g. factory.yaml alone) validate against sibling
  // workers/*, stages/*, prompts/*, runners/*, and automations/* on disk.
  const baseFiles: Record<string, RawTreeFile> = {}
  if (isBuiltInStandard) {
    Object.assign(baseFiles, readBuiltinBlueprintFiles("standard").files)
  } else {
    Object.assign(baseFiles, folder?.files)
    pathDiagnostics.push(...(folder?.links ?? []).map(linkProblem))
  }

  const rawFiles: Record<string, RawTreeFile> = { ...baseFiles }
  for (const file of draft.files) {
    if (!isSafeRelPath(file.relPath)) {
      pathDiagnostics.push({
        severity: "error",
        code: "ql.factory.path",
        message: `Unsafe factory file path: ${file.relPath}`,
        file: file.relPath,
      })
      continue
    }
    rawFiles[file.relPath] = { content: file.content, sha256: sha256Text(file.content) }
  }
  const res = await validateFactoryFiles({
    id: draft.ref.factoryId,
    builtIn: isBuiltInStandard,
    relDir: folder?.relDir ?? null,
    rawFiles,
    ctx,
    checkoutRoot,
    scope: { projectId: draft.ref.projectId, checkoutId: draft.ref.checkoutId },
  })
  const all = [...pathDiagnostics, ...res.diagnostics]
  const valid = !all.some((d) => d.severity === "error")
  return {
    valid,
    diagnostics: all,
    spec: { ...res.spec, valid, diagnostics: all },
  }
}
