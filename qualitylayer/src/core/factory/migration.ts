// Crash-safe, lossless `config.json` migration (v16 -> v17 + v15 shadow + standard.override.yaml).
// Acquires `config.lock` before any auto-write, preserves exact raw bytes in `config.pre-factories.json`,
// verifies behavioral, round-trip & next-edit equivalence across all 9 dimensions, and supports clean rollback.
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { stringify as stringifyYaml } from "yaml"
import type { FactoryDiagnostic, MigrationResult } from "../../factory-contracts.ts"
import { atomicWrite, withFileLock } from "../../file-lock.ts"
import { isNativeAgent } from "../agents/ids.ts"
import { askedNothing, withPermissionChoice, withTodaysPermissions } from "../config-permission.ts"
import { settleConfig } from "../config-settle.ts"
import { type Config, DEFAULT_CONFIG } from "../config-values.ts"
import { secondOpinionModeOf } from "../review-modes.ts"
import { sha256Text } from "./components/digest.ts"
import { verifyMigrationEquivalence } from "./migration-equivalence.ts"
import { BACKUP_FILE_NAME, OVERLAY_FILE_NAME, SETTINGS_VERSION } from "./migration-keys.ts"
import {
  readFileOptional,
  readMigrationStatus,
  writeMigrationStatusRecord,
} from "./migration-status.ts"
import { type MigratedConfig, migrateConfigPure } from "./migration-transform.ts"
import { errorText, isRecord } from "./plain-record.ts"
import { validateQlDef } from "./schemas.ts"
import type { StandardOverlayDoc } from "./standard-overlay.ts"

export { verifyMigrationEquivalence } from "./migration-equivalence.ts"
export {
  BACKUP_FILE_NAME,
  MIGRATION_KEY_MAP,
  OVERLAY_FILE_NAME,
  RETIRED_CONFIG_KEYS,
  SETTINGS_VERSION,
} from "./migration-keys.ts"
export { dismissMigrationBanner, readMigrationStatus } from "./migration-status.ts"
export { migrateConfigPure, restoreConfigPure } from "./migration-transform.ts"

export function isCustomOverlay(overlay: StandardOverlayDoc): boolean {
  return overlay.reviews !== undefined || overlay.bindings !== undefined
}

function countCustomOverrides(overlay: StandardOverlayDoc): number {
  const parameters = overlay.parameters ?? {}
  const defaults: Record<string, unknown> = {
    approvalCadence: DEFAULT_CONFIG.gateMode,
    planHandover: DEFAULT_CONFIG.planHandover,
    independentReview: DEFAULT_CONFIG.independentReview.mode,
    designReview: DEFAULT_CONFIG.designReview,
    secondOpinion: secondOpinionModeOf(DEFAULT_CONFIG),
    securityScans: DEFAULT_CONFIG.securityScans.mode,
    pullRequestWatch: DEFAULT_CONFIG.pullRequests.watch,
  }
  const changed = Object.entries(defaults).filter(
    ([key, value]) => parameters[key] !== undefined && parameters[key] !== value,
  )
  const { points = {}, pairing = {} } = overlay.reviews?.["second-opinion"] ?? {}
  const overrides = [points, pairing, ...Object.values(overlay.bindings ?? {})]
  return overrides.reduce((count, kept) => count + Object.keys(kept).length, changed.length)
}

const CHOSEN_POINTS: readonly unknown[] = ["risky", "always"]

/** A second opinion set up before it had its own switch counts as switched on. */
function choseSecondOpinion(second: Record<string, unknown>): boolean {
  if ("enabled" in second) return false
  if (second.agent === "auto" || isNativeAgent(second.agent)) return true
  return CHOSEN_POINTS.includes(second.plan) || CHOSEN_POINTS.includes(second.change)
}

function normalizeLegacyBeforeSettle(parsed: Record<string, unknown>): Record<string, unknown> {
  const saved = !("answerPlaceChosen" in parsed)
    ? { ...parsed, answerPlaceChosen: parsed.answers === "terminal" }
    : parsed
  const second = saved.secondOpinion
  if (!isRecord(second)) return saved
  return {
    ...saved,
    secondOpinion: { ...second, ...(choseSecondOpinion(second) ? { enabled: true } : {}) },
  }
}

