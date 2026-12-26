// What a path in a checkout holds, as one value, whatever it is: a file, a link or a submodule.

import { createHash } from "node:crypto"
import { join, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"

const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex")

const bytesOf = async (ctx: Ctx, path: string) =>
  digest(ctx.fs.readBytes ? await ctx.fs.readBytes(path) : await ctx.fs.readFile(path))

/** Where a link points, with the bytes of the file it leads to; a folder behind it is not walked. */
async function linkRevision(ctx: Ctx, path: string): Promise<string> {
  const target = (await ctx.fs.readlink?.(path)) ?? ""
  return digest(JSON.stringify([target, await bytesOf(ctx, path).catch(() => null)]))
}

/** The submodules among the changes `git diff --raw -z` names. */
export function submodulesIn(raw: string): string[] {
  const fields = raw.split("\0")
  return fields.flatMap((field, at) =>
    /^:\d{6} 160000 /.test(field) && fields[at + 1] ? [fields[at + 1] as string] : [],
  )
}

/** A repository's commit and every file its checkout holds otherwise, its own submodules too. */
async function checkoutRevision(ctx: Ctx, root: string): Promise<string> {
  const read = async (...args: string[]) => {
    const run = await ctx.git.run(root, args, { childRepository: true, fresh: true })
    if (run.code === 0) return run.stdout
    throw new Error(`Git could not read the submodule ${root}: ${run.stderr.trim().split("\n")[0]}`)
  }
  const head = await read("rev-parse", "HEAD")
  const changed = await read("diff", "--raw", "-z", "--no-renames", "--abbrev=40", "HEAD")
  const untracked = await read("ls-files", "--others", "--exclude-standard", "-z")
  const paths = [
    ...changed.split("\0").filter((field) => field !== "" && !field.startsWith(":")),
    ...untracked.split("\0").filter(Boolean),
  ]
  const contents: [string, string][] = []
  for (const path of paths) contents.push([path, await fileRevision(ctx, join(root, path))])
  return digest(JSON.stringify([head, changed, contents]))
}

/**
 * One value for what a path holds now: a file's bytes, where a link points, a submodule's checkout.
 * A plain folder has none of its own, nor has another repository that git names here (`clone/`) and
 * takes no file of.
 */
export async function fileRevision(ctx: Ctx, path: string): Promise<string> {
  const entry = await ctx.fs.lstat?.(path)
  if (entry?.kind === "symlink") return linkRevision(ctx, path)
  if (entry?.kind === "directory") {
    const submodule = !path.endsWith(sep) && (await ctx.fs.exists(join(path, ".git")))
    return submodule ? checkoutRevision(ctx, path) : "folder"
  }
  return (await ctx.fs.exists(path)) ? bytesOf(ctx, path) : "missing"
}
