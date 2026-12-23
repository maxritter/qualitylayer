// `plan export --format` and `verify export --format`: the App's Export of the Plan and the Review.

import { failure } from "../../core/artifact/workspace.ts"
import type { ExportFormat } from "../../core/export/types.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { writeExport } from "./export-output.ts"
import { parseArgs, requireTask } from "./shared.ts"

const FORMATS: readonly string[] = ["html", "pdf", "markdown"]

export const documentExportUsage = (step: "plan" | "verify") =>
  `qualitylayer ${step} export --format html|pdf|markdown [--out <file>] [--task <task>] (the App's Export of the ${step === "plan" ? "Plan" : "Review"}; Markdown comes as a .zip with its pictures; needs Chrome)`

export async function documentExportCmd(
  ctx: Ctx,
  step: "plan" | "verify",
  rest: string[],
): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(rest, ["format", "out"])
  const { format, out, ...others } = flags
  const extra = positional.length + Object.keys(others).length
  if (extra > 0 || out === true || typeof format !== "string" || !FORMATS.includes(format))
    return err({ code: "bad_args", message: `usage: ${documentExportUsage(step)}` })
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const { documentExportInput } = await import("../../server/document-export.ts")
  try {
    const input = await documentExportInput(ctx, task.data, step, format as ExportFormat)
    if (!input.ok) return input
    const written = await writeExport(ctx, input.data, out)
    return written.ok ? ok({ task: task.data.slug, ...written.data }) : written
  } catch (cause) {
    return failure(cause)
  }
}
