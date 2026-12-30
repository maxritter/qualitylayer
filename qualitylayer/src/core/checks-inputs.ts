// Repository input inventory for check freshness proofs.

import { dirname, join, resolve } from "node:path"
import type { Ctx } from "../ctx.ts"
import { fileRevision } from "./gate/revision.ts"

/** A link's identity and current terminal content, with no directory walk or cycle following. */
export async function inputEntry(ctx: Ctx, absolute: string): Promise<unknown> {
  if (!ctx.fs.lstat) throw new Error("Filesystem entry metadata is unavailable")
  const links: [string, number][] = []
  let current = absolute
  for (let depth = 0; depth <= 40; depth++) {
    const entry = await ctx.fs.lstat(current)
    if (entry === null) {
      if (links.length > 0) throw new Error(`Dangling link at ${absolute}; restore its target`)
      return { kind: "missing" }
    }
    if (entry.kind === "symlink") {
      if (!ctx.fs.readlink) throw new Error(`Link metadata is unavailable for ${absolute}`)
      const target = await ctx.fs.readlink(current)
      links.push([target, entry.mode & 0o111])
      current = resolve(dirname(current), target)
      continue
    }
    if (entry.kind !== "file")
      throw new Error(
        `Cannot prove ${entry.kind} input at ${absolute}; use a regular file or initialized Git submodule`,
      )
    return {
      kind: links.length > 0 ? "symlink" : "file",
      links,
      revision: await fileRevision(ctx, current),
      executable: entry.mode & 0o111,
    }
  }
  throw new Error(`Link chain at ${absolute} exceeds 40 links; remove the cycle or shorten it`)
}

const NONE: ReadonlySet<string> = new Set()

/** Not another repository that lies here (`clone/`) and is no submodule: git takes no file of that. */
const isOwn = (path: string): boolean => path !== "" && !path.endsWith("/")

async function gitlinkEntry(ctx: Ctx, absolute: string, depth: number): Promise<unknown> {
  const entry = await ctx.fs.lstat?.(absolute)
  const marker = await ctx.fs.lstat?.(join(absolute, ".git"))
  if (entry?.kind !== "directory" || (marker?.kind !== "file" && marker?.kind !== "directory"))
    throw new Error(
      `Submodule ${absolute} is uninitialized; initialize it locally before recording check proof`,
    )
  const head = await ctx.git.run(absolute, ["rev-parse", "--verify", "HEAD"], {
    childRepository: true,
  })
  if (head.code !== 0 || !/^[0-9a-f]{40,64}$/.test(head.stdout.trim()))
    throw new Error(`Submodule revision is unavailable at ${absolute}; restore its checkout`)
  return {
    kind: "gitlink",
    head: head.stdout.trim(),
    executable: entry.mode & 0o111,
    contents: await repositoryInputs(ctx, absolute, NONE, depth + 1),
  }
}

/** What the files of a checkout hold, without `others`. Parent queries keep their namespace/index; modules use their own actual checkout. */
export async function repositoryInputs(
  ctx: Ctx,
  root: string,
  others: ReadonlySet<string>,
  depth = 0,
): Promise<unknown[]> {
  if (depth > 32) throw new Error(`Submodule nesting exceeds 32 levels at ${root}`)
  const options = depth > 0 ? ({ childRepository: true } as const) : undefined
  const files = await ctx.git.run(
    root,
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    options,
  )
  const staged = await ctx.git.run(root, ["ls-files", "--stage", "-z"], options)
  if (files.code !== 0 || staged.code !== 0)
    throw new Error(`Git input inventory is unavailable at ${root}`)
  const modules = new Set<string>()
  for (const entry of staged.stdout.split("\0")) {
    const link = entry.match(/^160000 [0-9a-f]+ [0-3]\t(.+)$/s)
    if (link?.[1]) modules.add(link[1])
  }
  const paths = new Set([...files.stdout.split("\0").filter(isOwn), ...modules])
  const contents: unknown[] = []
  for (const path of [...paths].sort((a, b) => a.localeCompare(b))) {
    if (depth === 0 && path.startsWith("docs/plans/")) continue
    if (depth === 0 && others.has(path)) continue
    const absolute = join(root, path)
    contents.push([
      path,
      modules.has(path)
        ? await gitlinkEntry(ctx, absolute, depth)
        : await inputEntry(ctx, absolute),
    ])
  }
  return contents
}
