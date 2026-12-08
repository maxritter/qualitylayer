// Minimal document reader check: verifies a Markdown document exists and is readable.
// Rigid doc-schema refusal validators and dual `agents/*` mirror-doc policing were removed in v15.

import { join, relative, resolve, sep } from "node:path"
import { type Ctx, err, ok, type Result, type ValidationError } from "../../ctx.ts"
import { agentRoleOf, roleOf } from "./names.ts"
import type { DocSchema } from "./schema.ts"

export type ValidationReport = { valid: boolean; doc: string; errors: ValidationError[] }

/** Thin non-refusing compatibility shim: plain Markdown content is accepted as written. */
export function validateContent(
  _markdown: string,
  _schema?: DocSchema,
  _other?: unknown,
): ValidationError[] {
  return []
}

function resolveDocName(ctx: Ctx, taskDir: string, docName: string): string {
  return (
    [taskDir, ctx.env.cwd()]
      .map((base) => relative(taskDir, resolve(base, docName)).split(sep).join("/"))
      .find((candidate) => roleOf(candidate) !== null || agentRoleOf(candidate) !== null) ?? docName
  )
}

/**
 * Minimal check that `docName` exists and can be read in `taskDir`.
 * Returns `valid: true, errors: []` for any readable file — no rigid schema refusals
 * and no dual `agents/*` mirror-doc policing.
 */
export async function validateDoc(
  ctx: Ctx,
  taskDir: string,
  docName: string,
  _options: { runtimeDir?: string } = {},
): Promise<Result<ValidationReport>> {
  const name = resolveDocName(ctx, taskDir, docName)
  const filePath = join(taskDir, name)
  if (!(await ctx.fs.exists(filePath))) {
    return err({ code: "bad_args", message: `${name} does not exist yet` })
  }
  try {
    await ctx.fs.readFile(filePath)
  } catch (cause) {
    return err({
      code: "bad_args",
      message: `could not read ${name}: ${cause instanceof Error ? cause.message : String(cause)}`,
    })
  }
  return ok({ valid: true, doc: name, errors: [] })
}
