// Factories and components for the CLI and the server: reads, checks and pins them for the checkout they belong to.
import { realpathSync } from "node:fs"
import { join, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  ComponentRef,
  ComponentScope,
  FactoryDraftPayload,
  FactoryLaunchSelection,
  FactoryRef,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { checkoutIdOf } from "../factory-runtime/paths.ts"
import { resolveRepo } from "../paths.ts"
import { resolveSectionData } from "./component-render.ts"
import { listComponentsForCheckout, resolveComponent } from "./components/resolve.ts"
import {
  discoverFactoriesForCheckout,
  enrichComponentDescriptor,
  enrichComponentDescriptors,
  loadFactoryForCheckout,
} from "./discovery.ts"
import { pinFactoryClosureForCheckout } from "./pin.ts"
import { resolveTeammateReadiness } from "./roles.ts"
import { validateFactoryDraftPayload } from "./validator.ts"

export {
  scaffoldComponentDraft,
  scaffoldFactoryDraft,
  useComponentInFactory,
} from "./authoring.ts"
export {
  renderFallbackMarkdown,
  resolveSectionData,
} from "./component-render.ts"
export {
  readRepoFolder,
  readTreeFilesSafe,
  sha256Text,
} from "./components/digest.ts"
export { validateComponentTree } from "./components/manifest.ts"
export {
  listComponentsForCheckout,
  resolveComponent,
  validateComponentDraftFiles,
} from "./components/resolve.ts"

export {
  applyGitignoreVisibilityPatch,
  computeGitVisibility,
  discoverFactoriesForCheckout,
  enrichComponentDescriptor,
  enrichComponentDescriptors,
  loadFactoryForCheckout,
} from "./discovery.ts"
export { putFile } from "./draft.ts"
export {
  migrateConfigPure,
  migrateLegacyConfig,
  readMigrationStatus,
  rollbackLegacyConfig,
  verifyMigrationEquivalence,
} from "./migration.ts"

export { resolveTeammateReadiness } from "./roles.ts"
export {
  getSchemaText,
  listSchemaNames,
} from "./schemas.ts"
export {
  BUILTIN_BLUEPRINT_NAMES,
  type BuiltinBlueprintName,
} from "./standard.ts"
export {
  validateFactoryDraftPayload,
  validateFactoryFiles,
} from "./validator.ts"
export { parseYamlCst } from "./yaml-cst.ts"

function safeRealpath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

function matchRegisteredCheckout(live: readonly string[], checkoutId?: string): string {
  if (!checkoutId || checkoutId === "default") return live[0] as string
  const reqReal = checkoutId.startsWith("/") ? safeRealpath(checkoutId) : null
  const found = live.find((p) => {
    if (checkoutIdOf(p) === checkoutId) return true
    if (reqReal === null) return false
    return safeRealpath(p) === reqReal || resolve(p) === resolve(checkoutId)
  })
  return found ?? (live[0] as string)
}

async function resolveProjectCheckoutRoot(
  ctx: Ctx,
  projectId: string,
  checkoutId?: string,
): Promise<string | null> {
  const projectFile = join(ctx.home, "projects", projectId, "project.json")
  if (!(await ctx.fs.exists(projectFile))) return null
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(projectFile)) as { paths?: unknown }
    const paths = Array.isArray(parsed.paths)
      ? parsed.paths.filter((p): p is string => typeof p === "string")
      : []
    const live: string[] = []
    for (const p of paths) {
      if (await ctx.fs.exists(p)) live.push(p)
    }
    return live.length > 0 ? matchRegisteredCheckout(live, checkoutId) : null
  } catch {
    return null
  }
}

async function checkoutRootOf(ctx: Ctx, projectId?: string, checkoutId?: string): Promise<string> {
  // Named without a repository: a built-in factory or one of the person's own.
  if (projectId === "") return ctx.home
  if (projectId) {
    const registered = await resolveProjectCheckoutRoot(ctx, projectId, checkoutId)
    if (registered !== null) return registered
  }
  const repo = await resolveRepo(ctx)
  return repo.ok ? repo.data.root : ctx.env.cwd()
}

export const factoryEngine = {
  discoverFactories: (ctx: Ctx, checkoutRoot: string, repoId: string) =>
    discoverFactoriesForCheckout(ctx, checkoutRoot, repoId),

  loadFactory: async (ctx: Ctx, ref: FactoryRef) => {
    const checkoutRoot = await checkoutRootOf(ctx, ref.projectId, ref.checkoutId)
    return loadFactoryForCheckout(ctx, checkoutRoot, ref)
  },

  validateFactoryDraft: async (ctx: Ctx, draft: FactoryDraftPayload) => {
    const checkoutRoot = await checkoutRootOf(ctx, draft.ref.projectId, draft.ref.checkoutId)
    return validateFactoryDraftPayload(ctx, checkoutRoot, draft)
  },

  resolveReadiness: async (ctx: Ctx, selection: FactoryLaunchSelection) => {
    const { projectId, checkoutId } = selection.ref
    const checkoutRoot = await checkoutRootOf(ctx, projectId, checkoutId)
    const loaded = await loadFactoryForCheckout(ctx, checkoutRoot, selection.ref)
    return resolveTeammateReadiness(ctx, checkoutRoot, loaded.spec, loaded.rawFiles, selection)
  },

  pinFactoryClosure: async (
    ctx: Ctx,
    selection: FactoryLaunchSelection,
    trigger: ResolvedFactoryRun["trigger"],
  ) => {
    const { projectId, checkoutId } = selection.ref
    const checkoutRoot = await checkoutRootOf(ctx, projectId, checkoutId)
    return pinFactoryClosureForCheckout(ctx, checkoutRoot, selection, trigger)
  },
}

export const componentEngine = {
  listComponents: async (ctx: Ctx, checkoutRoot: string, scope: ComponentScope) => {
    const raw = await listComponentsForCheckout(ctx, checkoutRoot, scope)
    return enrichComponentDescriptors(ctx, checkoutRoot, raw)
  },

  loadComponent: async (ctx: Ctx, scope: ComponentScope, ref: ComponentRef) => {
    const checkoutRoot = await checkoutRootOf(ctx, scope.projectId, scope.checkoutId)
    const loaded = await resolveComponent(ctx, checkoutRoot, scope, ref)
    if (!loaded) throw new Error(`Component "${ref}" not found`)
    const descriptor = await enrichComponentDescriptor(
      ctx,
      checkoutRoot,
      loaded.descriptor,
      loaded.rawFiles,
    )
    return { descriptor, rawFiles: loaded.rawFiles }
  },

  resolveSectionData,
}
