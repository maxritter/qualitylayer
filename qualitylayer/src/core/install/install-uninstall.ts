// Manifest-verified uninstallation of QualityLayer files, settings, tools, and state.

import { randomUUID } from "node:crypto"
import { existsSync, lstatSync, readlinkSync } from "node:fs"
import { readdir, rm, rmdir, unlink } from "node:fs/promises"
import { dirname, join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { liveLock } from "../../server/lock.ts"
import { SCANNER_IDS } from "../code-quality/scanners/registry.ts"
import { removeTree } from "../factory-runtime/round-cheap-copy.ts"
import { ROUND_COPIES } from "../factory-runtime/round-copies.ts"
import {
  assertSafeDirectory,
  insidePath,
  removeAfterExit,
  removeFileOrRetire,
  renameWithRetry,
  windows,
} from "../platform.ts"
import { modFolder, revertAgentSettings } from "./agent-settings.ts"
import { removePanelPictures } from "./herdr-panel.ts"
import {
  canonical,
  checkedManifest,
  fileHash,
  installerTransaction,
  validateInstallHome,
} from "./install-common.ts"
import { checkManifest, type Entry, type Manifest, manifestPath, realDir } from "./manifest.ts"
import { unregisterMemoryMcp } from "./memory-mcp.ts"
import { revertPiSkillDiscovery } from "./pi-skill-discovery.ts"

export type UninstallReport = {
  removed: string[]
  kept: string[]
  purged: boolean
  message: string
}

async function stopOwnedProcesses(ctx: Ctx, _home: string): Promise<Result<void>> {
  const cockpit = await liveLock(ctx)
  if (cockpit === null) return ok(undefined)
  try {
    process.kill(cockpit.pid, "SIGTERM")
  } catch {
    // gone already
  }
  if (windows) {
    for (let i = 0; i < 50 && (await liveLock(ctx)) !== null; i++) await ctx.clock.sleep(100)
    if ((await liveLock(ctx)) !== null)
      return err({
        code: "bad_args",
        message: "the QualityLayer App's server has not stopped; retry uninstall",
      })
  }
  return ok(undefined)
}

async function removeEntry(
  ctx: Ctx,
  home: string,
  entry: Entry,
  removed: string[],
  kept: string[],
): Promise<void> {
  if (insidePath(join(ctx.home, "tools", "qlty"), entry.path)) {
    try {
      await assertSafeDirectory(dirname(entry.path))
    } catch {
      kept.push(entry.path)
      return
    }
  }
  if (entry.kind === "file") {
    const current = await fileHash(entry.path)
    if (current === null) return
    if (current !== entry.sha256) {
      kept.push(entry.path)
      return
    }
    if (windows && realDir(entry.path).toLowerCase() === realDir(process.execPath).toLowerCase()) {
      const retired = join(home, `.qualitylayer-uninstall-${process.pid}.exe`)
      await renameWithRetry(entry.path, retired)
      removeAfterExit(retired)
    } else {
      await removeFileOrRetire(
        entry.path,
        join(home, `.qualitylayer-uninstall-${process.pid}-${randomUUID()}.exe`),
      )
    }
    removed.push(entry.path)
    return
  }
  try {
    if (lstatSync(entry.path).isSymbolicLink() && readlinkSync(entry.path) === entry.target) {
      await unlink(entry.path)
      removed.push(entry.path)
    } else kept.push(entry.path)
  } catch {
    // already gone
  }
}

async function cleanupToolStateAndDirs(
  ctx: Ctx,
  manifest: Manifest | null,
  kept: string[],
  purge: boolean,
): Promise<void> {
  const mod = modFolder(ctx)
  const ownsMod =
    manifest?.entries.some((entry) => insidePath(mod, entry.path)) || manifest?.dirs.includes(mod)
  if (ownsMod && !kept.some((path) => insidePath(mod, path)))
    await rm(mod, { recursive: true, force: true })
  if (manifest !== null) await rm(manifestPath(ctx), { force: true })
  // Copies of the person's repositories; without the program nothing runs in them.
  for (const id of await readdir(join(ctx.home, "projects")).catch(() => []))
    await removeTree(join(ctx.home, "projects", id, ROUND_COPIES))
  for (const id of SCANNER_IDS) {
    const state = join(ctx.home, "tools", id, "state")
    try {
      await assertSafeDirectory(state)
      await rm(state, { recursive: true, force: true })
    } catch {
      // never created, or not a folder QualityLayer made
    }
  }
  if (purge && kept.filter((path) => insidePath(ctx.home, path)).length === 0)
    await rm(ctx.home, { recursive: true, force: true })
  for (const dir of [...(manifest?.dirs ?? [])].reverse()) {
    try {
      if (insidePath(join(ctx.home, "tools", "qlty"), dir)) await assertSafeDirectory(dir)
      await rmdir(dir)
    } catch {
      // not empty: something else lives there now
    }
  }
}

async function loadUninstallManifest(
  ctx: Ctx,
  home: string,
  purge: boolean,
): Promise<Result<Manifest | null>> {
  const read = await checkedManifest(ctx, home)
  if (!read.ok) return read
  const manifest = read.data
  if (manifest === null && !purge)
    return err({
      code: "bad_args",
      message: "QualityLayer is not installed here: there is no manifest",
    })
  const problem = manifest !== null ? checkManifest(home, manifest) : null
  if (problem !== null)
    return err({
      code: "bad_args",
      message: `the manifest is unsafe, nothing was removed: ${problem}`,
    })
  return ok(manifest)
}

async function uninstallLocked(
  given: Ctx,
  options: { purge: boolean },
): Promise<Result<UninstallReport>> {
  const ctx = canonical(given)
  const home = validateInstallHome(ctx)
  if (!home.ok) return home
  const manifestResult = await loadUninstallManifest(ctx, home.data, options.purge)
  if (!manifestResult.ok) return manifestResult
  const stopped = await stopOwnedProcesses(ctx, home.data)
  if (!stopped.ok) return stopped
  const manifest = manifestResult.data
  const reverted = existsSync(join(ctx.home, "agent-settings.json"))
    ? await revertAgentSettings(ctx)
    : []
  await revertPiSkillDiscovery(ctx, home.data)
  const unregistered = await unregisterMemoryMcp(ctx, manifest?.mcp ?? [])
  const removed: string[] = []
  const kept: string[] = []
  for (const entry of manifest?.entries ?? [])
    await removeEntry(ctx, home.data, entry, removed, kept)
  await removePanelPictures(home.data, manifest?.entries ?? [], null, kept)
  await cleanupToolStateAndDirs(ctx, manifest, kept, options.purge)
  const leftover = existsSync(ctx.home)
  const lines = [
    ...reverted.map((r) => r.message),
    ...unregistered,
    `Removed ${removed.length} file(s).`,
    ...kept.map((path) => `  Kept, changed since install: ${path}`),
    leftover
      ? `Kept ${ctx.home} (settings and task state). Remove it too with \`qualitylayer uninstall --purge\`.`
      : "No QualityLayer files remain. Plans in your repositories (docs/plans) are untouched.",
  ]
  return ok({ removed, kept, purged: !leftover, message: lines.join("\n") })
}

export async function uninstall(
  given: Ctx,
  options: { purge: boolean },
): Promise<Result<UninstallReport>> {
  return installerTransaction(given, (ctx) => uninstallLocked(ctx, options))
}
