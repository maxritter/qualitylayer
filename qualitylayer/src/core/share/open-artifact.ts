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
import { type Bundle, type SharedFile, textOf } from "./bundle.ts"
import { type OpenedCanvas, openCanvas, readCanvas } from "./open-canvas.ts"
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
const RESERVED = /^(?:page|selection|show-me)-/

/** A free name for the page. The Library's names count too: one name finds one artifact. */
async function freeName(ctx: Ctx, home: ProjectHome, title: string): Promise<string> {
  const plain = exportName(title)
    .slice(0, LASTING_NAME_MAX - 8)
    .replace(/-+$/, "")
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

export const configText = ({ shape, title, purpose, entry }: OpenedPage): string =>
  `${JSON.stringify(
    {
      v: 1,
      ...(shape === "design" ? { kind: "design" } : {}),
      title,
      purpose,
      entry: shape === "design" ? "index.html" : entry,
    },
    null,
    2,
  )}\n`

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

/** `drawn`: a design also gets the page it is looked at by; the Library shows it without one. */
export async function writeFiles(dir: string, page: OpenedPage, drawn = true): Promise<void> {
  for (const { path, bytes } of page.files) {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await writeFile(join(dir, path), bytes)
  }
  if (drawn && page.shape === "design")
    await writeFile(join(dir, "index.html"), await drawDesign(dir, page.title))
}

/** A page's own title and purpose, where the file alone says them. */
export const describedPage = ({ title, purpose, files }: OpenedPage): string => {
  const html = textOf(files[0] as SharedFile)
  return purpose === ""
    ? withTitle(html, title)
    : withMeta(withTitle(html, title), "description", purpose)
}

async function newFolder(home: ProjectHome, name: string, page: OpenedPage): Promise<string> {
  const parts = PROJECT_ARTIFACTS.split("/")
  const problem = await ensureFolders(home.root, parts)
  if (problem !== null) throw new Error(problem)
  await appearing(join(home.root, ...parts, name), async (staging) => {
    await writeFiles(staging, page)
    await writeFile(join(staging, LASTING_CONFIG), configText(page))
  })
  const entry = page.shape === "design" ? "index.html" : page.entry
  return `${PROJECT_ARTIFACTS}/${name}/${entry}`
}

/** Everything that stands beside the pages: each canvas with its page, a comment with the page it names. */
export async function openBeside(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { shape, entry, files, canvases, comments }: OpenedPage,
): Promise<void> {
  await workspaceFolder(ctx, home)
  const folder = shape === "folder"
  const main = folder ? entry : "index.html"
  const own = new Set(folder ? files.map(({ path }) => path) : [main])
  const pageOf = ({ page }: SharedComment) => (page !== undefined && own.has(page) ? page : main)
  const pages = new Set([
    ...canvases.keys().filter((page) => own.has(page)),
    ...comments.map(pageOf),
  ])
  for (const page of pages) {
    const at = folder ? `${dirname(file)}/${page}` : file
    await openCanvas(ctx, home, at, {
      canvas: canvases.get(page) ?? null,
      comments: comments.filter((comment) => pageOf(comment) === page),
    })
  }
}

/** A new artifact of the project, only on this computer. */
export async function openAsNew(
  ctx: Ctx,
  home: ProjectHome,
  page: OpenedPage,
): Promise<Result<{ name: string; file: string }>> {
  try {
    await ensureProjectRegistered(ctx, home)
    const name = await freeName(ctx, home, page.title)
    let file: string
    if (page.shape === "page") {
      const written = await mutateArtifact(ctx, home, `${PROJECT_ARTIFACTS}/${name}.html`, {
        action: "write",
        expected: "0",
        html: describedPage(page),
      })
      if (!written.ok) return written
      file = written.data.file
    } else file = await newFolder(home, name, page)
    const common = await ctx.git.commonDir(home.root)
    if (common !== null) await excludeArtifacts(ctx, common, "project")
    await openBeside(ctx, home, file, page)
    return ok({ name, file })
  } catch (cause) {
    return openFailed(cause)
  }
}

export const openFailed = (cause: unknown): Result<never> =>
  err({
    code: "open_failed",
    message: `The page could not be stored: ${cause instanceof Error ? cause.message : String(cause)}`,
  })
