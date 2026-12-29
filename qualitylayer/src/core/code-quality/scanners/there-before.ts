// Which findings in a changed file were there before the change. A scanner reads whole files, so an old
// line next to an edited one is found again: only what the change wrote may count against it. What
// cannot be told (a new file, a base git cannot read, a second scan that did not run) counts.

import { dirname, join } from "node:path"
import type { Ctx } from "../../../ctx.ts"
import { diffStart, revisionBase } from "../introduced.ts"
import type { ScanFinding, ScanKind } from "./scan.ts"

const GIT_MS = 10_000
/** Files compared side by side; each is a git process. */
const AT_ONCE = 16

/** A file's lines now: each one's number before the change, null for one the change wrote. */
type Lines = {
  before: (line: number) => number | null
  /** The change took this very line out elsewhere in the file: it only moved. */
  moved: (line: number) => boolean
}

type Hunk = { end: number; shift: number }

/** The written lines whose very text the change took out elsewhere, each taken-out line used once. */
function movedLines(written: ReadonlyMap<number, string>, gone: readonly string[]): Set<number> {
  const left = new Map<string, number>()
  for (const text of gone) left.set(text, (left.get(text) ?? 0) + 1)
  const moved = new Set<number>()
  for (const [line, text] of written) {
    const some = left.get(text) ?? 0
    if (some > 0) moved.add(line)
    left.set(text, some - 1)
  }
  return moved
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/** `git diff --unified=0` of one file, read. */
function readLines(diff: string): Lines {
  const hunks: Hunk[] = []
  const written = new Map<number, string>()
  const gone: string[] = []
  const rows = diff.split("\n")
  const first = rows.findIndex((row) => HUNK.test(row))
  let at = 0
  for (const row of first < 0 ? [] : rows.slice(first)) {
    const [, was = "1", start, now = "1"] = HUNK.exec(row) ?? []
    if (start !== undefined) {
      at = Number(start)
      hunks.push({ end: at + Math.max(Number(now), 1), shift: Number(now) - Number(was) })
    } else if (row.startsWith("+")) written.set(at++, row.slice(1))
    else if (row.startsWith("-")) gone.push(row.slice(1))
  }
  const moved = movedLines(written, gone)
  return {
    moved: (line) => moved.has(line),
    before: (line) =>
      written.has(line)
        ? null
        : line - hunks.reduce((sum, { end, shift }) => (line >= end ? sum + shift : sum), 0),
  }
}

/** The file as it is on disk against `base`; null for one `base` does not have, or git cannot compare. */
async function linesOf(ctx: Ctx, root: string, base: string, path: string): Promise<Lines | null> {
  const args = ["diff", "--unified=0", "--inter-hunk-context=0", "--text", "--no-color"]
  const run = await ctx.git.run(
    root,
    [
      "--literal-pathspecs",
      ...args,
      "--no-ext-diff",
      "--no-textconv",
      `${base}:${path}`,
      "--",
      path,
    ],
    { timeoutMs: GIT_MS },
  )
  return run.code === 0 && !/^Binary /m.test(run.stdout) ? readLines(run.stdout) : null
}

async function sideBySide<T>(
  paths: readonly string[],
  read: (path: string) => Promise<T>,
): Promise<Map<string, T>> {
  const found = new Map<string, T>()
  for (let i = 0; i < paths.length; i += AT_ONCE) {
    const some = paths.slice(i, i + AT_ONCE)
    await Promise.all(some.map(async (path) => found.set(path, await read(path))))
  }
  return found
}

type Compared = {
  root: string
  base: string
  kind: ScanKind
  /** An empty folder of this run. */
  scratch: string
  /** The same scan over the files as they were, which stand under `scratch`. */
  scan: (root: string, files: string[]) => Promise<readonly ScanFinding[]>
}

/** What the same scan finds in these files as they were. */
async function foundBefore(ctx: Ctx, how: Compared, paths: string[]) {
  const texts = await sideBySide(paths, (path) =>
    revisionBase(ctx, how.root, { revision: how.base, path, timeoutMs: GIT_MS }),
  )
  const files: string[] = []
  for (const [path, entry] of texts) {
    if (!("text" in entry)) continue
    await ctx.fs.mkdir(dirname(join(how.scratch, path)), { mode: 0o700 })
    await ctx.fs.writeFile(join(how.scratch, path), entry.text, { mode: 0o600 })
    files.push(path)
  }
  return files.length === 0 ? [] : how.scan(how.scratch, files)
}

/** Every line of the secret is as it was, or only moved within its file. */
function untouched({ line, endLine }: ScanFinding, { before, moved }: Lines): boolean {
  for (let at = line; at <= endLine; at++) if (before(at) === null && !moved(at)) return false
  return true
}

type Placed = { finding: ScanFinding; file: Lines }

/**
 * Risky code or a workflow can turn unsafe by a line elsewhere in the file, and a lockfile's findings
 * carry no line of their own: the same scan must find them in the file as it was, at the line that was
 * this one, or for the same package.
 */
async function foundTwice(ctx: Ctx, how: Compared, placed: Placed[]): Promise<ScanFinding[]> {
  const key = ({ path, rule, message }: ScanFinding, line: number | null) =>
    JSON.stringify([path, rule, how.kind === "dependencies" ? message : line])
  const old = placed.filter(
    ({ finding, file }) => how.kind === "dependencies" || file.before(finding.line) !== null,
  )
  const were = new Map<string, number>()
  const paths = [...new Set(old.map(({ finding }) => finding.path))]
  for (const finding of await foundBefore(ctx, how, paths)) {
    const at = key(finding, finding.line)
    were.set(at, (were.get(at) ?? 0) + 1)
  }
  return old.flatMap(({ finding, file }) => {
    const at = key(finding, file.before(finding.line))
    const left = were.get(at) ?? 0
    were.set(at, left - 1)
    return left > 0 ? [finding] : []
  })
}

async function thereBefore(ctx: Ctx, findings: readonly ScanFinding[], how: Compared) {
  const paths = [...new Set(findings.map(({ path }) => path))]
  const lines = await sideBySide(paths, (path) => linesOf(ctx, how.root, how.base, path))
  const placed = findings.flatMap((finding) => {
    const file = lines.get(finding.path)
    return file ? [{ finding, file }] : []
  })
  if (how.kind !== "secrets") return foundTwice(ctx, how, placed)
  return placed
    .filter(({ finding, file }) => untouched(finding, file))
    .map(({ finding }) => finding)
}

/** What the change since `since` brought, and what was there before; without a `since` all of it counts. */
export async function apart(
  ctx: Ctx,
  all: readonly ScanFinding[],
  since: string | null | undefined,
  how: Omit<Compared, "base">,
): Promise<{ findings: ScanFinding[]; before: ScanFinding[] }> {
  if (since === undefined || all.length === 0) return { findings: [...all], before: [] }
  const base = await diffStart(ctx, how.root, since)
  const old = new Set(await thereBefore(ctx, all, { ...how, base }).catch(() => []))
  return {
    findings: all.filter((finding) => !old.has(finding)),
    before: all.filter((finding) => old.has(finding)),
  }
}
