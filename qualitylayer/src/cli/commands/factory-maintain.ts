// `qualitylayer factory check-ignore | migrate`: whether Git sees the factory files, and moving an
// older configuration to Standard's defaults.
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { settleConfig } from "../../core/config-settle.ts"
import { DEFAULT_CONFIG } from "../../core/config-values.ts"
import {
  applyGitignoreVisibilityPatch,
  computeGitVisibility,
  loadFactoryForCheckout,
  migrateConfigPure,
  migrateLegacyConfig,
  readMigrationStatus,
  readRepoFolder,
  rollbackLegacyConfig,
  sha256Text,
  verifyMigrationEquivalence,
} from "../../core/factory/index.ts"
import { repositoryPagesOf } from "../../core/factory/page-sources.ts"
import { personalDir } from "../../core/factory/personal-dir.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
  FACTORIES_REPO_DIR,
  PAGES_REPO_DIR,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { bad, type CheckoutScope, positionalArgs, resolveScope } from "./factory-cli-shared.ts"

/** One factory's own files with the repository pages it shows; none for a built-in. */
async function factoryPaths(ctx: Ctx, scope: CheckoutScope, factoryId: string): Promise<string[]> {
  const { spec, rawFiles } = await loadFactoryForCheckout(ctx, scope.root, {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
    factoryId,
  })
  if (!spec.relDir) return []
  if (personalDir(spec.relDir) !== undefined)
    throw new Error(`${factoryId} is yours, in ${spec.relDir}/. No repository holds it.`)
  return [
    ...Object.keys(rawFiles).map((file) => `${spec.relDir}/${file}`),
    ...(await repositoryPagesOf(ctx, scope.root, spec)),
  ]
}

/** Every factory, component and page file of the checkout, or an example of each while it has none. */
async function authoredPaths(ctx: Ctx, root: string): Promise<string[]> {
  const relPaths: string[] = []
  for (const dir of [FACTORIES_REPO_DIR, COMPONENTS_REPO_DIR, PAGES_REPO_DIR]) {
    const tree = await readRepoFolder(ctx, root, dir)
    for (const file of Object.keys(tree.files)) relPaths.push(`${dir}/${file}`)
  }
  return relPaths.length > 0
    ? relPaths
    : [
        `${FACTORIES_REPO_DIR}/example/factory.yaml`,
        `${COMPONENTS_REPO_DIR}/example/component.yaml`,
      ]
}

export async function handleCheckIgnore(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const id = positionalArgs(args, [])[0]
  const applied = args.includes("--apply")
  const relPaths =
    id && id !== STANDARD_FACTORY_ID
      ? await factoryPaths(ctx, scope, id)
      : await authoredPaths(ctx, scope.root)
  if (applied) await applyGitignoreVisibilityPatch(ctx, scope.root)
  const gitVisibility = await computeGitVisibility(ctx, scope.root, relPaths)
  return ok({ applied, gitVisibility })
}

async function readLegacyConfig(ctx: Ctx): Promise<Uint8Array | null> {
  const configFile = join(ctx.home, "config.json")
  try {
    return await readFile(configFile)
  } catch {
    return (await ctx.fs.exists(configFile))
      ? Buffer.from(await ctx.fs.readFile(configFile), "utf8")
      : null
  }
}

/** `migrate --dry-run`: what the migration would write, and where it would differ from today. */
function migrationPreview(ctx: Ctx, rawBytes: Uint8Array | null): Result<unknown> {
  if (!rawBytes || rawBytes.byteLength === 0) {
    return ok({ dryRun: true, status: "skipped-empty", diffs: [] })
  }
  const parsed = JSON.parse(new TextDecoder("utf-8").decode(rawBytes)) as Record<string, unknown>
  const settled = settleConfig(DEFAULT_CONFIG, parsed)
  const migrated = migrateConfigPure(settled, DEFAULT_CONFIG, {
    sha256: sha256Text(rawBytes),
    at: new Date(ctx.clock.now()).toISOString(),
  })
  const diffs = verifyMigrationEquivalence(settled, migrated, DEFAULT_CONFIG)
  return ok({
    dryRun: true,
    valid: diffs.length === 0,
    diffs,
    overlay: migrated.overlay,
  })
}

export async function handleMigrate(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args.includes("--status")) {
    return ok(await readMigrationStatus(ctx.home))
  }
  if (args.includes("--rollback")) {
    const res = await rollbackLegacyConfig(ctx.home, ctx.clock.now())
    return res.status === "rolled-back" ? ok(res) : bad(res.error ?? "Rollback failed")
  }

  const rawBytes = await readLegacyConfig(ctx)
  if (args.includes("--dry-run")) return migrationPreview(ctx, rawBytes)
  const result = await migrateLegacyConfig({
    rawBytes,
    home: ctx.home,
    now: ctx.clock.now(),
  })
  return result.status === "conflict" ? bad(result.error ?? "Migration conflict") : ok(result)
}
