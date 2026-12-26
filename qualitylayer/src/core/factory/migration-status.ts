// The record of the last settings migration, and what the App's banner says about it.
import { mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import type { MigrationResult, MigrationStatusView } from "../../factory-contracts.ts"
import { atomicWrite } from "../../file-lock.ts"
import { SETTINGS_VERSION } from "./migration-keys.ts"

const STATUS_FILE_NAME = "migration-status.json"

export async function readFileOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8")
  } catch {
    return null
  }
}

export async function writeMigrationStatusRecord(
  home: string,
  result: MigrationStatusView,
): Promise<void> {
  const dir = join(home, "factories")
  await mkdir(dir, { recursive: true })
  await atomicWrite(join(dir, STATUS_FILE_NAME), `${JSON.stringify(result, null, 2)}\n`)
}

const statusView = (
  status: MigrationStatusView["status"],
  view: Partial<MigrationStatusView> = {},
): MigrationStatusView => ({
  generation: SETTINGS_VERSION,
  status,
  migratedAt: 0,
  customOverridesCount: 0,
  diffs: [],
  bannerDismissed: false,
  ...view,
})

/** The status the last migration recorded, or null when there is none that can be read. */
async function readRecordedStatus(home: string): Promise<MigrationStatusView | null> {
  const raw = await readFileOptional(join(home, "factories", STATUS_FILE_NAME))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as MigrationResult
    return {
      generation: SETTINGS_VERSION,
      status: parsed.status,
      migratedAt: parsed.migratedAt,
      customOverridesCount: parsed.customOverridesCount,
      diffs: parsed.diffs ?? [],
      bannerDismissed: parsed.bannerDismissed === true,
      ...(parsed.error ? { error: parsed.error } : {}),
    }
  } catch {
    return null
  }
}

export async function readMigrationStatus(home: string): Promise<MigrationStatusView> {
  const recorded = await readRecordedStatus(home)
  if (recorded) return recorded
  const configText = await readFileOptional(join(home, "config.json"))
  if (!configText) return statusView("skipped-empty", { bannerDismissed: true })
  try {
    const parsed = JSON.parse(configText) as {
      defaultsVersion?: number
      factoryMigration?: { migratedAt?: number }
    }
    if (typeof parsed.defaultsVersion === "number" && parsed.defaultsVersion >= SETTINGS_VERSION) {
      return statusView("already-migrated", {
        migratedAt: parsed.factoryMigration?.migratedAt ?? 0,
      })
    }
  } catch {
    return statusView("conflict", { error: "config.json could not be parsed as JSON" })
  }
  return statusView("skipped-empty")
}

export async function dismissMigrationBanner(home: string): Promise<{ dismissed: true }> {
  const current = await readMigrationStatus(home)
  await writeMigrationStatusRecord(home, { ...current, bannerDismissed: true })
  return { dismissed: true }
}
