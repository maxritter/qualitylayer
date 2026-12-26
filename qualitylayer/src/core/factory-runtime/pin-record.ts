// The pinFormat: 2 record (`factory.lock.json`): what it must hold, and reading it strictly.

import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { withWholeRecords } from "./check-records.ts"
import { factoryLockPath } from "./paths.ts"

export const PIN_FORMAT_VERSION = 2 as const
export const REDUCER_VERSION = 1 as const

export type PinStoreRecord = {
  pinFormat: typeof PIN_FORMAT_VERSION
  reducerVersion: typeof REDUCER_VERSION
  run: ResolvedFactoryRun
  /** Ordered applied inputIds for strict reducer idempotency. */
  appliedInputIds: string[]
  /** Optional pinned raw files (e.g. component view.html) captured at launch time. */
  pinnedComponentViews?: Record<string, { html: string; viewDigest: string }>
}

export class FactoryPinError extends Error {
  override name = "FactoryPinError"
}

/** Compute canonical SHA-256 digest for any content payload. */
export function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex")
}

function isPinnedRun(run: ResolvedFactoryRun | undefined): run is ResolvedFactoryRun {
  if (!run || typeof run !== "object") return false
  const current = run.pinFormat === PIN_FORMAT_VERSION && run.reducerVersion === REDUCER_VERSION
  const named = [run.runId, run.factoryId, run.definitionDigest].every(
    (text) => typeof text === "string",
  )
  return current && named && [run.attempts, run.scopeStack].every((list) => Array.isArray(list))
}

/** Validate a loaded pin record strictly; fails closed on older/unknown pin formats. */
export function assertValidPinRecord(raw: unknown): PinStoreRecord {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new FactoryPinError("factory.lock.json must be a JSON object.")
  }
  const obj = raw as Partial<PinStoreRecord>
  if (obj.pinFormat !== PIN_FORMAT_VERSION) {
    throw new FactoryPinError(
      `Unsupported factory.lock.json pinFormat (${String(obj.pinFormat)}); expected ${PIN_FORMAT_VERSION}.`,
    )
  }
  if (obj.reducerVersion !== REDUCER_VERSION) {
    throw new FactoryPinError(
      `Unsupported factory.lock.json reducerVersion (${String(obj.reducerVersion)}); expected ${REDUCER_VERSION}.`,
    )
  }
  const run = obj.run
  if (!isPinnedRun(run)) {
    throw new FactoryPinError("factory.lock.json contains an invalid ResolvedFactoryRun payload.")
  }
  return {
    pinFormat: PIN_FORMAT_VERSION,
    reducerVersion: REDUCER_VERSION,
    run: withWholeRecords(run),
    appliedInputIds: Array.isArray(obj.appliedInputIds)
      ? obj.appliedInputIds.filter((id): id is string => typeof id === "string")
      : [],
    ...(obj.pinnedComponentViews && typeof obj.pinnedComponentViews === "object"
      ? { pinnedComponentViews: obj.pinnedComponentViews }
      : {}),
  }
}

/** Read and strictly validate `factory.lock.json` from a task or standalone run directory. */
export async function readFactoryPin(ctx: Ctx, runDir: string): Promise<PinStoreRecord | null> {
  const path = factoryLockPath(runDir)
  if (!(await ctx.fs.exists(path))) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(await ctx.fs.readFile(path))
  } catch (error) {
    throw new FactoryPinError(
      `factory.lock.json is unreadable: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  return assertValidPinRecord(parsed)
}
