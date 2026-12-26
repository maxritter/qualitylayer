// What `qualitylayer factory` and `qualitylayer component` share: their argument reading, the
// checkout they work on, the files they write there, and how a refusal, a table and a schema are
// printed.
import { resolve } from "node:path"
import { getSchemaText, listSchemaNames, putFile, sha256Text } from "../../core/factory/index.ts"
import { checkoutIdOf } from "../../core/factory-runtime/paths.ts"
import { resolveRepo } from "../../core/paths.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { FactoryDiagnostic } from "../../factory-contracts.ts"

export const bad = (message: string) => err({ code: "bad_args", message })

/** A thrown refusal as this command's own reply. */
export const badCause = (cause: unknown) =>
  bad(cause instanceof Error ? cause.message : String(cause))

export function flagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag)
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined
}

export function positionalArgs(args: string[], valueFlags: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === undefined) continue
    if (valueFlags.includes(arg)) {
      i++
      continue
    }
    if (arg.startsWith("-")) continue
    out.push(arg)
  }
  return out
}

/** The checkout a command works on: its root and the names its records carry. */
export type CheckoutScope = { root: string; projectId: string; checkoutId: string }

export async function resolveScope(ctx: Ctx): Promise<CheckoutScope> {
  const repo = await resolveRepo(ctx)
  const root = repo.ok ? repo.data.root : ctx.env.cwd()
  const projectId = repo.ok ? repo.data.id : `dir-${sha256Text(resolve(root)).slice(0, 12)}`
  return { root, projectId, checkoutId: checkoutIdOf(root) }
}

export function formatTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)))
  const formatRow = (cols: readonly string[]) =>
    cols
      .map((cell, i) => (i === cols.length - 1 ? cell : cell.padEnd(widths[i] ?? 0)))
      .join("  ")
      .trimEnd()
  return [formatRow(headers), ...rows.map(formatRow)].join("\n")
}

/** Writes a draft's files under `dir` of the checkout and names them. */
export async function writeDraftFilesTo(
  ctx: Ctx,
  checkoutRoot: string,
  dir: string,
  files: ReadonlyArray<{ relPath: string; content: string }>,
): Promise<string[]> {
  const written: string[] = []
  for (const file of files) {
    const rel = `${dir}/${file.relPath}`
    await putFile(ctx, checkoutRoot, rel, file.content)
    written.push(rel)
  }
  return written
}

/** Diagnostics as a refusal's errors; `fallbackHint` stands where a diagnostic brings no hint of its own. */
export function validationFailed(
  message: string,
  diagnostics: readonly FactoryDiagnostic[],
  fallbackHint = "",
) {
  return err({
    code: "validation_failed",
    message,
    errors: diagnostics.map((d) => ({
      line: d.line ?? 1,
      rule: d.code,
      message: `${d.file}: ${d.message}`,
      fix_hint: d.hint ?? fallbackHint,
      severity: d.severity,
    })),
  })
}

/** `schema [name | --list]`: the names, or one schema as it is shipped. */
export async function schemaReply(args: string[], defaultName: string): Promise<Result<unknown>> {
  if (args.includes("--list")) {
    return ok({ schemas: listSchemaNames() })
  }
  const name = positionalArgs(args, [])[0] ?? defaultName
  const found = getSchemaText(name)
  if (!found) {
    return bad(`Unknown schema "${name}". Available: ${listSchemaNames().join(", ")}`)
  }
  return {
    ok: true,
    data: { name, path: found.path, schema: JSON.parse(found.text) as unknown },
    terminalText: found.text,
  }
}
