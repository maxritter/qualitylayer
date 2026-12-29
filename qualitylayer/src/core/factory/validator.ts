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
import { given } from "./document-values.ts"
import { automaticCycle } from "./graph.ts"
import { expandFactoryOverlay } from "./overlay.ts"
import { draftedFolder } from "./personal.ts"
import { personalDir } from "./personal-dir.ts"
import { readBuiltinBlueprintFiles } from "./standard.ts"
import { readFactoryTree } from "./validation/read-tree.ts"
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

export async function validateFactoryFiles(
  input: ValidateFactoryInput,
): Promise<{ valid: boolean; diagnostics: FactoryDiagnostic[]; spec: FactorySpec }> {
  const links = input.links ?? []
  const diagnostics: FactoryDiagnostic[] = links.map(linkProblem)
  if (!input.builtIn && RESERVED_FACTORY_NAMES.includes(input.id))
    diagnostics.push(reservedNameProblem(input.id))

  // Expand thin overlay (`blueprint.extends: ql/standard` + `x-qualitylayer.requires`) if present.
  const { files, extendsRef, extendsRequires } = expandFactoryOverlay(input.rawFiles, diagnostics)
  const thinOverlay = extendsRef ? input.rawFiles["factory.yaml"] : undefined
  const overlayParsed = thinOverlay ? parseYamlCst(thinOverlay.content, "factory.yaml", []) : null
  // A link in the place of factory.yaml is reported as the link it is.
  if (!files["factory.yaml"] && links.length === 0) diagnostics.push({ ...MISSING_FACTORY_YAML })

  const { model, preservedFiles } = readFactoryTree(files, overlayParsed, diagnostics)
  const { componentSites } = runFactoryValidationRules(model, diagnostics)
  const spec = assembleFactorySpec({
    id: input.id,
    builtIn: input.builtIn,
    relDir: input.relDir,
    ...given({ extendsRef, extendsRequires }),
    doc: model.factory ?? {},
    parsedDoc: model.factoryParsed,
    workers: model.workers,
    automations: model.automations,
    prompts: model.prompts,
    pages: model.pages,
    components: await componentClosure(input, componentSites, diagnostics),
    preservedFiles: preservedFiles.sort(byCode),
    diagnostics,
  })

  const cycle = automaticCycle(spec.blueprint)
  if (cycle) {
    diagnostics.push({ severity: "error", code: "ql.loop", file: "factory.yaml", message: cycle })
    spec.valid = false
  }
  const triggers = personalDir(input.relDir) === undefined ? [] : personalTriggerProblems(spec)
  if (triggers.length > 0) {
    diagnostics.push(...triggers)
    spec.valid = false
  }
  return { valid: spec.valid, diagnostics, spec }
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
