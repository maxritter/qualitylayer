// The name a finding is settled by (`done --leave "finding:…"`). It holds the text of the finding's own
// lines: it stays while the code around it moves, and another secret, or a function that got worse, on
// the same line of the same file is another finding, which the old reason does not cover.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"

type Placed = { id: string; rule: string; path: string; line: number; message: string }

/** Short on purpose: a line may hold a secret, and nobody can work back to it from this. */
const nameOf = (parts: readonly string[]): string =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 8)

export async function named<T extends Placed & { endLine?: number }>(
  ctx: Ctx,
  root: string,
  findings: readonly T[],
): Promise<T[]> {
  const texts = new Map<string, string[]>()
  for (const { path } of findings)
    if (!texts.has(path))
      texts.set(path, (await ctx.fs.readFile(join(root, path)).catch(() => "")).split("\n"))
  return findings.map((finding) => {
    const { rule, path, line, endLine = line, message } = finding
    const text = (texts.get(path) ?? []).slice(line - 1, endLine).join("\n")
    return { ...finding, id: nameOf([rule, path, message, text]) }
  })
}
