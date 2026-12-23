import { lstat, realpath } from "node:fs/promises"
import { isAbsolute, join, relative, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { fingerprint, type ProductContext } from "./library-files.ts"

export const encode = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

export function isWithin(root: string, dir: string) {
  const name = relative(root, dir)
  return name === "" || (name !== ".." && !name.startsWith(`..${sep}`) && !isAbsolute(name))
}

export async function libraryDir(ctx: Ctx, repo: RepoRef, create = false) {
  const root = await realpath(repo.root)
  const base = join(ctx.home, "product-library")
  const dir = join(base, fingerprint(root))
  if (isWithin(root, dir) || isWithin(repo.root, dir))
    throw new Error("The private Product library must be outside the checkout.")
  if (!ctx.fs.assertSafeDirectory)
    throw new Error("Cannot verify the private Product library folder.")
  await ctx.fs.assertSafeDirectory(dir)
  if (create) {
    for (const path of [base, dir]) {
      await ctx.fs.assertSafeDirectory(path)
      await ctx.fs.mkdir(path, { mode: 0o700 })
      await ctx.fs.assertSafeDirectory(path)
    }
  }
  return dir
}

export async function readPrivate(ctx: Ctx, path: string, limit: number) {
  if (!ctx.fs.readRegularFile) throw new Error("Cannot safely read private Product data.")
  try {
    return Buffer.from(await ctx.fs.readRegularFile(path, limit)).toString("utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

export async function readSourcePath(ctx: Ctx, dir: string, context: ProductContext | null) {
  if (!context?.sourceKey) return undefined
  const raw = await readPrivate(ctx, join(dir, `source-${context.sourceKey}`), 8192)
  return context.mode === "linked" ? parseLinkedSource(raw)?.folder : (raw ?? undefined)
}

export type LinkedSource = { folder: string; directory: string; product: string }

function validLinkedSource(source: Partial<LinkedSource> | null): source is LinkedSource {
  if (!source || typeof source.folder !== "string" || !isAbsolute(source.folder)) return false
  return typeof source.directory === "string" && typeof source.product === "string"
}

export function parseLinkedSource(raw: string | null): LinkedSource | null {
  if (raw === null) return null
  const source = JSON.parse(raw) as Partial<LinkedSource> | null
  if (!validLinkedSource(source)) throw new Error("The linked MakeKit copy is invalid.")
  return { folder: source.folder, directory: source.directory, product: source.product }
}

export async function directoryIdentity(folder: string) {
  const stat = await lstat(folder, { bigint: true })
  if (!stat.isDirectory()) throw new Error("Choose a MakeKit folder.")
  return `${stat.dev}:${stat.ino}`
}

export async function writeSourcePath(
  ctx: Ctx,
  repo: RepoRef,
  key: string,
  source: string,
  link?: LinkedSource,
) {
  if (Buffer.byteLength(source) > 4096) throw new Error("The MakeKit folder path is too long.")
  if (isWithin(source, ctx.home))
    throw new Error("The private Product library must be outside the MakeKit folder.")
  const dir = await libraryDir(ctx, repo, true)
  await ctx.fs.atomicWrite(join(dir, `source-${key}`), link ? encode(link) : source, {
    mode: 0o600,
  })
}
