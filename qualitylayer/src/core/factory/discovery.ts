// Checkout-bound factory discovery across `.qualitylayer/factories/**` and the built-in gallery.
import { catalog } from "#factory-components"
import type { Ctx } from "../../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
  type ComponentScope,
  FACTORIES_REPO_DIR,
  type FactoryDiscoveryEntry,
  type FactoryRef,
  type FactorySpec,
  RESERVED_FACTORY_NAMES,
} from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { checkoutIdOf } from "../factory-runtime/paths.ts"
import { computeRecordTreeDigest, type RawTreeFile, readRepoFolder } from "./components/digest.ts"
import { builtinComponentMap, repoFolderNames } from "./components/resolve.ts"
import { contentDigestOf, withComponents } from "./content-digest.ts"
import { given } from "./document-values.ts"
import { computeGitVisibility } from "./git-visibility.ts"
import { near } from "./near-name.ts"
import {
  type FactoryFolder,
  findFactoryFolder,
  personalFolder,
  readFactoryFolder,
  repositoryFolder,
} from "./personal.ts"
import { personalDir } from "./personal-dir.ts"
import { type BuiltinBlueprintName, readBuiltinBlueprintFiles } from "./standard.ts"
import { validateFactoryFiles } from "./validator.ts"

export { enrichComponentDescriptor, enrichComponentDescriptors } from "./component-enrichment.ts"
export { computeGitVisibility } from "./git-visibility.ts"
export {
  applyGitignoreVisibilityPatch,
  readGitignore,
  SUGGESTED_GITIGNORE_PATCH,
  sharedGitignore,
} from "./gitignore-share.ts"

function stageEntries({ blueprint }: FactorySpec): FactoryDiscoveryEntry["stages"] {
  return blueprint.stageOrder.flatMap((stageId) => {
    const stage = blueprint.stages[stageId]
    if (!stage) return []
    const { id, displayName, icon, surface } = stage
    return [{ id, displayName, ...(icon ? { icon } : {}), surface }]
  })
}

function summarizeTriggers(spec: FactorySpec): string {
  const autos = Object.values(spec.automations)
  const first = autos[0]
  if (first) {
    const cron = first.triggers.find((t) => t.schedule)?.schedule?.cron
    return cron ? `Automation (${cron})` : `Automation (${autos.length})`
  }
  if (spec.kind === "review") return "Branch or PR review"
  return "Manual · Board · Issue"
}

const validateFolder = (
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
  id: string,
  { relDir, files, links }: FactoryFolder,
) =>
  validateFactoryFiles({
    id,
    builtIn: false,
    saved: true,
    relDir,
    rawFiles: files,
    links,
    ctx,
    checkoutRoot,
    scope,
  })

/** How far Git shares a repository's factory, with the components it uses. */
async function shareStateOf(
  ctx: Ctx,
  checkoutRoot: string,
  { relDir, files }: FactoryFolder,
  { components }: FactorySpec,
): Promise<FactoryDiscoveryEntry["gitShareState"]> {
  if (personalDir(relDir) !== undefined) return "not-a-repo"
  const closureRelPaths = Object.keys(files).map((p) => `${relDir}/${p}`)
  for (const compRef of Object.keys(components)) {
    if (!compRef.startsWith("local/")) continue
    const compDir = `${COMPONENTS_REPO_DIR}/${compRef.slice("local/".length)}`
    const compTree = await readRepoFolder(ctx, checkoutRoot, compDir)
    for (const file of Object.keys(compTree.files)) closureRelPaths.push(`${compDir}/${file}`)
  }
  return (await computeGitVisibility(ctx, checkoutRoot, closureRelPaths)).overall
}

async function ownFactoryEntry(
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
  name: string,
  folder: FactoryFolder,
): Promise<FactoryDiscoveryEntry> {
  const { spec, valid, diagnostics } = await validateFolder(ctx, checkoutRoot, scope, name, folder)
  return {
    id: name,
    name: spec.name,
    ...(spec.description ? { description: spec.description } : {}),
    builtIn: false,
    ...(personalDir(folder.relDir) === undefined ? {} : { personal: true }),
    contentDigest: contentDigestOf(folder, spec),
    ...(spec.extendsRef ? { extendsRef: spec.extendsRef } : {}),
    kind: spec.kind,
    ...(spec.background ? { background: true as const } : {}),
    taskTypes: spec.taskTypes,
    relDir: folder.relDir,
    valid: valid && !RESERVED_FACTORY_NAMES.includes(name),
    errorCount: diagnostics.filter((d) => d.severity === "error").length,
    warningCount: diagnostics.filter((d) => d.severity === "warning").length,
    stageCount: spec.blueprint.stageOrder.length,
    stages: stageEntries(spec),
    triggerSummary: summarizeTriggers(spec),
    gitShareState: await shareStateOf(ctx, checkoutRoot, folder, spec),
  }
}

/**
 * The person's own factories as this checkout sees them, apart from those whose name is `taken`
 * there. Without a repository, `checkoutRoot` is the state home.
 */
export async function discoverPersonalFactories(
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
  taken: ReadonlySet<string> = new Set(),
): Promise<FactoryDiscoveryEntry[]> {
  const entries: FactoryDiscoveryEntry[] = []
  for (const name of await repoFolderNames(ctx, ctx.home, "factories")) {
    const folder = taken.has(name) ? null : await readFactoryFolder(ctx, personalFolder(ctx, name))
    if (folder) entries.push(await ownFactoryEntry(ctx, checkoutRoot, scope, name, folder))
  }
  return entries
}

/**
 * Every factory a checkout can use: the built-in ones, the repository's own under
 * `.qualitylayer/factories/*` and the person's. With `ownOnly`, the repository's alone.
 */
