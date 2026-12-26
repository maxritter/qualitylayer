// Read-only git worktree status and path coverage helpers (never commits).

import { lstat, readFile } from "node:fs/promises"
import { join } from "node:path"
import { type Entry, git, type Run } from "./slice-git.ts"

const HASH_LIMIT = 64 * 1024 * 1024
const BLOB_LIMIT = 1024 * 1024

export async function headEntry(root: string, base: string, path: string): Promise<Entry | null> {
  const run = await git(root, ["ls-tree", "-z", base, "--", path])
  const match = run.text.match(/^(\d+) \w+ (\w+)\t/)
  return run.code === 0 && match !== null ? { mode: match[1] ?? "", sha: match[2] ?? "" } : null
}

async function stored(root: string, path: string, content: Uint8Array): Promise<string | null> {
  const run = await git(root, ["hash-object", "-w", `--path=${path}`, "--stdin"], {
    input: content,
  })
  return run.code === 0 ? run.text.trim() : null
}

export async function statusEntries(
  root: string,
  env?: Record<string, string | undefined>,
): Promise<Map<string, string> | null> {
  const run: Run = await git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], {
    env,
  })
  if (run.code !== 0) return null
  const changed = new Map<string, string>()
  const parts = run.text.split("\0")
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i] ?? ""
    if (entry.length < 4) continue
    changed.set(entry.slice(3), entry.slice(0, 2))
    if (entry[0] === "R" || entry[0] === "C") changed.set(parts[++i] ?? "", entry.slice(0, 2))
  }
  return changed
}

export async function changedPaths(
  root: string,
  env?: Record<string, string | undefined>,
): Promise<Set<string> | null> {
  const entries = await statusEntries(root, env)
  return entries === null ? null : new Set(entries.keys())
}

export async function stagedPaths(root: string): Promise<string[] | null> {
  const run = await git(root, ["diff", "--cached", "--name-only", "-z"])
  return run.code === 0 ? run.text.split("\0").filter((path) => path !== "") : null
}

export function covers(entry: string, path: string): boolean {
  const name = entry.replace(/^\.\//, "")
  return path === name || path.startsWith(name.endsWith("/") ? name : `${name}/`)
}

/** What a path holds, to tell later whether anyone touched it: its content and whether it may run. */
export async function workFileState(root: string, path: string): Promise<string> {
  const info = await lstat(join(root, path)).catch(() => null)
  return info === null
    ? "gone"
    : info.isFile() && info.size <= HASH_LIMIT
      ? `${Bun.hash(await readFile(join(root, path)))}${info.mode & 0o100 ? ":runs" : ""}`
      : `${info.size}:${info.mtimeMs}`
}

export async function workState(
  root: string,
  env?: Record<string, string | undefined>,
): Promise<Map<string, string> | null> {
  const changed = await changedPaths(root, env)
  if (changed === null) return null
  const seen = new Map<string, string>()
  for (const path of changed) seen.set(path, await workFileState(root, path))
  return seen
}

export async function startBlobs(
  root: string,
  paths: Iterable<string>,
): Promise<Record<string, string>> {
  const blobs: Record<string, string> = {}
  for (const path of paths) {
    const info = await lstat(join(root, path)).catch(() => null)
    if (info === null || !info.isFile() || info.size > BLOB_LIMIT) continue
    if ((await headEntry(root, "HEAD", path)) === null) continue
    const sha = await stored(root, path, new Uint8Array(await readFile(join(root, path))))
    if (sha !== null) blobs[path] = sha
  }
  return blobs
}