type Outcome = Partial<Omit<MigrationResult, "generation" | "status" | "migratedAt">>

function migrationResult(
  status: MigrationResult["status"],
  now: number,
  outcome: Outcome,
): MigrationResult {
  return {
    generation: SETTINGS_VERSION,
    status,
    migratedAt: now,
    customOverridesCount: outcome.customOverridesCount ?? 0,
    diffs: outcome.diffs ?? [],
    bannerDismissed: outcome.bannerDismissed ?? false,
    ...(outcome.error === undefined ? {} : { error: outcome.error }),
    backupFileName: outcome.backupFileName ?? null,
    overlayFileName: outcome.overlayFileName ?? null,
    sourceSha256: outcome.sourceSha256 ?? null,
  }
}

/** Records the outcome for the App's banner and the next start, then returns it. */
async function recorded(home: string, result: MigrationResult): Promise<MigrationResult> {
  await writeMigrationStatusRecord(home, result)
  return result
}

function parseConfigText(text: string): { value: unknown } | { error: string } {
  try {
    return { value: JSON.parse(text) as unknown }
  } catch (cause) {
    return { error: `Could not parse config.json: ${errorText(cause)}` }
  }
}

/** The migration that already ran, or null when the config or its overlay says it has not. */
async function earlierMigration(
  home: string,
  config: Record<string, unknown>,
  sourceSha256: string,
): Promise<MigrationResult | null> {
  const { defaultsVersion } = config
  if (typeof defaultsVersion !== "number" || defaultsVersion < SETTINGS_VERSION) return null
  if ((await readFileOptional(join(home, "factories", OVERLAY_FILE_NAME))) === null) return null
  const existingStatus = await readMigrationStatus(home)
  const backup = await readFileOptional(join(home, BACKUP_FILE_NAME))
  return {
    ...existingStatus,
    generation: SETTINGS_VERSION,
    status: "already-migrated",
    backupFileName: backup !== null ? BACKUP_FILE_NAME : null,
    overlayFileName: OVERLAY_FILE_NAME,
    sourceSha256,
  }
}

/** Why the migrated config may not be written: its overlay is invalid, or it behaves differently. */
function migrationConflict(
  settled: Config,
  migrated: MigratedConfig,
): Pick<Outcome, "error" | "diffs"> | null {
  // 3. Validate overlay against #/$defs/standardOverlay via Ajv 2020.
  const overlayDiags: FactoryDiagnostic[] = []
  validateQlDef("standardOverlay", migrated.overlay, OVERLAY_FILE_NAME, overlayDiags)
  if (overlayDiags.length > 0) {
    return {
      error: `Generated overlay failed schema validation: ${overlayDiags[0]?.message ?? "invalid"}`,
    }
  }
  // 4. Verify behavioral + round-trip + next-edit equivalence.
  const diffs = verifyMigrationEquivalence(settled, migrated, DEFAULT_CONFIG)
  if (diffs.length === 0) return null
  return { diffs, error: `Migration refused due to ${diffs.length} equivalence mismatch(es).` }
}

/** 5. Atomically write standard.override.yaml, then v17 + v15 shadow config.json. */
async function writeMigrated(
  home: string,
  now: number,
  settled: Config,
  migrated: MigratedConfig,
): Promise<void> {
  await mkdir(join(home, "factories"), { recursive: true })
  const overlayYaml = stringifyYaml(migrated.overlay, { version: "1.1", lineWidth: 120 })
  await atomicWrite(
    join(home, "factories", OVERLAY_FILE_NAME),
    overlayYaml.endsWith("\n") ? overlayYaml : `${overlayYaml}\n`,
    { mode: 0o600 },
  )

  const nextConfig: Config & {
    defaultFactory?: { default: string; projects: Record<string, string> }
  } = {
    ...settled,
    defaultsVersion: SETTINGS_VERSION,
    defaultFactory: migrated.settings.defaultFactory,
    factoryMigration: {
      generation: SETTINGS_VERSION,
      migratedAt: now,
      backupFile: BACKUP_FILE_NAME,
    },
  }
  await atomicWrite(join(home, "config.json"), `${JSON.stringify(nextConfig, null, 2)}\n`, {
    followSymlink: true,
  })
}

