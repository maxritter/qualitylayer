// Node/CLI Factory & Component Engine entry point implementing frozen `FactoryEnginePort`
// and `ComponentEnginePort` (WS1 engine-core).
import { realpathSync } from "node:fs"
import { join, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { checkoutIdOf } from "../factory-runtime/paths.ts"
import { resolveRepo } from "../paths.ts"
import { scaffoldComponentDraft, scaffoldFactoryDraft, useComponentInFactory } from "./authoring.ts"
import { resolveSectionData } from "./component-render.ts"
import {
  listComponentsForCheckout,
  resolveComponent,
  validateComponentDraftFiles,
} from "./components/resolve.ts"
import { readCheckOutput } from "./components/result.ts"
import {
  discoverFactoriesForCheckout,
  enrichComponentDescriptor,
  enrichComponentDescriptors,
  loadFactoryForCheckout,
} from "./discovery.ts"
import { migrateLegacyConfig } from "./migration.ts"
import { pinFactoryClosureForCheckout } from "./pin.ts"
import { resolvePlanLayout } from "./plan-sections.ts"
import type { ComponentEnginePort, FactoryEnginePort } from "./ports.ts"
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

export type { ComponentEnginePort, FactoryEnginePort } from "./ports.ts"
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

export const factoryEngine: FactoryEnginePort = {
  discoverFactories: (ctx, checkoutRoot, repoId) =>
    discoverFactoriesForCheckout(ctx, checkoutRoot, repoId),

  loadFactory: async (ctx, ref) => {
    const checkoutRoot = await checkoutRootOf(ctx, ref.projectId, ref.checkoutId)
    return loadFactoryForCheckout(ctx, checkoutRoot, ref)
  },

  validateFactoryDraft: async (ctx, draft) => {
    const checkoutRoot = await checkoutRootOf(ctx, draft.ref.projectId, draft.ref.checkoutId)
    return validateFactoryDraftPayload(ctx, checkoutRoot, draft)
  },

  resolveReadiness: async (ctx, selection) => {
    const checkoutRoot = await checkoutRootOf(
      ctx,
      selection.ref.projectId,
      selection.ref.checkoutId,
    )
    const loaded = await loadFactoryForCheckout(ctx, checkoutRoot, selection.ref)
    return resolveTeammateReadiness(ctx, checkoutRoot, loaded.spec, loaded.rawFiles, selection)
  },

  resolvePlanLayout,

  pinFactoryClosure: async (ctx, selection, trigger) => {
    const checkoutRoot = await checkoutRootOf(
      ctx,
      selection.ref.projectId,
      selection.ref.checkoutId,
    )
    return pinFactoryClosureForCheckout(ctx, checkoutRoot, selection, trigger)
  },

  migrateLegacyConfig,

  scaffoldFactory: async (ctx, input) => {
    const checkoutRoot = await checkoutRootOf(ctx, input.ref.projectId, input.ref.checkoutId)
    return scaffoldFactoryDraft(ctx, checkoutRoot, input)
  },
}

export const componentEngine: ComponentEnginePort = {
  listComponents: async (ctx, checkoutRoot, scope) => {
    const raw = await listComponentsForCheckout(ctx, checkoutRoot, scope)
    return enrichComponentDescriptors(ctx, checkoutRoot, raw)
  },

  loadComponent: async (ctx, scope, ref) => {
    const checkoutRoot = await checkoutRootOf(ctx, scope.projectId, scope.checkoutId)
    const loaded = await resolveComponent(ctx, checkoutRoot, scope, ref)
    if (!loaded) throw new Error(`Component "${ref}" not found`)
    const descriptor = await enrichComponentDescriptor(
      ctx,
      checkoutRoot,
      loaded.descriptor,
      loaded.rawFiles,
    )
    return {
      descriptor,
      treeDigest: descriptor.digest,
      rawFiles: loaded.rawFiles,
    }
  },

  validateComponentDraft: async (_ctx, draft) => validateComponentDraftFiles(draft),

  scaffoldComponent: async (ctx, input) => {
    const checkoutRoot = await checkoutRootOf(ctx, input.scope.projectId, input.scope.checkoutId)
    return scaffoldComponentDraft(ctx, checkoutRoot, input)
  },

  useComponent: async (ctx, input) => {
    const checkoutRoot = await checkoutRootOf(ctx, input.ref.projectId, input.ref.checkoutId)
    return useComponentInFactory(ctx, checkoutRoot, input)
  },

  readCheckOutput,

  resolveSectionData,
}