export async function discoverFactoriesForCheckout(
  ctx: Ctx,
  checkoutRoot: string,
  repoId: string,
  ownOnly = false,
): Promise<{ checkoutId: string; entries: FactoryDiscoveryEntry[] }> {
  const checkoutId = checkoutIdOf(checkoutRoot)
  const scope = { projectId: repoId, checkoutId }
  const entries: FactoryDiscoveryEntry[] = []

  for (const name of ownOnly ? [] : galleryNames()) {
    const standardTree = readBuiltinBlueprintFiles(name)
    const standardValidated = await validateFactoryFiles({
      id: `ql/${name}`,
      builtIn: true,
      relDir: null,
      rawFiles: standardTree.files,
      ctx,
      checkoutRoot,
      scope,
    })
    const { preview, group } = builtinComponentMap().get(`ql/blueprint/${name}`)?.descriptor ?? {}
    entries.push({
      id: `ql/${name}`,
      name: standardValidated.spec.name,
      ...(standardValidated.spec.description
        ? { description: standardValidated.spec.description }
        : {}),
      builtIn: true,
      ...given({ preview, group }),
      kind: standardValidated.spec.kind,
      ...(standardValidated.spec.background ? { background: true as const } : {}),
      taskTypes: standardValidated.spec.taskTypes,
      relDir: null,
      valid: standardValidated.valid,
      errorCount: standardValidated.diagnostics.filter((d) => d.severity === "error").length,
      warningCount: standardValidated.diagnostics.filter((d) => d.severity === "warning").length,
      stageCount: standardValidated.spec.blueprint.stageOrder.length,
      stages: stageEntries(standardValidated.spec),
      triggerSummary: summarizeTriggers(standardValidated.spec),
      gitShareState: "committed",
    })
  }
  for (const name of await repoFolderNames(ctx, checkoutRoot, FACTORIES_REPO_DIR)) {
    const folder = await readFactoryFolder(ctx, repositoryFolder(checkoutRoot, name))
    if (folder) entries.push(await ownFactoryEntry(ctx, checkoutRoot, scope, name, folder))
  }
  if (!ownOnly) {
    const taken = new Set(entries.map(({ id }) => id))
    entries.push(...(await discoverPersonalFactories(ctx, checkoutRoot, scope, taken)))
  }

  return { checkoutId, entries }
}

export function canonicalFactoryId(id: string) {
  return id.replace(/^local\//, "").replace(/^ql\/blueprint\//, "ql/")
}

/** Standard leads every list of built-in blueprints; the others follow by name. */
export function standardFirst(a: string, b: string): number {
  if (a === "standard") return -1
  return b === "standard" ? 1 : byCode(a, b)
}

export function galleryNames(): BuiltinBlueprintName[] {
  return catalog.files
    .flatMap((file) => {
      const name = /^blueprints\/([^/]+)\/factory\.yaml$/.exec(file.path)?.[1]
      return name ? [name as BuiltinBlueprintName] : []
    })
    .sort(standardFirst)
}

/** What is said of a name no factory here has, with the one that was probably meant. */
export async function unknownFactory(ctx: Ctx, checkoutRoot: string, id: string): Promise<string> {
  const own = [
    ...(await repoFolderNames(ctx, checkoutRoot, FACTORIES_REPO_DIR)),
    ...(await repoFolderNames(ctx, ctx.home, "factories")),
  ]
  const shipped = new Map(galleryNames().map((name) => [String(name), `ql/${name}`]))
  const meant = near(id.replace(/^ql\//, ""), [...own, ...shipped.keys()], 2)
  const hint = meant ? ` Did you mean "${own.includes(meant) ? meant : shipped.get(meant)}"?` : ""
  return `No factory is called ${id}.${hint} \`qualitylayer factory list\` shows them.`
}

/** Loads one factory (built-in, the repository's or the person's) with its raw files & tree digest. */
export async function loadFactoryForCheckout(
  ctx: Ctx,
  checkoutRoot: string,
  ref: FactoryRef,
): Promise<{
  spec: FactorySpec
  treeDigest: string
  rawFiles: Record<string, RawTreeFile>
  /** Those, and what it inherits from the built-in it extends. */
  files: Record<string, RawTreeFile>
}> {
  ref = { ...ref, factoryId: canonicalFactoryId(ref.factoryId) }
  const scope = { projectId: ref.projectId, checkoutId: ref.checkoutId }

  const builtin = galleryNames().find((name) => ref.factoryId === `ql/${name}`)
  if (builtin) {
    const standardTree = readBuiltinBlueprintFiles(builtin)
    const validated = await validateFactoryFiles({
      id: ref.factoryId,
      builtIn: true,
      relDir: null,
      rawFiles: standardTree.files,
      ctx,
      checkoutRoot,
      scope,
    })
    return {
      spec: validated.spec,
      treeDigest: standardTree.treeDigest,
      rawFiles: standardTree.files,
      files: validated.files,
    }
  }

  const folder =
    /^[a-z0-9][a-z0-9-]{0,63}$/.test(ref.factoryId) &&
    !RESERVED_FACTORY_NAMES.includes(ref.factoryId)
      ? await findFactoryFolder(ctx, checkoutRoot, ref.factoryId)
      : null
  if (!folder) throw new Error(await unknownFactory(ctx, checkoutRoot, ref.factoryId))
  const { spec, files } = await validateFolder(ctx, checkoutRoot, scope, ref.factoryId, folder)
  const treeDigest = withComponents(computeRecordTreeDigest(folder.files), spec.components)
  return { spec, treeDigest, rawFiles: folder.files, files }
}
