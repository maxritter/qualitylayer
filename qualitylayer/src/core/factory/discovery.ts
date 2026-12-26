// Checkout-bound factory discovery across `.qualitylayer/factories/**` and the built-in gallery.
import { catalog } from "#factory-components"
import type { Ctx } from "../../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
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
import { computeGitVisibility } from "./git-visibility.ts"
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
    const sched = first.triggers.find((t) => t.schedule)?.schedule?.cronUtc
    return sched ? `Automation (${sched})` : `Automation (${autos.length})`
  }
  if (spec.kind === "review") return "Branch or PR review"
  return "Manual · Board · Issue"
}

async function discoverLocalFactoryEntry(
  ctx: Ctx,
  checkoutRoot: string,
  scope: { projectId: string; checkoutId: string },
  name: string,
): Promise<FactoryDiscoveryEntry | null> {
  const relDir = `${FACTORIES_REPO_DIR}/${name}`
  const tree = await readRepoFolder(ctx, checkoutRoot, relDir)
  if (!tree.files["factory.yaml"] && tree.symlinks.length === 0) return null
  const validated = await validateFactoryFiles({
    id: name,
    builtIn: false,
    relDir,
    rawFiles: tree.files,
    links: tree.symlinks,
    ctx,
    checkoutRoot,
    scope,
  })
  const closureRelPaths = Object.keys(tree.files).map((p) => `${relDir}/${p}`)
  for (const compRef of Object.keys(validated.spec.components)) {
    if (!compRef.startsWith("local/")) continue
    const compDir = `${COMPONENTS_REPO_DIR}/${compRef.slice("local/".length)}`
    const compTree = await readRepoFolder(ctx, checkoutRoot, compDir)
    for (const file of Object.keys(compTree.files)) closureRelPaths.push(`${compDir}/${file}`)
  }
  const visibility = await computeGitVisibility(ctx, checkoutRoot, closureRelPaths)
  return {
    id: name,
    name: validated.spec.name,
    ...(validated.spec.description ? { description: validated.spec.description } : {}),
    builtIn: false,
    ...(validated.spec.extendsRef ? { extendsRef: validated.spec.extendsRef } : {}),
    kind: validated.spec.kind,
    taskTypes: validated.spec.taskTypes,
    relDir,
    valid: validated.valid && !RESERVED_FACTORY_NAMES.includes(name),
    errorCount: validated.diagnostics.filter((d) => d.severity === "error").length,
    warningCount: validated.diagnostics.filter((d) => d.severity === "warning").length,
    stageCount: validated.spec.blueprint.stageOrder.length,
    stages: stageEntries(validated.spec),
    triggerSummary: summarizeTriggers(validated.spec),
    gitShareState: visibility.overall,
  }
}

/** Discovers built-in `ql/standard` and all repo-local factories under `.qualitylayer/factories/*`. */
export async function discoverFactoriesForCheckout(
  ctx: Ctx,
  checkoutRoot: string,
  repoId: string,
  includeBuiltins = true,
): Promise<{ checkoutId: string; entries: FactoryDiscoveryEntry[] }> {
  const checkoutId = checkoutIdOf(checkoutRoot)
  const scope = { projectId: repoId, checkoutId }
  const entries: FactoryDiscoveryEntry[] = []

  for (const name of includeBuiltins ? galleryNames() : []) {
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
    const preview = builtinComponentMap().get(`ql/blueprint/${name}`)?.descriptor.preview
    entries.push({
      id: `ql/${name}`,
      name: standardValidated.spec.name,
      ...(standardValidated.spec.description
        ? { description: standardValidated.spec.description }
        : {}),
      builtIn: true,
      ...(preview ? { preview } : {}),
      kind: standardValidated.spec.kind,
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
    const discovered = await discoverLocalFactoryEntry(ctx, checkoutRoot, scope, name)
    if (discovered) entries.push(discovered)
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

/** Loads one factory (built-in `ql/standard` or repo-local) with its raw files & tree digest. */
export async function loadFactoryForCheckout(
  ctx: Ctx,
  checkoutRoot: string,
  ref: FactoryRef,
): Promise<{
  spec: FactorySpec
  treeDigest: string
  rawFiles: Record<string, RawTreeFile>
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
    }
  }

  if (
    !/^[a-z0-9][a-z0-9-]{0,63}$/.test(ref.factoryId) ||
    RESERVED_FACTORY_NAMES.includes(ref.factoryId)
  )
    throw new Error(`Invalid factory id: ${ref.factoryId}`)
  const relDir = `${FACTORIES_REPO_DIR}/${ref.factoryId}`
  const tree = await readRepoFolder(ctx, checkoutRoot, relDir)
  if (!tree.files["factory.yaml"] && tree.symlinks.length === 0) {
    const shipped = galleryNames().some((name) => name === ref.factoryId)
    throw new Error(
      `Factory "${ref.factoryId}" not found at ${relDir}/factory.yaml${shipped ? `. The built-in one is ql/${ref.factoryId}` : ""}`,
    )
  }
  const validated = await validateFactoryFiles({
    id: ref.factoryId,
    builtIn: false,
    relDir,
    rawFiles: tree.files,
    links: tree.symlinks,
    ctx,
    checkoutRoot,
    scope,
  })
  return {
    spec: validated.spec,
    treeDigest: computeRecordTreeDigest(tree.files),
    rawFiles: tree.files,
  }
}
