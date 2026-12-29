// Where an export by command is written; the App hands the same file to the browser.

import { writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { documentTitle, exportName } from "../../core/export/prepare.ts"
import type { ExportInput } from "../../core/export/types.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { ShareChoice, ShareTarget } from "../../server/share-page.ts"
import { holdsWords, onlyHereWords, warningWords } from "./share.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

function extensionOf({ format, pages }: Pick<ExportInput, "format" | "pages">): string {
  if (format === "markdown") return "zip"
  return format === "png" && pages.length > 1 ? "zip" : format
}

/** `--out`, or the export's own name in this folder. A file that exists is never replaced. */
async function outputPath(
  ctx: Ctx,
  input: Pick<ExportInput, "format" | "pages" | "name">,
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

/** A Plan and a result of one task are two files, named as the App and the other formats name them. */
function titleOf(target: ShareTarget, title: string): string {
  if (!("stop" in target) || target.stop.kind === "stage") return title
  return documentTitle(title, target.stop.kind === "plan" ? "plan" : "verify")
}

/**
 * The whole page as HTML, with the data that lets QualityLayer open it again: the file Share gives.
 * That data is not seen in a browser, so the reply names what it holds and a key in it.
 */
export async function writeHtmlExport(
  ctx: Ctx,
  target: ShareTarget,
  { out, ...choice }: ShareChoice & { out: string | undefined },
) {
  const { sharedFile, shareState } = await import("../../server/share.ts")
  const state = await shareState(ctx, target, choice)
  if (!state.ok) return state
  const made = await sharedFile(ctx, target, choice)
  if (!made.ok) return made
  const { html, title, pages, source } = made.data
  const warning = [state.data.warning, made.data.warning].filter(Boolean).join(" ")
  const name = exportName(titleOf(target, title))
  const path = await outputPath(ctx, { format: "html", pages: [], name }, out)
  if (!path.ok) return path
  await ctx.fs.mkdir(dirname(path.data))
  await writeFile(path.data, html, { flag: "wx" })
  const only = source ? onlyHereWords(state.data.contents, "<file>") : ""
  return ok({
    path: path.data,
    format: "html",
    pages,
    ...(source ? { holds: holdsWords(state.data.contents) } : {}),
    ...(only ? { message: only } : {}),
    ...(warning ? { warning: warningWords(state.data, warning) } : {}),
  })
}
