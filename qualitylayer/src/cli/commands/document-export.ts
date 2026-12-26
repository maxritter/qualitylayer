// `plan export --format` and `verify export --format`: the App's Export of the Plan and the Review.

import { failure } from "../../core/artifact/workspace.ts"
import type { ExportFormat } from "../../core/export/types.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { writeExport, writeHtmlExport } from "./export-output.ts"
import { parseArgs, requireTask } from "./shared.ts"

const FORMATS: readonly string[] = ["html", "pdf", "markdown"]

export const documentExportUsage = (step: "plan" | "verify") =>
  `qualitylayer ${step} export --format html|pdf|markdown [--out <file>] [--comments] [--task <task>] (the App's Export of the ${step === "plan" ? "Plan" : "Review"}; the HTML file opens again with open-shared, and --comments adds the open comments to it; Markdown comes as a .zip with its pictures; needs Chrome)`

async function htmlExport(
  ctx: Ctx,
  task: Task,
  step: "plan" | "verify",
  choice: { out: string | undefined; comments: boolean },
): Promise<Result<unknown>> {
  const { targetOfStop } = await import("../../server/share-target.ts")
  const target = await targetOfStop(ctx, task, step)
  if (!target.ok) return target
  const written = await writeHtmlExport(ctx, target.data, choice)
  return written.ok ? ok({ task: task.slug, ...written.data }) : written
}

async function writeDocument(
  ctx: Ctx,
  task: Task,
  step: "plan" | "verify",
  { format, ...choice }: { format: ExportFormat; out: string | undefined; comments: boolean },
): Promise<Result<unknown>> {
  if (format === "html") return htmlExport(ctx, task, step, choice)
  const { documentExportInput } = await import("../../server/document-export.ts")
  const input = await documentExportInput(ctx, task, step, format)
  if (!input.ok) return input
  const written = await writeExport(ctx, input.data, choice.out)
  return written.ok ? ok({ task: task.slug, ...written.data }) : written
}

export async function documentExportCmd(
  ctx: Ctx,
  step: "plan" | "verify",
  rest: string[],
): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(rest, ["format", "out"])
  const { format, out, ...others } = flags
  // Only the HTML file has a place for comments.
  const allowed = format === "html" ? ["comments"] : []
  const unknown = Object.keys(others).filter((flag) => !allowed.includes(flag))
  const extra = positional.length + unknown.length
  if (extra > 0 || out === true || typeof format !== "string" || !FORMATS.includes(format))
    return err({ code: "bad_args", message: `usage: ${documentExportUsage(step)}` })
  const task = await requireTask(ctx)
  if (!task.ok) return task
  try {
    return await writeDocument(ctx, task.data, step, {
      format: format as ExportFormat,
      out,
      comments: others.comments === true,
    })
  } catch (cause) {
    return failure(cause)
  }
}
