// Checkout-scoped path resolution and strict boundary checks for factory runtime state.
import { createHash } from "node:crypto"
import { lstatSync, realpathSync } from "node:fs"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { projectRuntimeDir } from "../paths.ts"

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const WINDOWS_DRIVE_OR_UNC = /^(?:[A-Za-z]:|\\\\|\/\/)/

/** The checkout's own path behind any link; the path as given when it cannot be read. */
function realRootOf(checkoutRoot: string): string {
  try {
    return realpathSync(checkoutRoot)
  } catch {
    return resolve(checkoutRoot)
  }
}

/** Deterministic opaque checkout id derived from a checkout's real top-level path. */
export function checkoutIdOf(checkoutRoot: string): string {
  return createHash("sha256").update(realRootOf(checkoutRoot)).digest("hex").slice(0, 16)
}

/** Validate a single path segment or identifier used in runtime file paths. */
export function assertSafeRuntimeId(value: string, label: string): string {
  if (!SAFE_ID.test(value) || value.includes("..")) {
    throw new Error(`Invalid ${label}: ${value}`)
  }
  return value
}

/**
 * The first link among the parts of `relPath` inside the checkout, as its path there; null when the
 * parts that exist are the checkout's own. The checkout itself may lie behind a link (macOS's /tmp,
 * a linked home folder): only what a repository can bring along counts.
 */
export function linkInside(checkoutRoot: string, relPath: string): string | null {
  const parts = relPath.replaceAll("\\", "/").split("/").filter(Boolean)
  for (let depth = 1; depth <= parts.length; depth++) {
    const part = parts.slice(0, depth).join("/")
    const seen = lstatSync(join(checkoutRoot, part), { throwIfNoEntry: false })
    if (seen === undefined) return null
    if (seen.isSymbolicLink()) return part
  }
  return null
}

/** What stands at a path itself, a link unfollowed; null when nothing does. Any other failure is thrown. */
function entryAt(path: string) {
  try {
    return lstatSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return null
    throw error
  }
}

/** Walk existing ancestors to block symlink / junction escapes. */
function refuseLinksAlong(
  realRoot: string,
  segments: readonly string[],
  relPath: string,
  allowMissingLeaf: boolean,
): void {
  let cursor = realRoot
  for (const part of segments) {
    cursor = join(cursor, part)
    const stat = entryAt(cursor)
    if (stat === null) {
      if (allowMissingLeaf) return
      throw new Error(`Path does not exist: ${relPath}`)
    }
    if (stat.isSymbolicLink())
      throw new Error(`Symbolic link is forbidden inside contained path: ${relPath}`)
  }
}

/**
 * Resolve a repo-relative path strictly inside `checkoutRoot`.
 * Rejects NUL bytes, drive/UNC prefixes, absolute paths, `..` traversal, and symlinks/junctions
 * escaping the checkout boundary.
 */
export function resolveContainedPath(
  checkoutRoot: string,
  relPath: string,
  options: { allowMissingLeaf?: boolean } = {},
): string {
  if (typeof relPath !== "string" || relPath.length === 0 || relPath.includes("\0")) {
    throw new Error("Path must be a non-empty relative path without NUL bytes.")
  }
  if (WINDOWS_DRIVE_OR_UNC.test(relPath) || isAbsolute(relPath)) {
    throw new Error(`Absolute or drive-qualified path is forbidden: ${relPath}`)
  }
  const normalized = relPath.replaceAll("\\", "/")
  const segments = normalized.split("/")
  if (segments.some((part) => part === "..")) {
    throw new Error(`Path traversal is forbidden: ${relPath}`)
  }
  const realRoot = realRootOf(checkoutRoot)
  const candidate = resolve(realRoot, ...segments.filter(Boolean))
  const rel = relative(realRoot, candidate)
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`Path escapes checkout root: ${relPath}`)
  }
  refuseLinksAlong(realRoot, segments.filter(Boolean), relPath, options.allowMissingLeaf === true)
  const finalPrefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`
  if (candidate !== realRoot && !candidate.startsWith(finalPrefix)) {
    throw new Error(`Resolved path escapes checkout root: ${relPath}`)
  }
  return candidate
}

/** Per-project machine trust & local factory overrides file (schema v2). */
export function factoryLocalStatePath(ctx: Ctx, projectId: string): string {
  assertSafeRuntimeId(projectId, "projectId")
  return join(projectRuntimeDir(ctx, projectId), "factories.local.json")
}

/** Staged factory pin directory before task reservation commits. */
export function stagedPinDir(ctx: Ctx, projectId: string, launchId: string): string {
  assertSafeRuntimeId(projectId, "projectId")
  assertSafeRuntimeId(launchId, "launchId")
  return join(projectRuntimeDir(ctx, projectId), "factory-staging", launchId)
}

/** Standalone / indexed project factory runs directory. */
export function factoryRunsDir(ctx: Ctx, projectId: string): string {
  assertSafeRuntimeId(projectId, "projectId")
  return join(projectRuntimeDir(ctx, projectId), "factory-runs")
}

/** Factory lock file inside a task or standalone run directory. */
export function factoryLockPath(runDir: string): string {
  return join(runDir, "factory.lock.json")
}

/** Append-only execution journal inside a task or standalone run directory. */
export function factoryJournalPath(runDir: string): string {
  return join(runDir, "factory-journal.ndjson")
}

/** Outbox intents written atomically by the locked reducer without holding the lock during I/O. */
export function factoryOutboxPath(runDir: string): string {
  return join(runDir, "factory-outbox.ndjson")
}

/** Durable inbound scheduler state (watermarks, cursors, stats) for one project. */
export function inboundSchedulerStatePath(ctx: Ctx, projectId: string): string {
  assertSafeRuntimeId(projectId, "projectId")
  return join(projectRuntimeDir(ctx, projectId), "factory-inbound-state.json")
}

/** Cross-source PR effect claim ledger (keyed WITHOUT factoryId to stop duplicate side effects). */
export function prEffectLedgerPath(ctx: Ctx, projectId: string): string {
  assertSafeRuntimeId(projectId, "projectId")
  return join(projectRuntimeDir(ctx, projectId), "pr-effect-ledger.json")
}

/** Machine-level migration receipt file (`~/.qualitylayer/factories/migration-status.json`). */
export function migrationReceiptPath(ctx: Ctx): string {
  return join(ctx.home, "factories", "migration-status.json")
}
