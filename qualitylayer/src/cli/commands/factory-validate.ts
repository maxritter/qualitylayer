// `qualitylayer factory validate [id|path]`: one factory, or every one this checkout sees.
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { byCode } from "../../core/code-order.ts"
import { draftAsSaved } from "../../core/factory/draft.ts"
import {
  discoverFactoriesForCheckout,
  loadFactoryForCheckout,
  parseYamlCst,
  readTreeFilesSafe,
  validateFactoryFiles,
} from "../../core/factory/index.ts"
import { sharedPageProblems } from "../../core/factory/page-sources.ts"
import { findFactoryFolder, type OwnFolder, personalFolder } from "../../core/factory/personal.ts"
import { personalDir } from "../../core/factory/personal-dir.ts"
import type { Ctx, Result } from "../../ctx.ts"
import {
  FACTORIES_REPO_DIR,
  type FactoryDiagnostic,
  type FactorySpec,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import {
  badCause,
  type CheckoutScope,
  formatTable,
  positionalArgs,
  resolveScope,
  validationFailed,
} from "./factory-cli-shared.ts"
import { draftable, noDraft } from "./factory-draft-named.ts"

export const VALIDATE_USAGE =
  "qualitylayer factory validate [<ref|path>] [--json] | validate <ref> --draft   (--draft: the draft of it, before it is saved)"

/** A key that promises what nobody can hold is refused here, though a saved factory still starts with it. */
const isValid = ({ valid, diagnostics }: FactorySpec): boolean =>
  valid && !diagnostics.some(({ code }) => code === "ql.no-protection")

function isShippedStandardBlueprintPath(
  candidatePath: string,
  rawFiles: Record<string, { content: string }>,
): boolean {
  const normalized = candidatePath.replace(/\\/g, "/")
  if (normalized.includes(`/${FACTORIES_REPO_DIR}/`)) return false
  if (!/(?:^|\/)factory\/blueprints\/standard$/.test(normalized)) return false
  const manifestFile = rawFiles["component.yaml"]
  if (!manifestFile) return false
  const parsed = parseYamlCst(manifestFile.content, "component.yaml", [])
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return false
  }
  const manifest = parsed.value as Record<string, unknown>
  return manifest.kind === "blueprint" && manifest.name === "standard"
}

function toFactoryValidateResult(input: {
  label: string
  valid: boolean
  factoryId: string
  treeDigest?: string
  diagnostics: readonly FactoryDiagnostic[]
  stages: readonly string[]
  components: readonly string[]
}): Result<unknown> {
  if (!input.valid) {
    return validationFailed(
      `Factory "${input.label}" failed validation with ${input.diagnostics.length} issue(s)`,
      input.diagnostics,
    )
  }
  return {
    ok: true,
    data: {
      valid: true,
      factoryId: input.factoryId,
      ...(input.treeDigest ? { treeDigest: input.treeDigest } : {}),
      diagnostics: input.diagnostics,
      stages: input.stages,
      components: input.components,
    },
    terminalText: [
      `valid: ${input.factoryId} (${input.stages.length} stages: ${input.stages.join(" -> ")})`,
      ...(input.components.length > 0 ? [`components: ${input.components.join(", ")}`] : []),
      ...(input.diagnostics.length > 0 ? ["warnings (they do not block):"] : []),
      ...input.diagnostics.flatMap(({ file, line, code, message, hint }) => [
        `  line ${line ?? 1} [${code}] ${file}: ${message}`,
        ...(hint ? [`    fix: ${hint}`] : []),
      ]),
    ].join("\n"),
  }
}

/** A relative target names a folder under the shell's directory first, then the checkout root. */
async function resolveFactoryTargetDir(ctx: Ctx, root: string, target: string): Promise<string> {
  const asDir = (path: string) => (basename(path) === "factory.yaml" ? dirname(path) : path)
  if (isAbsolute(target)) return asDir(target)
  const fromCwd = asDir(resolve(ctx.env.cwd(), target))
  if (await ctx.fs.exists(join(fromCwd, "factory.yaml"))) return fromCwd
  return asDir(resolve(root, target))
}

/** The person's own factory a folder in the state home belongs to: its live folder, or a draft of it. */
async function personalAt(ctx: Ctx, root: string, dir: string): Promise<OwnFolder | null> {
  const inHome = relative(ctx.home, dir)
  if (inHome.startsWith("..") || isAbsolute(inHome)) return null
  const folder = personalFolder(ctx, basename(dir))
  if (dir === join(folder.root, folder.dir)) return folder
  const live = await findFactoryFolder(ctx, root, basename(dir))
  return live && personalDir(live.relDir) !== undefined ? { ...folder, dir: inHome } : null
}

