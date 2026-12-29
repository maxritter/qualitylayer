// A read-only view of the repository the model checks run against: the working copy, the index
// (what a commit records) or HEAD. Paths are repository-relative with forward slashes. The model
// checks import nothing outside this folder and node built-ins, so the commit-msg hook can run them
// from the index's own copy while other sessions edit the shared checkout.

import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

export type Tree = {
  /** Every file at or below `prefix` (a folder path ending in "/", or "" for all). */
  list(prefix: string): string[]
  /** The file's text, or undefined when it is absent. */
  read(path: string): string | undefined
  has(path: string): boolean
  /** Where it reads from, for messages: "working copy", "index" or "HEAD". */
  label: string
}

const SKIP = new Set(["node_modules", ".git", "dist", "target", ".DS_Store"])

function walkDirectory(dir: string, rel: string, out: string[]): void {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (SKIP.has(name)) continue
    const path = join(dir, name)
    let info: ReturnType<typeof statSync>
    try {
      info = statSync(path)
    } catch {
      continue
    }
    if (info.isDirectory()) walkDirectory(path, `${rel}${name}/`, out)
    else if (info.isFile()) out.push(`${rel}${name}`)
  }
}

function readOptionalText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8")
  } catch {
    return undefined
  }
}

function hasFileAt(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile()
  } catch {
    return false
  }
}

/** The files on disk under `root`. */
export function dirTree(root: string): Tree {
  return {
    label: "working copy",
    list(prefix) {
      const out: string[] = []
      walkDirectory(prefix === "" ? root : join(root, prefix), prefix, out)
      return out.sort()
    },
    read: (path) => readOptionalText(join(root, path)),
    has: (path) => hasFileAt(join(root, path)),
  }
}

function gitBytes(cwd: string, args: string[]): Buffer | undefined {
  const run = spawnSync("git", args, { cwd, maxBuffer: 256 * 1024 * 1024 })
  return run.status === 0 ? run.stdout : undefined
}
function git(cwd: string, args: string[]): { ok: boolean; out: string } {
  const out = gitBytes(cwd, args)
  return { ok: out !== undefined, out: out?.toString("utf8") ?? "" }
}

/**
 * The index (`ref` ":") or a commit (`ref` "HEAD"). Reads go through `git cat-file --filters`, so
 * configured filters apply as on checkout. GIT_INDEX_FILE is
 * honoured, so a private index is read as the commit will record it.
 */
export function gitTree(repo: string, ref: ":" | "HEAD"): Tree {
  let files: { sorted: string[]; set: Set<string> } | undefined
  const all = () => {
    if (files) return files
    const listed =
      ref === ":"
        ? git(repo, ["ls-files", "-z", "--cached"])
        : git(repo, ["ls-tree", "-r", "-z", "--name-only", "HEAD"])
    const sorted = listed.ok ? listed.out.split("\0").filter(Boolean).sort() : []
    files = { sorted, set: new Set(sorted) }
    return files
  }
  const cache = new Map<string, Buffer | undefined>()
  const bytes = (path: string) => {
    if (cache.has(path)) return cache.get(path)
    const spec = ref === ":" ? `:${path}` : `HEAD:${path}`
    const shown = all().set.has(path) ? gitBytes(repo, ["cat-file", "--filters", spec]) : undefined
    cache.set(path, shown)
    return shown
  }
  return {
    label: ref === ":" ? "index" : "HEAD",
    list(prefix) {
      return all().sorted.filter((path) => path.startsWith(prefix))
    },
    read: (path) => bytes(path)?.toString("utf8"),
    has(path) {
      return all().set.has(path)
    },
  }
}
