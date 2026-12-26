// A shared page becomes an artifact of the chosen project: in `docs/artifacts`, which Git does not
// see, or as the next version of the copy that is here. Everything was checked before; here it only
// finds its place, whole or not at all.

import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import {
  LASTING_CONFIG,
  LASTING_NAME_MAX,
  PROJECT_ARTIFACTS,
  withMeta,
  withTitle,
} from "../artifact/format.ts"
import { readLasting } from "../artifact/lasting.ts"
import { appearing, ensureFolders, taken } from "../artifact/lasting-files.ts"
import { type ArtifactHome, excludeArtifacts, findArtifact } from "../artifact/store.ts"
import { mutateArtifact } from "../artifact/workspace.ts"
import { ensureProjectRegistered, workspaceFolder } from "../artifact/workspace-adopt.ts"
import { exportName } from "../export/prepare.ts"
import { ARTIFACT_SOURCE_MAX_BYTES } from "../home-caps.ts"
import { trimEndCharacters } from "../text-boundaries.ts"
import { type Bundle, type SharedFile, textOf } from "./bundle.ts"
import { type NextCanvas, nextCanvas, type OpenedCanvas, readCanvas } from "./open-canvas.ts"
import { shareRefused } from "./refusal.ts"
import type { SharedComment } from "./types.ts"

export type ProjectHome = Extract<ArtifactHome, { scope: "project" }>

/** What of a shared page becomes an artifact. */
export type OpenedPage = Pick<Bundle, "shape" | "title" | "purpose" | "entry" | "files"> & {
  canvases: Map<string, OpenedCanvas>
  comments: SharedComment[]
}

/** The page of a bundle; `page` stands in for a document, whose page only a reader's browser has. */
export function openedPage(bundle: Bundle, page: string): Result<OpenedPage> {
  const { title, purpose, comments } = bundle
  const canvases = new Map<string, OpenedCanvas>()
  for (const file of bundle.canvases) {
    const canvas = readCanvas(file)
    if (!canvas.ok) return canvas
    canvases.set(file.path.replace(/\.json$/, ""), canvas.data)
  }
  const own = bundle.shape === "text" ? plainPage(page, title) : ok({ ...bundle, title, purpose })
  return own.ok ? ok({ ...own.data, canvases, comments }) : own
}

/** Any other page: itself, as one file. */
export function plainPage(html: string, title: string): Result<OpenedPage> {
  if (!/<html\b/i.test(html))
    return shareRefused("refused", "This is not a web page. Choose the .html file you were sent.")
  const bytes = new TextEncoder().encode(html)
  if (bytes.length > ARTIFACT_SOURCE_MAX_BYTES)
    return shareRefused("too_large", "This page is over 10 MB, the most an artifact page can hold.")
  const entry = "index.html"
  return ok({
    ...{ shape: "page", title, purpose: "", entry, files: [{ path: entry, bytes }] },
    canvases: new Map(),
    comments: [],
  })
}

/** Names with a meaning of their own: a task's pages, a design fixed in a plan, a picture in the chat. */
export const RESERVED = /^(?:page|selection|show-me)-/

/** A free name for the page. The Library's names count too: one name finds one artifact. */
async function freeName(ctx: Ctx, home: ProjectHome, title: string): Promise<string> {
  const plain = trimEndCharacters(exportName(title).slice(0, LASTING_NAME_MAX - 8), "-")
  const base = RESERVED.test(plain) ? `shared-${plain}` : plain || "shared-page"
  const folder = join(home.root, PROJECT_ARTIFACTS)
  for (let count = 1; ; count++) {
    const name = count === 1 ? base : `${base}-${count}`
    const free =
      (await findArtifact(ctx, home, name)) === null &&
      !(await readLasting(home.root, name, { includeDeleted: true })).ok &&
      !(await taken(join(folder, name))) &&
      !(await taken(join(folder, `${name}.html`)))
    if (free) return name
  }
}

/** The page of a folder that is looked at first. */
export const entryOf = ({ shape, entry }: OpenedPage): string =>
  shape === "design" ? "index.html" : entry

export const configText = (page: OpenedPage, before: object = {}): string => {
  const { shape, title, purpose } = page
  const config = {
    ...before,
    v: 1,
    ...(shape === "design" ? { kind: "design" } : {}),
    title,
    purpose,
    entry: entryOf(page),
  }
  return `${JSON.stringify(config, null, 2)}\n`
}

