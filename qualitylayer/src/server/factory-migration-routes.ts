// `/api/factories/migration*`: the settings migration's banner, its dismissal and its retry.

import { join } from "node:path"
import { factoryEngine } from "../core/factory/index.ts"
import { forbiddenWatchOnly, okJson } from "./factory-helpers.ts"
import {
  readMigrationReceipt,
  redactMigrationStatus,
  writeMigrationReceipt,
} from "./factory-migration-receipt.ts"
import type { FactoryRouteDeps } from "./factory-routes.ts"

export async function handleMigrationGet(deps: FactoryRouteDeps): Promise<Response> {
  const migration = await readMigrationReceipt(deps.ctx)
  // Someone who only watches cannot put a notice away, so none is shown to them.
  return okJson({ migration: deps.mayChange ? migration : { ...migration, bannerDismissed: true } })
}

export async function handleMigrationDismiss(deps: FactoryRouteDeps): Promise<Response> {
  if (!deps.mayChange) return forbiddenWatchOnly()
  const current = await readMigrationReceipt(deps.ctx)
  await writeMigrationReceipt(deps.ctx, { ...current, bannerDismissed: true })
  return okJson({ dismissed: true })
}

export async function handleMigrationRetry(deps: FactoryRouteDeps): Promise<Response> {
  if (!deps.mayChange) return forbiddenWatchOnly()
  const engine = deps.engine ?? factoryEngine
  const configPath = join(deps.ctx.home, "config.json")
  let rawBytes: Uint8Array | null = null
  if (await deps.ctx.fs.exists(configPath)) {
    const read = deps.ctx.fs.readBytes
      ? await deps.ctx.fs.readBytes(configPath)
      : new TextEncoder().encode(await deps.ctx.fs.readFile(configPath))
    rawBytes = read
  }
  const result = await engine.migrateLegacyConfig({
    rawBytes,
    home: deps.ctx.home,
    now: deps.ctx.clock.now(),
  })
  const saved = await writeMigrationReceipt(deps.ctx, redactMigrationStatus(result))
  return okJson({ migration: saved })
}
