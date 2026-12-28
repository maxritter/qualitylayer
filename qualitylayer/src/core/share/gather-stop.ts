// A task's page at one of its stops (the Plan, the result, a factory's own page), and for a Plan
// its text and the designs it names. What the task recorded, decided or asked for stays here.

import { basename, dirname, join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { artifactMeta } from "../artifact/format.ts"
import { parseArtifactReference } from "../artifact/reference.ts"
import { artifactReferenceSource } from "../artifact/reference-source.ts"
import { extractFences } from "../docs/fence-scanner.ts"
import { parseMarkers } from "../docs/markers.ts"
import { folderDoc } from "../docs/names.ts"
import type { ExportPage } from "../export/types.ts"
import { readComments } from "../gate/comments.ts"
import { filledStopPage } from "../stop/fill.ts"
import { readStopPage } from "../stop/page.ts"
import { attrOf, elementsOf, splice } from "../stop/splice.ts"
import type { Stop } from "../stop/stops.ts"
import type { Task } from "../task/store.ts"
import { PLAN_TEXT, RESULT_TEXT, type SharedFile, textFile } from "./bundle.ts"
import { type Cleaner, cleanerFor } from "./clean.ts"
import { openComments } from "./comments.ts"
import type { Gathered } from "./gather.ts"
import { pathKey } from "./paths.ts"
import { sharedDocument } from "./plan-text.ts"
import { shareRefused } from "./refusal.ts"
import type { ShareKind } from "./types.ts"

/** The folders whose paths do not leave with a task's page; a plan names its evidence by its own. */
export const planRoots = ({ repoRoot, slug }: Pick<Task, "repoRoot" | "slug">): string[] => [
  repoRoot,
  `docs/plans/${slug}`,
]

export type SharedStop = { task: Task; stop: Stop; kind: Exclude<ShareKind, "artifact"> }

/** The designs a plan shows, by the name it uses for each. */
function designNames(markdown: string): string[] {
  const markers = parseMarkers(markdown).markers.filter(({ name }) => name === "artifact")
  const fences = extractFences(markdown).filter(({ kind }) => kind === "artifact")
  return [
    ...new Set([
      ...markers.map(({ args }) => args[0] ?? ""),
      ...fences.map(({ body }) => body.trim()),
    ]),
  ]
}

/** `artifacts/login/index.html` → `login.html`; another page of it → `login-settings.html`. */
function designFile(file: string): string {
  const page = basename(file)
  const folder = basename(dirname(file))
  if (/^(?:artifacts|design)$/.test(folder)) return page
  return page === "index.html" ? `${folder}.html` : `${folder}-${page}`
}

/** Two designs may come to the same name: `login-settings.html` and another page of `login/`. */
function freeDesign(path: string, used: ReadonlySet<string>): string {
  let free = path
  for (let count = 2; used.has(pathKey(free)); count++)
    free = path.replace(/(\.[^.]*)?$/, `-${count}$1`)
  return free
}

type Designs = { files: SharedFile[]; names: Map<string, string>; omitted: string[] }

/** Each design as one page that needs nothing else, as the plan shows it. */
async function planDesigns(
  ctx: Ctx,
  task: Task,
  markdown: string,
  clean: Cleaner,
): Promise<Designs> {
  const found: Designs = { files: [], names: new Map(), omitted: [] }
  const paths = new Map<string, string>()
  for (const name of designNames(markdown)) {
    const reference = parseArtifactReference(name)
    const home = { taskDir: task.dir, repoRoot: task.repoRoot }
    const source =
      reference && (await artifactReferenceSource(ctx, home, reference).catch(() => null))
    if (!reference || !source) {
      found.omitted.push("a design that could not be read")
      continue
    }
    const known = paths.get(reference.file)
    const path =
      known ?? freeDesign(designFile(reference.file), new Set([...paths.values()].map(pathKey)))
    paths.set(reference.file, path)
    found.names.set(name, `designs/${path}`)
    if (known === undefined) found.files.push(textFile(path, clean(source.html)))
  }
  return found
}

const readDocument = async (ctx: Ctx, { task, kind }: SharedStop): Promise<string | null> => {
  if (kind !== "plan" && kind !== "verify") return null
  const path = join(task.dir, folderDoc(kind))
  return (await ctx.fs.exists(path)) ? ctx.fs.readFile(path) : null
}

/** Open comments on the page and, for a Plan, on its text. */
async function stopComments(ctx: Ctx, { task, stop, kind }: SharedStop, clean: Cleaner) {
  const page = await readStopPage(ctx, task, stop.id)
  const docs = new Set([
    ...(page ? [page.file] : []),
    ...(kind === "plan" || kind === "verify" ? [folderDoc(kind)] : []),
  ])
  return openComments(await readComments(ctx, task), docs, clean).map(
    ({ page: _, ...rest }) => rest,
  )
}

/** The source of a stop: its drawn page as it reads here, else its document's text. */
function stopSource(
  shared: SharedStop,
  page: string | null,
  text: string | null,
): Pick<Gathered, "shape" | "entry" | "files" | "documents" | "readable"> | null {
  const isPlan = shared.kind === "plan"
  const documents =
    text !== null && (isPlan || page === null)
      ? [textFile(isPlan ? PLAN_TEXT : RESULT_TEXT, text)]
      : []
  if (page === null)
    return text === null ? null : { shape: "text", entry: "", files: [], documents, readable: [] }
  const { title, width } = artifactMeta(page, shared.task.title)
  const readable: ExportPage[] = [{ title, html: page, width: width ?? 1280 }]
  const files = [textFile("index.html", page)]
  return { shape: "page", entry: "index.html", files, documents, readable }
}

export async function gatherStop(
  ctx: Ctx,
  shared: SharedStop,
  roots: readonly string[],
): Promise<Result<Gathered>> {
  const { task, stop, kind } = shared
  const clean = cleanerFor(ctx, roots)
  const drawn = await filledStopPage(ctx, task, stop)
  const written = await readDocument(ctx, shared)
  const designs: Designs =
    kind === "plan" && written !== null
      ? await planDesigns(ctx, task, written, clean)
      : { files: [], names: new Map(), omitted: [] }
  const text = written === null ? null : sharedDocument(written, clean, designs.names)
  const source = stopSource(shared, drawn === null ? null : clean(drawn), text)
  if (source === null) return shareRefused("refused", "There is no page here yet.")
  return ok({
    kind,
    title: clean(task.title),
    purpose: "",
    ...(task.type === "bugfix" ? { type: "bugfix" as const } : { type: "feature" as const }),
    ...source,
    canvases: [],
    designs: designs.files,
    comments: await stopComments(ctx, shared, clean),
    omitted: designs.omitted,
    hidden: 0,
  })
}

const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" })

/** Under the rows of proof: when they were read, and that they prove nothing where the page is opened. */
export function datedProof(html: string, at: number): string {
  const sections = elementsOf(html).filter((element) => {
    const point = attrOf(element, "data-ql-proof")
    return point !== undefined && !/^\d+$/.test(point) && element.childNodes.length > 0
  })
  const end = sections[0]?.sourceCodeLocation?.endTag?.startOffset
  if (end === undefined) return html
  const text = `<p>As recorded on ${day.format(at)}, where this page was made. Opened elsewhere it proves nothing.</p>`
  return splice(html, [{ from: end, to: end, text }])
}
