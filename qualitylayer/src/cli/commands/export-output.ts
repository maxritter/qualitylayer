// Where an export by command is written; the App hands the same file to the browser.

import { writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import type { ExportInput } from "../../core/export/types.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

function extensionOf({ format, pages }: Pick<ExportInput, "format" | "pages">): string {
  if (format === "markdown") return "zip"
  return format === "png" && pages.length > 1 ? "zip" : format
}

/** `--out`, or the export's own name in this folder. A file that exists is never replaced. */
async function outputPath(
  ctx: Ctx,
  input: ExportInput,
  out: string | true | undefined,
): Promise<Result<string>> {
  const extension = extensionOf(input)
  if (typeof out === "string" && !out.toLowerCase().endsWith(`.${extension}`))
    return bad(`This export is a .${extension} file; give --out a name that ends in it`)
  const name = typeof out === "string" ? out : `${input.name}.${extension}`
  const path = resolve(ctx.env.cwd(), name)
  return (await ctx.fs.exists(path))
    ? bad(`${path} already exists; choose another --out`)
    : ok(path)
}

export async function writeExport(ctx: Ctx, input: ExportInput, out: string | true | undefined) {
  const path = await outputPath(ctx, input, out)
  if (!path.ok) return path
  const { exportFile } = await import("../../server/export-files.ts")
  const made = await exportFile(ctx, input)
  if (!made.ok) return made
  await ctx.fs.mkdir(dirname(path.data))
  await writeFile(path.data, Buffer.from(made.data.base64, "base64"), { flag: "wx" })
  const { warning } = made.data
  return ok({ path: path.data, format: input.format, ...(warning ? { warning } : {}) })
}
