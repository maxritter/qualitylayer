// The redacted record of the settings migration, as the browser sees it.

import { dirname } from "node:path"
import { migrationReceiptPath } from "../core/factory-runtime/paths.ts"
import { cameFrom, readManifest } from "../core/install/manifest.ts"
import type { Ctx } from "../ctx.ts"
import type { MigrationResult, MigrationStatusView } from "../factory-contracts.ts"

/** Strip raw host paths / backup file paths to produce a strictly redacted `MigrationStatusView`. */
export function redactMigrationStatus(
  result: MigrationResult | MigrationStatusView,
): MigrationStatusView {
  return {
    generation: 17,
    status: result.status,
    migratedAt: result.migratedAt,
    customOverridesCount: result.customOverridesCount,
    diffs: result.diffs,
    bannerDismissed: result.bannerDismissed,
    ...(result.error ? { error: result.error } : {}),
  }
}

export async function readMigrationReceipt(ctx: Ctx): Promise<MigrationStatusView> {
  const path = migrationReceiptPath(ctx)
  if (!(await ctx.fs.exists(path))) {
    return {
      generation: 17,
      status: "already-migrated",
      migratedAt: 0,
      customOverridesCount: 0,
      diffs: [],
      // Settings need no move, so all there is to say is that factories are new,
      // to someone who used a version before 16 here.
      bannerDismissed: cameFrom(await readManifest(ctx)) === undefined,
    }
  }
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(path)) as MigrationStatusView
    return redactMigrationStatus(parsed)
  } catch {
    return {
      generation: 17,
      status: "conflict",
      migratedAt: 0,
      customOverridesCount: 0,
      diffs: [],
      bannerDismissed: false,
      error: "Migration receipt is unreadable.",
    }
  }
}

export async function writeMigrationReceipt(
  ctx: Ctx,
  status: MigrationStatusView,
): Promise<MigrationStatusView> {
  const redacted = redactMigrationStatus(status)
  const path = migrationReceiptPath(ctx)
  await ctx.fs.mkdir(dirname(path))
  await ctx.fs.atomicWrite(path, `${JSON.stringify(redacted, null, 2)}\n`)
  return redacted
}