function relDirOf(root: string, dir: string): string {
  const rel = relative(root, dir)
  return rel === "" || rel.startsWith("..") || isAbsolute(rel) ? dir : rel.split(sep).join("/")
}

async function validated(
  ctx: Ctx,
  scope: CheckoutScope,
  { label, spec, treeDigest }: { label: string; spec: FactorySpec; treeDigest?: string },
): Promise<Result<unknown>> {
  const pages = await sharedPageProblems(ctx, scope.root, scope, spec)
  return toFactoryValidateResult({
    label,
    valid: isValid(spec) && pages.length === 0,
    factoryId: spec.id,
    ...(treeDigest ? { treeDigest } : {}),
    diagnostics: [...spec.diagnostics, ...pages],
    stages: spec.blueprint.stageOrder,
    components: Object.keys(spec.components).sort(byCode),
  })
}

/** The draft as its save would leave the factory, as `factory plan` and `draft save` read it. */
async function validateDraft(
  ctx: Ctx,
  scope: CheckoutScope,
  ref: string | undefined,
): Promise<Result<unknown>> {
  const named = await draftable(ctx, ref, VALIDATE_USAGE)
  if (!named.ok) return named
  const { place, factory } = named.data
  const read = await draftAsSaved(ctx, place, factory)
  return read
    ? validated(ctx, scope, { label: factory, spec: read.checked.spec })
    : noDraft(factory)
}

async function validateSingleFactoryTarget(
  ctx: Ctx,
  scope: CheckoutScope,
  target: string,
): Promise<Result<unknown>> {
  const candidatePath = await resolveFactoryTargetDir(ctx, scope.root, target)
  if (await ctx.fs.exists(join(candidatePath, "factory.yaml"))) {
    const tree = await readTreeFilesSafe(ctx, candidatePath)
    const folderName = candidatePath.split(/[\\/]/).filter(Boolean).at(-1) ?? "factory"
    const isShippedStandard = isShippedStandardBlueprintPath(candidatePath, tree.files)
    const personal = await personalAt(ctx, scope.root, candidatePath)
    const { spec } = await validateFactoryFiles({
      id: isShippedStandard ? STANDARD_FACTORY_ID : folderName,
      builtIn: isShippedStandard,
      relDir: isShippedStandard ? null : (personal?.relDir ?? relDirOf(scope.root, candidatePath)),
      rawFiles: tree.files,
      ctx,
      checkoutRoot: scope.root,
      scope: {
        projectId: scope.projectId,
        checkoutId: scope.checkoutId,
        ...(personal ? { personal: personal.dir } : {}),
      },
    })
    return validated(ctx, scope, { label: folderName, spec })
  }

  try {
    const { spec, treeDigest } = await loadFactoryForCheckout(ctx, scope.root, {
      projectId: scope.projectId,
      checkoutId: scope.checkoutId,
      factoryId: target,
    })
    return await validated(ctx, scope, { label: target, spec, treeDigest })
  } catch (cause) {
    return badCause(cause)
  }
}

export async function handleValidate(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const target = positionalArgs(args, [])[0]
  if (args.includes("--draft")) return validateDraft(ctx, scope, target)
  if (target) return validateSingleFactoryTarget(ctx, scope, target)

  const discovered = await discoverFactoriesForCheckout(ctx, scope.root, scope.projectId)
  const results = []
  for (const entry of discovered.entries) {
    const loaded = await loadFactoryForCheckout(ctx, scope.root, {
      projectId: scope.projectId,
      checkoutId: scope.checkoutId,
      factoryId: entry.id,
    })
    results.push({
      id: entry.id,
      valid: isValid(loaded.spec),
      components: Object.keys(loaded.spec.components).sort(byCode),
      diagnostics: loaded.spec.diagnostics,
    })
  }
  const allValid = results.every((r) => r.valid)
  const pages = await sharedPageProblems(ctx, scope.root, scope)
  if (!allValid || pages.length > 0)
    return validationFailed(
      allValid
        ? "One or more shared pages failed validation"
        : "One or more factories failed validation",
      [...results.flatMap((r) => r.diagnostics), ...pages],
    )
  return {
    ok: true,
    data: { valid: true, checked: results.length, factories: results },
    terminalText: formatTable(
      ["ID", "STATUS", "COMPONENTS"],
      results.map((r) => [
        r.id,
        r.valid ? "valid" : "invalid",
        r.components.length > 0 ? r.components.join(", ") : "-",
      ]),
    ),
  }
}
