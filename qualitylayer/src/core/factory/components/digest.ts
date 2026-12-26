// Deterministic SHA-256 tree digests and symlink-safe directory reads for factories & components.
// Matches `scripts/public/factory-components.ts` `treeDigest` byte-for-byte.
import { createHash } from "node:crypto"
import { join, normalize, sep } from "node:path"
import type { Ctx } from "../../../ctx.ts"
import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { byCode } from "../../code-order.ts"
import { linkInside } from "../../factory-runtime/paths.ts"

export const MAX_TEXT_FILE_BYTES = 1024 * 1024
export const MAX_TREE_FILES = 1000

export function sha256Text(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex")
}

/** sha256 over sorted `<relPath>\0<sha256>\n` lines. Identical to open catalog `treeDigest`. */
export function computeTreeDigest(
  files: ReadonlyArray<{ relPath: string; sha256: string }>,
): string {
  const lines = files.map((file) => `${file.relPath}\0${file.sha256}\n`).sort(byCode)
  return sha256Text(lines.join(""))
}

export function computeRecordTreeDigest(
  rawFiles: Readonly<Record<string, { content: string; sha256: string }>>,
): string {
  return computeTreeDigest(
    Object.entries(rawFiles).map(([relPath, file]) => ({ relPath, sha256: file.sha256 })),
  )
}

/** Rejects leading `/`, `~`, `..`, backslashes, or NUL characters. */
export function isSafeRelPath(relPath: string): boolean {
  if (!relPath || relPath.includes("\0") || relPath.includes("\\")) return false
  if (relPath.startsWith("/") || relPath.startsWith("~")) return false
  if (/^[A-Za-z]:/.test(relPath)) return false
  const parts = relPath.split("/")
  if (parts.some((part) => part === "" || part === "." || part === "..")) return false
  const norm = normalize(relPath).split(sep).join("/")
  return !norm.startsWith("..") && !norm.startsWith("/")
}

export type RawTreeFile = { content: string; sha256: string }

/**
 * A folder of the checkout as `readTreeFilesSafe` reads it. A link on the way to it refuses it whole:
 * a repository could point it at any folder of the computer. The links are paths from the checkout.
 */
export async function readRepoFolder(
  ctx: Ctx,
  checkoutRoot: string,
  relDir: string,
): Promise<Awaited<ReturnType<typeof readTreeFilesSafe>>> {
  const link = linkInside(checkoutRoot, relDir)
  if (link !== null) return { files: {}, symlinks: [link], treeDigest: computeTreeDigest([]) }
  const tree = await readTreeFilesSafe(ctx, join(checkoutRoot, relDir))
  return { ...tree, symlinks: tree.symlinks.map((path) => `${relDir}/${path}`) }
}

/** What a link in a repository's own folders is reported as. */
export const linkProblem = (link: string): FactoryDiagnostic => ({
  severity: "error",
  code: "ql.link",
  message: `${link} is a link. QualityLayer reads only files that lie in the repository itself.`,
  file: link,
  hint: "Replace the link with the files it points to.",
})

type EntryKind = "file" | "directory" | "symlink" | "other"

/** What lies at the folder's path now, or null when nothing does. */
async function folderKind(ctx: Ctx, absDir: string): Promise<EntryKind | null> {
  if (ctx.fs.lstat) return (await ctx.fs.lstat(absDir))?.kind ?? null
  return (await ctx.fs.exists(absDir)) ? "directory" : null
}

/** What a listed entry is now: asked again where links can be told apart, else as it was listed. */
async function entryKind(ctx: Ctx, absPath: string, listed: EntryKind): Promise<EntryKind | null> {
  return ctx.fs.lstat ? ((await ctx.fs.lstat(absPath))?.kind ?? null) : listed
}

async function readTreeFile(ctx: Ctx, absPath: string): Promise<RawTreeFile> {
  const content = ctx.fs.readRegularFile
    ? new TextDecoder("utf-8", { fatal: true }).decode(
        await ctx.fs.readRegularFile(absPath, MAX_TEXT_FILE_BYTES),
      )
    : await ctx.fs.readFile(absPath)
  return { content, sha256: sha256Text(content) }
}

type TreeReading = {
  ctx: Ctx
  rootDir: string
  files: Record<string, RawTreeFile>
  symlinks: string[]
  fileCount: number
}

async function readFolder(reading: TreeReading, relDir: string): Promise<void> {
  const { ctx, rootDir } = reading
  const absDir = relDir === "" ? rootDir : join(rootDir, relDir)
  const kind = await folderKind(ctx, absDir)
  if (kind === "symlink") reading.symlinks.push(relDir || ".")
  if (kind !== "directory") return

  const entries = await ctx.fs.entries(absDir)
  entries.sort((a, b) => byCode(a.name, b.name))
  for (const entry of entries) {
    if (entry.name === ".DS_Store") continue
    await readEntry(reading, relDir === "" ? entry.name : `${relDir}/${entry.name}`, entry.kind)
  }
}

async function readEntry(reading: TreeReading, relPath: string, listed: EntryKind): Promise<void> {
  const absPath = join(reading.rootDir, relPath)
  const kind = await entryKind(reading.ctx, absPath, listed)
  if (kind === "symlink") reading.symlinks.push(relPath)
  if (kind === "directory") await readFolder(reading, relPath)
  if (kind !== "file") return
  if (++reading.fileCount > MAX_TREE_FILES) {
    throw new Error(`Folder exceeds ${MAX_TREE_FILES} files limit: ${reading.rootDir}`)
  }
  reading.files[relPath] = await readTreeFile(reading.ctx, absPath)
}

/**
 * Reads all regular text files under `rootDir` through `ctx.fs`, refusing symlinks (OFS §2).
 */
export async function readTreeFilesSafe(
  ctx: Ctx,
  rootDir: string,
): Promise<{
  files: Record<string, RawTreeFile>
  symlinks: string[]
  treeDigest: string
}> {
  const reading: TreeReading = { ctx, rootDir, files: {}, symlinks: [], fileCount: 0 }
  await readFolder(reading, "")
  const { files, symlinks } = reading
  return { files, symlinks, treeDigest: computeRecordTreeDigest(files) }
}
