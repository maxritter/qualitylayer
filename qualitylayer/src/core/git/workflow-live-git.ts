// Git lookups for files read from a checkout (`workflow-live.ts`): HEAD entries, ignore rules and
// Git's own blob id, each over path runs short enough for any platform's command line.

import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"

export type Head = { mode: string; hash: string }

const RUN_PATH_BYTES = 20 * 1024

/** Keeps `value` as the newest of at most `max` entries. */
export function keep<T>(map: Map<string, T>, key: string, value: T, max: number) {
  map.delete(key)
  while (map.size >= max) map.delete(map.keys().next().value as string)
  map.set(key, value)
}

/** Paths in runs short enough for any platform's command line. */
function runsOf(paths: string[]): string[][] {
  const runs: string[][] = []
  let run: string[] = [],
    bytes = 0
  for (const path of paths) {
    const size = Buffer.byteLength(path) + 16
    if (run.length > 0 && bytes + size > RUN_PATH_BYTES) {
      runs.push(run)
      run = []
      bytes = 0
    }
    run.push(path)
    bytes += size
  }
  if (run.length > 0) runs.push(run)
  return runs
}

const literal = (run: string[]) => run.map((path) => `:(literal)${path}`)

function addHeads(found: Map<string, Head>, listing: string) {
  for (const row of listing.split("\0")) {
    const match = /^(\d{6}) (\w+) ([a-f0-9]{40,64})\t(.+)$/s.exec(row)
    if (match?.[1] && match[3] && match[4]) found.set(match[4], { mode: match[1], hash: match[3] })
  }
}

/** Each path as `rev` holds it; nothing in a repository without a first commit. */
export async function headEntries(
  ctx: Ctx,
  root: string,
  paths: string[],
  rev = "HEAD",
): Promise<Map<string, Head>> {
  const found = new Map<string, Head>()
  for (const run of runsOf(paths)) {
    const listed = await ctx.git.run(root, [
      "ls-tree",
      "-z",
      "--full-tree",
      rev,
      "--",
      ...literal(run),
    ])
    if (listed.code !== 0) {
      const born = await ctx.git.run(root, ["rev-parse", "--verify", "-q", "HEAD^{commit}"])
      if (born.code === 0) throw new Error("The checkout's HEAD could not be read")
      return found
    }
    addHeads(found, listed.stdout)
  }
  return found
}

export async function ignoredPaths(ctx: Ctx, root: string, paths: string[]): Promise<Set<string>> {
  const ignored = new Set<string>()
  for (const run of runsOf(paths)) {
    const checked = await ctx.git.run(root, [
      "ls-files",
      "-z",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--",
      ...literal(run),
    ])
    if (checked.code !== 0) throw new Error("The checkout's ignore rules could not be read")
    for (const path of checked.stdout.split("\0")) if (path) ignored.add(path)
  }
  return ignored
}

/**
 * The blob a commit of this working text would make, as Git stores text: a checkout with Windows line
 * endings is committed without them. A repository with other filters gets another name; then its
 * committed file reads as changed, never the other way round.
 */
export const blobOf = (text: string, like = "") => blobId(text.replaceAll("\r\n", "\n"), like)

/** Git's own object id of these bytes: equal ids need no read of the committed side. */
export const blobId = (text: string, like: string) => {
  const bytes = Buffer.from(text)
  return createHash(like.length === 64 ? "sha256" : "sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex")
}
