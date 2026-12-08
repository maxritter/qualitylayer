// Whether a file changed after this task's sessions last wrote it, by more than formatting.
//
// A slice commit takes a card file whole. Another session can add a hunk to the same file while
// the slice is built, and no record names that session. What the task's own sessions saw is the
// file right after each edit; if the file's content differs from it later, something else changed
// it. The comparison is a "shape": the multiset of the file's characters without whitespace,
// quotes, commas, semicolons and parentheses, so a formatter run (Biome after an edit) never
// counts, while an added or removed line does. Kept per session beside its edit record.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { projectRuntimeDir } from "../paths.ts"

type Seen = { at: number; shape: string }
type ShapeRecord = { task: string; files: Record<string, Seen> }

/** A shape older than this says nothing about what is uncommitted now. */
const KEEP_MS = 3 * 24 * 3_600_000
const CONTENT_LIMIT = 1024 * 1024
const MOST_FILES = 512

/** Tab, line feeds, space, `"`, `'`, `(`, `)`, `,`, `;` and `\`: what a formatter adds, drops or moves. */
const FORMAT_BYTES = new Set([9, 10, 13, 32, 34, 39, 40, 41, 44, 59, 92])

const shapesDir = (ctx: Ctx, repoId: string) => join(projectRuntimeDir(ctx, repoId), "edit-shapes")

/** How often each byte occurs, formatting left out: what a shape is made of. */
function byteCounts(bytes: Uint8Array): number[] {
  const counts = new Array<number>(256).fill(0)
  for (const byte of bytes) if (!FORMAT_BYTES.has(byte)) counts[byte] = (counts[byte] ?? 0) + 1
  return counts
}

const shapeOfCounts = (counts: number[]) =>
  createHash("sha256").update(counts.join(",")).digest("hex")

/** The formatting-proof fingerprint of a file's bytes. */
export function contentShape(bytes: Uint8Array): string {
  return shapeOfCounts(byteCounts(bytes))
}

async function shapeOf(ctx: Ctx, repoRoot: string, path: string): Promise<string | null> {
  if (!ctx.fs.readRegularFile) return null
  try {
    return contentShape(await ctx.fs.readRegularFile(join(repoRoot, path), CONTENT_LIMIT))
  } catch {
    return null
  }
}

async function readShapes(ctx: Ctx, file: string): Promise<ShapeRecord | null> {
  try {
    const read = JSON.parse(await ctx.fs.readFile(file)) as Partial<ShapeRecord>
    return typeof read.task === "string" && typeof read.files === "object" && read.files !== null
      ? (read as ShapeRecord)
      : null
  } catch {
    return null
  }
}

/** Remember each file's shape as this session's edit left it. `paths` are repository-relative. */
export async function recordShapes(
  ctx: Ctx,
  repo: { id: string; root: string },
  key: string,
  task: string,
  paths: string[],
): Promise<void> {
  if (paths.length === 0) return
  const file = join(shapesDir(ctx, repo.id), `${key}.json`)
  const now = ctx.clock.now()
  const before = await readShapes(ctx, file)
  const files: Record<string, Seen> = Object.create(null)
  for (const [path, seen] of Object.entries(before?.task === task ? before.files : {}))
    if (now - seen.at < KEEP_MS) files[path] = seen
  for (const path of paths.slice(0, 64)) {
    delete files[path]
    const shape = await shapeOf(ctx, repo.root, path)
    if (shape !== null) files[path] = { at: now, shape }
  }
  const newest = Object.entries(files)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MOST_FILES)
  await ctx.fs.mkdir(shapesDir(ctx, repo.id))
  await ctx.fs.atomicWrite(
    file,
    `${JSON.stringify({ task, files: Object.fromEntries(newest) } satisfies ShapeRecord)}\n`,
  )
}
