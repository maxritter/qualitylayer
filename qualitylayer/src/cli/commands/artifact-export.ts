// `artifact export <name> --format html|pdf|png|markdown`: the App's Export, written to a file.

import { artifactMeta } from "../../core/artifact/format.ts"
import type { LastingRead } from "../../core/artifact/lasting.ts"
import type { ArtifactFile } from "../../core/artifact/store.ts"
import { failure } from "../../core/artifact/workspace.ts"
import { artifactExportInput, preparePages } from "../../core/export/prepare.ts"
import type { ExportFormat, ExportPage } from "../../core/export/types.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { withoutNotice } from "../../workflow/notice.ts"
import { designPages, isDesign } from "./artifact-design.ts"
import { loadShotHtml } from "./artifact-render.ts"
import {
  type ArtifactFlags,
  badArgs,
  locateArtifact,
  pageOf,
  type Where,
} from "./artifact-shared.ts"
import { taskOfHome } from "./artifact-stop-page.ts"
import { writeExport } from "./export-output.ts"

const FORMATS: readonly string[] = ["html", "pdf", "png", "markdown"]
const APP_FLAGS = ["format", "all-pages", "state", "section"]

/** Without any of the App's options, `artifact export` stays the one page's HTML it always was. */
export const isAppExport = (flags: ArtifactFlags) =>
  APP_FLAGS.some((flag) => flags[flag] !== undefined)

type Asked = { format: ExportFormat; all: boolean; section?: string; state?: string }

function readAsked(flags: ArtifactFlags): Result<Asked> {
  const { format = "html", page, state, section, out } = flags
  if (typeof format !== "string" || !FORMATS.includes(format))
    return badArgs("--format is html, pdf, png or markdown")
  if ([page, state, section, out].includes(true))
    return badArgs("--page, --state, --section and --out each need a value")
  const all = flags["all-pages"] !== undefined
  const narrowed = [page, state, section].some((each) => each !== undefined)
  if (all && (flags["all-pages"] !== true || narrowed))
    return badArgs(
      "--all-pages exports every page as it opens; use it without --page, --state and --section",
    )
  return ok({
    format: format as ExportFormat,
    all,
    ...(typeof section === "string" ? { section } : {}),
    ...(typeof state === "string" ? { state } : {}),
  })
}

type Exported = { title: string; pages: ExportPage[] }

async function htmlPages(
  ctx: Ctx,
  entry: ArtifactFile,
  title: string | undefined,
  flags: ArtifactFlags,
  asked: Asked,
  task: Task | null,
): Promise<Result<Exported>> {
  const names = asked.all && entry.folder ? entry.folder.pages : [flags.page]
  const files: (ArtifactFile & { title: string })[] = []
  for (const name of names) {
    const page = pageOf(entry, name)
    if (!page.ok) return page
    const meta = artifactMeta(await ctx.fs.readFile(page.data.path), entry.name)
    files.push({ ...page.data, title: meta.title })
  }
  const { width, title: own } = artifactMeta(await ctx.fs.readFile(entry.path), entry.name)
  const { section, state } = asked
  const pages = await preparePages(
    files,
    async (file) => {
      const page = files.find((each) => each.file === file)
      const read = page && (await loadShotHtml(ctx, page, undefined, task))
      if (read && !read.ok) throw Error(read.error.message)
      return read && withoutNotice(read.data.html)
    },
    { width: width ?? 1280, ...(section ? { section } : {}), ...(state ? { state } : {}) },
  )
  return ok({ title: title ?? own, pages })
}

async function readPages(
  ctx: Ctx,
  found: { entry: ArtifactFile; lasting?: LastingRead },
  flags: ArtifactFlags,
  asked: Asked,
  task: Task | null,
): Promise<Result<Exported>> {
  const title = found.lasting?.config.title
  if (!isDesign(found.entry)) return htmlPages(ctx, found.entry, title, flags, asked, task)
  if (flags.page || asked.state)
    return badArgs("Name a design's screen with --section screen:<id>[:<variant>], or --all-pages")
  const pages = await designPages(found.entry, title ?? found.entry.name, asked)
  return pages.ok ? ok({ title: title ?? found.entry.name, pages: pages.data }) : pages
}

export async function exportCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const asked = readAsked(flags)
  if (!asked.ok) return asked
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  try {
    const read = await readPages(
      ctx,
      found.data,
      flags,
      asked.data,
      taskOfHome(at, found.data.home),
    )
    if (!read.ok) return read
    const { title, pages } = read.data
    const input = await artifactExportInput(title, asked.data.format, pages)
    const written = await writeExport(ctx, input, flags.out)
    return written.ok
      ? ok({
          artifact: found.data.entry.name,
          ...written.data,
          pages: pages.map((page) => page.title),
        })
      : written
  } catch (cause) {
    return failure(cause)
  }
}
