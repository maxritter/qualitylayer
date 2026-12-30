// The name a finding is settled by (`done --leave "finding:…"`). A security scan's holds the text of the
// finding's own lines: it stays while the code around it moves, and another secret on the same line is
// another finding, which the old reason does not cover. A code health hint's holds what it is about and
// never its count, so the reason stays when the function or the file is edited again.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { aboutWholeFile, symbolOf } from "./introduced-match.ts"

type Placed = { id: string; rule: string; path: string; line: number; message: string }

/** Short on purpose: a line may hold a secret, and nobody can work back to it from this. */
const nameOf = (parts: readonly string[]): string =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 8)

async function linesOf(
  ctx: Ctx,
  root: string,
  findings: readonly Placed[],
): Promise<Map<string, string[]>> {
  const texts = new Map<string, string[]>()
  for (const { path } of findings)
    if (!texts.has(path))
      texts.set(path, (await ctx.fs.readFile(join(root, path)).catch(() => "")).split("\n"))
  return texts
}

/**
 * Each code health hint by its rule, its file and the function it names, without the count. One that
 * names no function goes by its first line; several of one name count from the top of the file.
 */
export async function namedHints<T extends Placed>(
  ctx: Ctx,
  root: string,
  hints: readonly T[],
): Promise<T[]> {
  const texts = await linesOf(ctx, root, hints)
  const seen = new Map<string, number>()
  const ids = new Map<T, string>()
  for (const hint of [...hints].sort((a, b) => a.line - b.line)) {
    const { rule, path, line, message } = hint
    const first = aboutWholeFile(rule) ? "" : (texts.get(path)?.[line - 1]?.trim() ?? "")
    const parts = [rule, path, symbolOf(message) || first]
    const key = JSON.stringify(parts)
    const nth = (seen.get(key) ?? 0) + 1
    seen.set(key, nth)
    ids.set(hint, nameOf([...parts, String(nth)]))
  }
  return hints.map((hint) => ({ ...hint, id: ids.get(hint) ?? hint.id }))
}

/**
 * Each finding once, by its name. The same line at several places, a test key in a list of fixtures, is
 * one finding that says so: one reason settles it, and the person reads how often it stands there.
 */
async function named<T extends Placed & { endLine?: number }>(
  ctx: Ctx,
  root: string,
  findings: readonly T[],
): Promise<T[]> {
  const texts = await linesOf(ctx, root, findings)
  const same = new Map<string, { finding: T; lines: number[] }>()
  for (const finding of findings) {
    const { rule, path, line, endLine = line, message } = finding
    const text = (texts.get(path) ?? []).slice(line - 1, endLine).join("\n")
    const id = nameOf([rule, path, message, text])
    const known = same.get(id)
    if (known) known.lines.push(line)
    else same.set(id, { finding: { ...finding, id }, lines: [] })
  }
  return [...same.values()].map(({ finding, lines }) =>
    lines.length === 0
      ? finding
      : { ...finding, message: `${finding.message} (the same on ${lineWords(lines)})` },
  )
}

/** The first `max` of them, and how many more there are. */
export async function listed<T extends Placed & { endLine?: number }>(
  ctx: Ctx,
  root: string,
  findings: readonly T[],
  max: number,
): Promise<{ findings: T[]; more?: number }> {
  const all = await named(ctx, root, findings)
  return all.length > max
    ? { findings: all.slice(0, max), more: all.length - max }
    : { findings: all }
}

const lineWords = (lines: readonly number[]): string =>
  lines.length > 3 ? `${lines.length} more lines` : `line ${lines.join(", ")}`

/** The same in another repository of the plan: the reason for one does not cover the other. */
export const elsewhere = <T extends { id: string }>(folder: string, finding: T): T => ({
  ...finding,
  id: nameOf([folder, finding.id]),
})
