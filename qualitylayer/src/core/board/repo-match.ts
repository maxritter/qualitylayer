import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { mainLine } from "../git/base.ts"
import { currentBranch } from "../git/repo.ts"
import { projectRuntimeDir } from "../paths.ts"
import { normalizeRemoteUrl } from "./remote-url.ts"

export type RepoFingerprint = {
  origin: string | null
  rootCommit: string | null
}

export type LocalBranchSync = {
  targetBranch: string
  currentBranch: string | null
  onTargetBranch: boolean
  aheadOfOrigin: number
}

const VALID_MACHINE_ID = /^[A-Za-z0-9._~-]{1,60}$/

export async function repoFingerprint(ctx: Ctx, cwd: string): Promise<RepoFingerprint> {
  const [remoteRes, rootRes] = await Promise.all([
    ctx.git.run(cwd, ["remote", "get-url", "origin"]),
    ctx.git.run(cwd, ["rev-list", "--max-parents=0", "--max-count=1", "HEAD"]),
  ])
  const origin = remoteRes.code === 0 ? normalizeRemoteUrl(remoteRes.stdout) : null
  const sha = rootRes.code === 0 ? rootRes.stdout.trim() : ""
  const rootCommit = /^[0-9a-f]{40,64}$/i.test(sha) ? sha.toLowerCase() : null
  return { origin, rootCommit }
}

export function fingerprintsMatch(a: RepoFingerprint, b: RepoFingerprint): boolean {
  if (a.origin !== null && b.origin !== null && a.origin === b.origin) return true
  if (a.rootCommit !== null && b.rootCommit !== null && a.rootCommit === b.rootCommit) return true
  return false
}

export async function listOriginBranches(ctx: Ctx, cwd: string): Promise<string[]> {
  const res = await ctx.git.run(cwd, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/remotes/origin/",
  ])
  if (res.code !== 0) return []
  return res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("origin/") && line !== "origin/HEAD")
    .map((line) => line.slice("origin/".length))
    .filter(Boolean)
}

export async function resolveTargetBranch(
  ctx: Ctx,
  cwd: string,
  requested?: string,
): Promise<string | null> {
  if (requested && !requested.startsWith("-") && !/[\0\s]/.test(requested)) return requested
  const main = await mainLine(ctx, cwd)
  if (main) return main
  return currentBranch(ctx, cwd)
}

/**
 * Inspect whether the controlling MacBook is currently on `targetBranch` with unpushed local commits.
 * When the MacBook is on an unrelated feature branch, `aheadOfOrigin` is 0 so remote tickets off
 * `origin/<base>` are never blocked by unrelated local work.
 */
export async function localBranchSyncStatus(
  ctx: Ctx,
  cwd: string,
  targetBranch: string,
): Promise<LocalBranchSync> {
  const current = await currentBranch(ctx, cwd)
  const originRef = `refs/remotes/origin/${targetBranch}`
  const originCheck = await ctx.git.run(cwd, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${originRef}^{commit}`,
  ])
  const originExists = originCheck.code === 0
  const onTargetBranch = current === targetBranch
  if (!onTargetBranch) {
    return {
      targetBranch,
      currentBranch: current,
      onTargetBranch: false,
      aheadOfOrigin: 0,
    }
  }
  if (!originExists) {
    const countRes = await ctx.git.run(cwd, ["rev-list", "--count", "HEAD"])
    const count = countRes.code === 0 ? Number.parseInt(countRes.stdout.trim(), 10) : 0
    return {
      targetBranch,
      currentBranch: current,
      onTargetBranch: true,
      aheadOfOrigin: Number.isFinite(count) && count > 0 ? count : 1,
    }
  }
  const aheadRes = await ctx.git.run(cwd, ["rev-list", "--count", `${originRef}..HEAD`])
  const ahead = aheadRes.code === 0 ? Number.parseInt(aheadRes.stdout.trim(), 10) : 0
  return {
    targetBranch,
    currentBranch: current,
    onTargetBranch: true,
    aheadOfOrigin: Number.isFinite(ahead) && ahead > 0 ? ahead : 0,
  }
}

export async function readRemoteCheckouts(
  ctx: Ctx,
  repoId: string,
): Promise<Record<string, string>> {
  const path = join(projectRuntimeDir(ctx, repoId), "project.json")
  if (!(await ctx.fs.exists(path))) return {}
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(path)) as { remoteCheckouts?: unknown }
    if (
      typeof parsed.remoteCheckouts !== "object" ||
      parsed.remoteCheckouts === null ||
      Array.isArray(parsed.remoteCheckouts)
    )
      return {}
    const clean: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed.remoteCheckouts)) {
      if (VALID_MACHINE_ID.test(key) && typeof value === "string" && value.length > 0)
        clean[key] = value
    }
    return clean
  } catch {
    return {}
  }
}

export async function saveRemoteCheckout(
  ctx: Ctx,
  repoId: string,
  machineId: string,
  remotePath: string | null,
): Promise<Record<string, string>> {
  if (!VALID_MACHINE_ID.test(machineId)) throw new Error("Choose a valid paired machine.")
  if (
    remotePath !== null &&
    (!remotePath.trim() || remotePath.includes("\0") || remotePath.length > 4096)
  )
    throw new Error("Enter a valid remote checkout path.")
  const dir = projectRuntimeDir(ctx, repoId)
  const path = join(dir, "project.json")
  await ctx.fs.mkdir(dir)
  return ctx.fs.withLock(`${path}.lock`, async () => {
    const current: Record<string, unknown> = (await ctx.fs.exists(path))
      ? (JSON.parse(await ctx.fs.readFile(path)) as Record<string, unknown>)
      : {
          id: repoId,
          name: repoId.replace(/-[0-9a-f]{12}$/, ""),
          paths: [],
          lastSeen: ctx.clock.now(),
        }
    const existing =
      typeof current.remoteCheckouts === "object" &&
      current.remoteCheckouts !== null &&
      !Array.isArray(current.remoteCheckouts)
        ? { ...(current.remoteCheckouts as Record<string, string>) }
        : {}
    if (remotePath === null) delete existing[machineId]
    else existing[machineId] = remotePath.trim()
    if (Object.keys(existing).length > 0) current.remoteCheckouts = existing
    else delete current.remoteCheckouts
    await ctx.fs.atomicWrite(path, `${JSON.stringify(current, null, 2)}\n`)
    return existing
  })
}