/** A design outside the Library is looked at as a page, drawn here from its own files. */
async function drawDesign(dir: string, title: string): Promise<string> {
  const [{ readDesignDir }, { exportDesignInertHtml }] = await Promise.all([
    import("../design/store.ts"),
    import("../design/export-html.ts"),
  ])
  const design = await readDesignDir(dir, dir)
  if (!design.ok) throw new Error(design.error.message)
  const html = exportDesignInertHtml(title, design.data.model)
  return withTitle(html, title)
}

/** The files that came; a design also gets the page it is looked at by. */
export async function writeFiles(dir: string, page: OpenedPage): Promise<void> {
  for (const { path, bytes } of page.files) {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await writeFile(join(dir, path), bytes)
  }
  if (page.shape === "design")
    await writeFile(join(dir, "index.html"), await drawDesign(dir, page.title))
}

/** A page's own title and purpose, where the file alone says them. */
export const describedPage = ({ title, purpose, files }: OpenedPage): string => {
  const html = textOf(files[0] as SharedFile)
  return purpose === ""
    ? withTitle(html, title)
    : withMeta(withTitle(html, title), "description", purpose)
}

async function canvasesFor(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { shape, entry, files, canvases, comments }: OpenedPage,
): Promise<NextCanvas[]> {
  const folder = shape === "folder"
  const main = folder ? entry : "index.html"
  const own = new Set(folder ? files.map(({ path }) => path) : [main])
  const pageOf = ({ page }: SharedComment) => (page !== undefined && own.has(page) ? page : main)
  const pages = new Set([
    ...canvases.keys().filter((page) => own.has(page)),
    ...comments.map(pageOf),
  ])
  return Promise.all(
    [...pages].map((page) =>
      nextCanvas(ctx, home, folder ? `${dirname(file)}/${page}` : file, {
        canvas: canvases.get(page) ?? null,
        comments: comments.filter((comment) => pageOf(comment) === page),
      }),
    ),
  )
}

/**
 * Puts everything that stands beside the pages in place (each canvas with its page, a comment with the
 * page it names), then the pages with `put`. When either fails, what stood beside them is as it was.
 */
export async function withBeside<T>(
  ctx: Ctx,
  home: ArtifactHome,
  { file, page }: { file: string; page: OpenedPage },
  put: () => Promise<Result<T>>,
): Promise<Result<T>> {
  await workspaceFolder(ctx, home)
  const canvases = await canvasesFor(ctx, home, file, page)
  const undo = async () => {
    for (const { path, before } of canvases)
      await (before === null ? ctx.fs.remove(path) : ctx.fs.atomicWrite(path, before))
  }
  try {
    for (const { path, text } of canvases) await ctx.fs.atomicWrite(path, text)
    const done = await put()
    if (!done.ok) await undo()
    return done
  } catch (cause) {
    await undo()
    throw cause
  }
}

/** Writes the pages of a new artifact, whole or not at all. */
async function putNew(
  ctx: Ctx,
  home: ProjectHome,
  { name, file }: { name: string; file: string },
  page: OpenedPage,
): Promise<Result<{ name: string; file: string }>> {
  if (page.shape === "page") {
    const written = await mutateArtifact(ctx, home, file, {
      action: "write",
      expected: "0",
      html: describedPage(page),
    })
    return written.ok ? ok({ name, file }) : written
  }
  await appearing(join(home.root, PROJECT_ARTIFACTS, name), async (staging) => {
    await writeFiles(staging, page)
    await writeFile(join(staging, LASTING_CONFIG), configText(page))
  })
  return ok({ name, file })
}

/** A new artifact of the project, only on this computer. */
export async function openAsNew(
  ctx: Ctx,
  home: ProjectHome,
  page: OpenedPage,
): Promise<Result<{ name: string; file: string }>> {
  try {
    await ensureProjectRegistered(ctx, home)
    const problem = await ensureFolders(home.root, PROJECT_ARTIFACTS.split("/"))
    if (problem !== null) throw new Error(problem)
    const name = await freeName(ctx, home, page.title)
    const at = page.shape === "page" ? `${name}.html` : `${name}/${entryOf(page)}`
    const file = `${PROJECT_ARTIFACTS}/${at}`
    const common = await ctx.git.commonDir(home.root)
    if (common !== null) await excludeArtifacts(ctx, common, "project")
    return await withBeside(ctx, home, { file, page }, () =>
      putNew(ctx, home, { name, file }, page),
    )
  } catch (cause) {
    return openFailed(cause)
  }
}

export const openFailed = (cause: unknown): Result<never> =>
  err({
    code: "open_failed",
    message: `The page could not be stored: ${cause instanceof Error ? cause.message : String(cause)}`,
  })