async function migrateUnderLock(
  rawBytes: Uint8Array,
  home: string,
  now: number,
): Promise<MigrationResult> {
  const sourceSha256 = sha256Text(rawBytes)
  const parsed = parseConfigText(new TextDecoder("utf-8").decode(rawBytes))
  if ("error" in parsed) {
    return recorded(home, migrationResult("conflict", now, { ...parsed, sourceSha256 }))
  }
  const config = parsed.value
  if (!isRecord(config) || Object.keys(config).length === 0) {
    return migrationResult("skipped-empty", now, { bannerDismissed: true, sourceSha256 })
  }
  const earlier = await earlierMigration(home, config, sourceSha256)
  if (earlier) return earlier

  // 1. Preserve raw original bytes untouched in config.pre-factories.json (write-once).
  const backupPath = join(home, BACKUP_FILE_NAME)
  if ((await readFileOptional(backupPath)) === null) {
    await writeFile(backupPath, rawBytes, { mode: 0o600 })
  }

  // 2. Settle legacy config and run lossless migration.
  const older = askedNothing(await readFileOptional(join(home, "manifest.json")))
  const settled = settleConfig(
    DEFAULT_CONFIG,
    normalizeLegacyBeforeSettle(withPermissionChoice(config, older)),
  )
  const stamp = { sha256: sourceSha256, at: new Date(now).toISOString() }
  const migrated = migrateConfigPure(settled, DEFAULT_CONFIG, stamp)

  const outcome = {
    customOverridesCount: countCustomOverrides(migrated.overlay),
    backupFileName: BACKUP_FILE_NAME,
    sourceSha256,
  }
  const conflict = migrationConflict(settled, migrated)
  if (conflict) return recorded(home, migrationResult("conflict", now, { ...outcome, ...conflict }))

  await writeMigrated(home, now, settled, migrated)
  return recorded(
    home,
    migrationResult("migrated", now, { ...outcome, overlayFileName: OVERLAY_FILE_NAME }),
  )
}

// Until version 17: the settings of 15.x, which became the Standard factory's own.
/**
 * Crash-safe legacy config migration acquiring `config.lock`, backing up raw bytes to
 * `config.pre-factories.json`, writing validated `factories/standard.override.yaml`,
 * verifying behavioral + next-edit equivalence, and writing `config.json` (v17 + v15 shadow).
 */
export async function migrateLegacyConfig(input: {
  rawBytes: Uint8Array | null
  home: string
  now: number
}): Promise<MigrationResult> {
  const { rawBytes, home, now } = input
  if (rawBytes === null || rawBytes.byteLength === 0) {
    return migrationResult("skipped-empty", now, { bannerDismissed: true })
  }
  await mkdir(home, { recursive: true })
  return withFileLock(join(home, "config.lock"), () => migrateUnderLock(rawBytes, home, now))
}

/**
 * Restores `config.pre-factories.json` back to `config.json` under `config.lock`, byte for byte unless the
 * permission choices changed since: those stay as they are today.
 */
export async function rollbackLegacyConfig(
  home: string,
  now = Date.now(),
): Promise<MigrationResult> {
  await mkdir(home, { recursive: true })
  return withFileLock(join(home, "config.lock"), async () => {
    const backupPath = join(home, BACKUP_FILE_NAME)
    let rawBackup: Uint8Array
    try {
      rawBackup = await readFile(backupPath)
    } catch {
      return migrationResult("conflict", now, {
        error: `No backup found at ${BACKUP_FILE_NAME}`,
      })
    }

    const settingsPath = join(home, "config.json")
    const restored = withTodaysPermissions(
      new TextDecoder("utf-8").decode(rawBackup),
      await readFileOptional(settingsPath),
    )
    await atomicWrite(settingsPath, restored, { followSymlink: true })

    return recorded(
      home,
      migrationResult("rolled-back", now, {
        backupFileName: BACKUP_FILE_NAME,
        overlayFileName: OVERLAY_FILE_NAME,
        sourceSha256: sha256Text(rawBackup),
      }),
    )
  })
}
