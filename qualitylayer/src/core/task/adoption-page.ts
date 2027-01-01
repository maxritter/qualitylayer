import { dirname, extname, join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import {
  ARTIFACT_FILE_MAX_BYTES,
  ARTIFACT_NAME,
  ARTIFACT_PAGE_NAME,
  lastingDoc,
  TASK_ARTIFACTS,
} from "../artifact/format.ts"
import { HTML_PLAN_BYTES } from "../interaction-docs/attachment-rules.ts"
import type { RepoRef } from "../paths.ts"
import { stopPageName } from "../stop/names.ts"
import { planStop } from "../stop/stops.ts"
import type { Task } from "./store.ts"

export const HTML_ORIGINAL = "original-plan.html"
export const HTML_LIMIT = HTML_PLAN_BYTES
/** What a task keeps can be larger: a shared plan brings its pictures inside its page. */
export const KEPT_HTML_LIMIT = ARTIFACT_FILE_MAX_BYTES
export const tooLarge =
  "An HTML plan can be at most 4 MB including fonts and pictures. Choose a smaller page or reduce its pictures."
const refuse = (message: string) => err({ code: "bad_args", message })

/** The page a plan starts from: where it is, its name in the project, and the folder its files are in. */
export type PlanArtifact = { path: string; file: string; folder?: string }

/** A name selects the entry. A folder's other pages can be selected explicitly as name/page.html. */
export async function planArtifact(
  ctx: Ctx,
  repo: RepoRef,
  reference: string,
): Promise<Result<PlanArtifact>> {
  const [name, page, ...rest] = reference.split("/")
  if (
    !name ||
    !ARTIFACT_NAME.test(name) ||
    rest.length ||
    (page !== undefined && !ARTIFACT_PAGE_NAME.test(page))
  )
    return refuse("Choose an artifact by name or give the path to one HTML page.")
  const { findArtifact } = await import("../artifact/store.ts")
  const draft = await findArtifact(
    ctx,
    { scope: "project", root: repo.root, repoId: repo.id },
    name,
  )
  if (draft && !page)
    return ok({
      path: draft.path,
      file: draft.file,
      ...(draft.folder && { folder: draft.folder.dir }),
    })
  const { readLasting } = await import("../artifact/lasting.ts")
  const library = draft ? null : await readLasting(repo.root, name)
  const folder = draft?.folder ?? (library?.ok ? library.data : null)
  if (!draft && !folder)
    return refuse(
      `No artifact named "${name}" in this project. Check the name or give an HTML file.`,
    )
  const selected = page ?? folder?.pages[0]
  if (!folder || !selected || !folder.pages.includes(selected))
    return refuse(`Choose a page of "${name}"${folder ? ` (${folder.pages.join(", ")})` : ""}.`)
  return ok({
    path: join(folder.dir, selected),
    file: draft ? `${dirname(draft.file)}/${selected}` : lastingDoc(name, selected),
    folder: folder.dir,
  })
}

/** Keep a standalone document byte for byte. Only local dependencies require a new packed copy. */
export async function packPlanPage(
  ctx: Ctx,
  path: string,
  source: string,
): Promise<Result<string>> {
  const { packPageSource } = await import("../artifact/pack.ts")
  const { Packer } = await import("../artifact/pack-resolver.ts")
  const { MIME } = await import("../artifact/pack-assets.ts")
  const { reactRuntime } = await import("../../server/react-runtime.ts")
  const { safeArtifactPath } = await import("../artifact/workspace.ts")
  const dir = dirname(path)
  const packer = new Packer(dir, async (file) => {
    // A standalone plan might be in Downloads or at the repository root.
    const ext = extname(file).toLowerCase()
    if (!MIME[ext] && ![".css", ".js", ".jsx", ".tsx", ".ts", ".mjs"].includes(ext))
      throw Error("Embed the plan's pictures and fonts or use a local stylesheet.")
    await safeArtifactPath(ctx, dir, file)
    if (!ctx.fs.readRegularFile) throw Error("Cannot verify the plan's local files.")
    return ctx.fs.readRegularFile(file, HTML_LIMIT)
  })
  const packed = await packPageSource(packer, source, reactRuntime)
  if (!packed.ok) return packed
  const { files, html, omissions } = packed.data
  const omitted = omissions.find(
    (item) =>
      item.kind === "asset" || (item.kind === "stylesheet" && !item.reference.includes("://")),
  )
  if (omitted)
    return refuse(
      `Cannot include ${omitted.reference}: ${omitted.reason}. Embed the picture or font in the plan.`,
    )
  if (!files.length && !packed.data.usesReact) return ok(source)
  return Buffer.byteLength(html) > HTML_LIMIT ? refuse(tooLarge) : ok(html)
}

/** The person's own page is the page of their Plan as it is: nobody draws it a second time. */
export async function makePlanPage(
  ctx: Ctx,
  repo: RepoRef,
  task: Task,
  { html, own }: { html: string; own: boolean },
): Promise<void> {
  const stop = own ? await planStop(ctx, task) : null
  if (stop === null || stop.noPage) return
  const path = join(task.dir, TASK_ARTIFACTS, `${stopPageName(stop.id)}.html`)
  if (await ctx.fs.exists(path)) return
  const { excludeArtifacts } = await import("../artifact/store.ts")
  await ctx.fs.mkdir(join(task.dir, TASK_ARTIFACTS))
  await ctx.fs.atomicWrite(path, html)
  await excludeArtifacts(ctx, repo.commonDir, "task")
}
