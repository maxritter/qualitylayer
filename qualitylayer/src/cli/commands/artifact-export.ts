// `artifact export <name> --format html|pdf|png|markdown`: the App's Export, written to a file.

import { artifactMeta } from "../../core/artifact/format.ts"
import type { ArtifactFile } from "../../core/artifact/store.ts"
import { failure } from "../../core/artifact/workspace.ts"
import { artifactExportInput, preparePages } from "../../core/export/prepare.ts"
import type { ExportFormat, ExportPage } from "../../core/export/types.ts"
import type { SharedArtifact } from "../../core/share/gather.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { withoutNotice } from "../../workflow/notice.ts"
import { designPages, isDesign } from "./artifact-design.ts"
import { loadShotHtml } from "./artifact-render.ts"
import { artifactShareTarget } from "./artifact-share.ts"
import {
  type ArtifactFlags,
  badArgs,
  locateArtifact,
  pageOf,
  type Where,
} from "./artifact-shared.ts"
import { taskOfHome } from "./artifact-stop-page.ts"
import { writeExport, writeHtmlExport } from "./export-output.ts"

const FORMATS: readonly string[] = ["html", "pdf", "png", "markdown"]
const APP_FLAGS = ["format", "all-pages", "state", "section", "comments"]

/** Without any of the App's options, `artifact export` stays the one page's HTML it always was. */
export const isAppExport = (flags: ArtifactFlags) =>
  APP_FLAGS.some((flag) => flags[flag] !== undefined)

type Asked = {
  format: ExportFormat
  all: boolean
  comments: boolean
  section?: string
  state?: string
  page?: string
  out?: string
}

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
    comments: flags.comments === true,
    ...(typeof section === "string" ? { section } : {}),
    ...(typeof state === "string" ? { state } : {}),
    ...(typeof page === "string" ? { page } : {}),
    ...(typeof out === "string" ? { out } : {}),
  })
}

type Found = SharedArtifact
type Exported = { title: string; pages: ExportPage[] }

async function htmlPages(
  ctx: Ctx,
  { entry, lasting }: Found,
  asked: Asked,
  task: Task | null,
): Promise<Result<Exported>> {
  const names = asked.all && entry.folder ? entry.folder.pages : [asked.page]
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
  return ok({ title: lasting?.config.title ?? own, pages })
}

async function readPages(
  ctx: Ctx,
  found: Found,
  asked: Asked,
  task: Task | null,
): Promise<Result<Exported>> {
  if (!isDesign(found.entry)) return htmlPages(ctx, found, asked, task)
  if (asked.page || asked.state)
    return badArgs("Name a design's screen with --section screen:<id>[:<variant>], or --all-pages")
  const title = found.lasting?.config.title ?? found.entry.name
  const pages = await designPages(found.entry, title, asked)
  return pages.ok ? ok({ title, pages: pages.data }) : pages
}

/** The artifact as it is, not a part of it: that file can be opened in QualityLayer again. */
const isWhole = (entry: ArtifactFile, { format, all, section, state, page }: Asked): boolean =>
  format === "html" &&
  [section, state, page].every((part) => part === undefined) &&
  (all || entry.folder === undefined)

async function writeAsked(
  ctx: Ctx,
  at: Where,
  found: Found,
  asked: Asked,
): Promise<Result<Record<string, unknown>>> {
  const { out, comments } = asked
  if (isWhole(found.entry, asked))
    return writeHtmlExport(ctx, await artifactShareTarget(ctx, at, found), { out, comments })
  if (comments)
    return badArgs("--comments goes with a whole artifact as HTML; a folder's needs --all-pages")
  const read = await readPages(ctx, found, asked, taskOfHome(at, found.home))
  if (!read.ok) return read
  const { title, pages } = read.data
  const input = await artifactExportInput(title, asked.format, pages)
  const written = await writeExport(ctx, input, out)
  return written.ok ? ok({ ...written.data, pages: pages.map((page) => page.title) }) : written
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
    const written = await writeAsked(ctx, at, found.data, asked.data)
    return written.ok ? ok({ artifact: found.data.entry.name, ...written.data }) : written
  } catch (cause) {
    return failure(cause)
  }
}
