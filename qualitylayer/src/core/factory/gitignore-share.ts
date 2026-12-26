// The .gitignore lines that share factories, components and pages while runtime files stay ignored.
import type { Ctx } from "../../ctx.ts"
import { resolveContainedPath } from "../factory-runtime/paths.ts"
import { sha256Text } from "./components/digest.ts"

export const SUGGESTED_GITIGNORE_PATCH = [
  "/.qualitylayer/*",
  "!/.qualitylayer/factories/",
  "!/.qualitylayer/factories/**",
  "!/.qualitylayer/components/",
  "!/.qualitylayer/components/**",
  "!/.qualitylayer/pages/",
  "!/.qualitylayer/pages/**",
].join("\n")

export async function readGitignore(ctx: Ctx, root: string) {
  const path = resolveContainedPath(root, ".gitignore", { allowMissingLeaf: true })
  if (!(await ctx.fs.exists(path))) return { path, content: "", digest: null }
  const content = await ctx.fs.readFile(path)
  return { path, content, digest: sha256Text(content) }
}

export function sharedGitignore(existing: string): string {
  const lines = existing.replace(/\r\n?/g, "\n").split("\n")
  const filtered = lines.filter((line) => {
    const trimmed = line.trim()
    return (
      trimmed !== "/.qualitylayer/" &&
      trimmed !== ".qualitylayer/" &&
      !SUGGESTED_GITIGNORE_PATCH.split("\n").includes(trimmed)
    )
  })
  while (filtered.length > 0 && filtered.at(-1) === "") filtered.pop()
  const block = [
    "# QualityLayer: share team factories, components & pages while keeping runtime data ignored",
    SUGGESTED_GITIGNORE_PATCH,
  ]
  return `${filtered.length > 0 ? `${filtered.join("\n")}\n\n` : ""}${block.join("\n")}\n`
}

/**
 * Updates `<checkoutRoot>/.gitignore` safely so `.qualitylayer/factories/**`,
 * `.qualitylayer/components/**` and `.qualitylayer/pages/**` are visible to Git while runtime files
 * remain ignored.
 */
export async function applyGitignoreVisibilityPatch(
  ctx: Ctx,
  checkoutRoot: string,
): Promise<{ applied: true; content: string; gitignorePath: string }> {
  const { path: gitignorePath, content } = await readGitignore(ctx, checkoutRoot)
  const next = sharedGitignore(content)
  await ctx.fs.atomicWrite(gitignorePath, next)
  return { applied: true, content: next, gitignorePath }
}
