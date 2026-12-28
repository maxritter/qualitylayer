// The one page a share is: what a reader sees in any browser, and the data QualityLayer opens again.
// The exported HTML file is the same page.

import { artifactExportInput } from "../core/export/prepare.ts"
import type { ExportInput, ExportPage } from "../core/export/types.ts"
import { withBlock } from "../core/share/block.ts"
import { type Bundle, contentDigest, textFile, textOf, writeBundle } from "../core/share/bundle.ts"
import { cleanerFor, HERE } from "../core/share/clean.ts"
import { commentLayer, ONLY_APART } from "../core/share/comment-layer.ts"
import { onForeignPage } from "../core/share/foreign.ts"
import { type Gathered, gatherArtifact, type SharedArtifact } from "../core/share/gather.ts"
import { datedProof, gatherStop, type SharedStop } from "../core/share/gather-stop.ts"
import { stillNames } from "../core/share/last-look.ts"
import { SHARE_PAGE_MAX_BYTES } from "../core/share/limits.ts"
import { nextVersion } from "../core/share/lineage.ts"
import { underNewNames } from "../core/share/named-files.ts"
import { sharedPage } from "../core/share/records.ts"
import { shareRefused } from "../core/share/refusal.ts"
import type { Lineage } from "../core/share/types.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { writtenDocumentInput } from "./document-export.ts"
import { exportFile } from "./export-files.ts"

/** What is shared: its record's name, and where its parts are. */
export type ShareTarget = {
  repoId: string
  page: string
  /** Checkouts of the project: folders whose paths must not leave. */
  roots: string[]
} & ({ artifact: SharedArtifact } | { stop: SharedStop })

/** `at`: when it was built. `stale`: how many open comments stay here because their text is gone from the page. */
export type SharedVersion = {
  gathered: Gathered
  content: string
  lineage: Lineage
  stale: number
  at: number
}

/** What the person chose to leave out: `comments: false` keeps the open ones here. */
export type ShareChoice = { comments?: boolean }

/**
 * When a page was built, and as what where it had no history. The same page built again as this is the
 * same to the byte, so a person's word for one build holds for that one alone.
 */
export type Build = { at: number; id: string }

const withoutComments = (gathered: Gathered): Gathered => ({ ...gathered, comments: [] })

/** What a link made with this choice holds now. */
export const digestAs = (gathered: Gathered, { comments = true }: ShareChoice): string =>
  contentDigest(comments ? gathered : withoutComments(gathered))

/** Whether a page is still what it was at `content`, whichever choice that was made with. */
export const holdsStill = ({ gathered, content: now }: SharedVersion, content: string): boolean =>
  now === content || digestAs(gathered, { comments: false }) === content

/** The open comments whose text the page still shows. */
async function commentsThatGo({ readable, files, documents, comments }: Gathered) {
  if (comments.length === 0) return ok({ go: comments, stale: 0 })
  return onForeignPage("comments", { readable, files, documents, comments })
}

/** The page as it is now, and the version that makes it. */
export async function currentVersion(
  ctx: Ctx,
  target: ShareTarget,
  choice: ShareChoice & { build?: Build | undefined } = {},
): Promise<Result<SharedVersion>> {
  const found =
    "stop" in target
      ? await gatherStop(ctx, target.stop, target.roots)
      : await gatherArtifact(ctx, target.artifact, target.roots)
  if (!found.ok) return found
  const sorted = await commentsThatGo(found.data)
  if (!sorted.ok) return sorted
  const { go, stale } = sorted.data
  const gathered = { ...found.data, comments: go }
  const content = digestAs(gathered, choice)
  const last = await sharedPage(ctx, target.repoId, target.page)
  return ok({
    gathered: choice.comments === false ? withoutComments(gathered) : gathered,
    content,
    stale,
    lineage: nextVersion(last, content, choice.build?.id),
    at: choice.build?.at ?? ctx.clock.now(),
  })
}

/** The rows of proof with the day they were read. The version stays what it was without the date. */
function dated(gathered: Gathered, at: number): Gathered {
  if (gathered.kind === "plan" || gathered.kind === "artifact") return gathered
  return {
    ...gathered,
    readable: gathered.readable.map((page) => ({ ...page, html: datedProof(page.html, at) })),
    files: gathered.files.map((file) => textFile(file.path, datedProof(textOf(file), at))),
  }
}

function drawnInput(
  ctx: Ctx,
  target: ShareTarget,
  gathered: Gathered,
  pages: ExportPage[],
): Promise<Result<ExportInput>> {
  const [document] = gathered.documents
  if (pages.length > 0 || !("stop" in target) || document === undefined)
    return artifactExportInput(gathered.title, "html", pages).then(ok)
  const step = target.stop.kind === "plan" ? "plan" : "verify"
  return writtenDocumentInput(ctx, target.stop.task, step, {
    format: "html",
    text: textOf(document),
  })
}

/** Whether the data behind the page has more in it than the page shows, which its scripts may not read. */
const holdsMore = ({ canvases, documents, designs, hidden }: Gathered): boolean =>
  hidden > 0 || canvases.length + documents.length + designs.length > 0

async function drawnPage(
  ctx: Ctx,
  target: ShareTarget,
  gathered: Gathered,
  pages: ExportPage[],
): Promise<Result<string>> {
  const input = await drawnInput(ctx, target, gathered, pages)
  if (!input.ok) return input
  const layer =
    commentLayer(gathered.comments, input.data.pages) ?? (holdsMore(gathered) ? ONLY_APART : null)
  const file = await exportFile(ctx, input.data, layer)
  if (!file.ok) return file
  const html = Buffer.from(file.data.base64, "base64").toString("utf8")
  return ok(cleanerFor(ctx, target.roots)(html))
}

const fits = (html: string) => Buffer.byteLength(html) <= SHARE_PAGE_MAX_BYTES

export type SharePage = {
  html: string
  /** The page as a browser shows it, without the data packed behind it. */
  drawn: string
  title: string
  /** The pages a browser shows, by title. */
  pages: string[]
  warning?: string
}

/** What of it is packed: a reader's pages are looked at as they were drawn. */
const sharedParts = ({
  readable: _,
  hidden: _h,
  stays: _s,
  pages = {},
  ...bundle
}: Gathered & Bundle): Bundle => ({
  ...bundle,
  ...underNewNames({ comments: bundle.comments }, pages),
})

const hiddenPages = (hidden: number) =>
  hidden === 0
    ? ""
    : `${hidden} of its pages ${hidden === 1 ? "shows" : "show"} only in QualityLayer, not in a browser.`
const NO_SOURCE =
  "It is too large to carry its source, so it can be read but not opened again for changes."

/** The version as it is packed: the parts, and the block that carries them where they fit. */
function packed({ gathered: held, lineage, at }: SharedVersion) {
  const gathered = dated(held, at)
  const bundle = { ...gathered, sharedAt: at, lineage }
  return { gathered, parts: sharedParts(bundle), block: writeBundle(bundle) }
}

const titlesOf = ({ title }: Gathered, pages: ExportPage[]): string[] =>
  pages.length > 0 ? pages.map((page) => page.title) : [title]
const warningOf = (notes: string[]) => {
  const warning = notes.filter(Boolean).join(" ")
  return warning === "" ? {} : { warning }
}

/**
 * The page with as much as fits: all pages and the source, then the first page and the source, then
 * the pages alone. A page that does not fit by itself is refused.
 */
export async function buildSharePage(
  ctx: Ctx,
  target: ShareTarget,
  version: SharedVersion,
): Promise<Result<SharePage>> {
  const { gathered, parts, block } = packed(version)
  const { readable } = gathered
  const views = readable.length > 1 ? [readable, readable.slice(0, 1)] : [readable]
  let refusal: Result<never> = shareRefused(
    "too_large",
    "This page is larger than 19 MB, so it cannot be shared.",
  )
  const drawn: { html: string; hidden: number; pages: string[] }[] = []
  for (const pages of views) {
    const page = await drawnPage(ctx, target, gathered, pages)
    if (page.ok)
      drawn.push({
        html: page.data,
        pages: titlesOf(gathered, pages),
        hidden: gathered.hidden + readable.length - pages.length,
      })
    else refusal = page
  }
  const withSource =
    block === null ? undefined : drawn.find(({ html }) => fits(withBlock(html, block)))
  const chosen = withSource ?? drawn.find(({ html }) => fits(html))
  if (!chosen) return refusal
  const named = await stillNames(ctx, target, { html: chosen.html, bundle: parts })
  if (named !== null)
    return shareRefused(
      "refused",
      `Nothing left this computer: the page still names ${named}. Take it out of the page or its comments, then try again.`,
    )
  return ok({
    title: gathered.title,
    pages: chosen.pages,
    html: withSource && block !== null ? withBlock(chosen.html, block) : chosen.html,
    drawn: chosen.html,
    ...warningOf([hiddenPages(chosen.hidden), withSource ? "" : NO_SOURCE]),
  })
}

const NO_FOLDERS = `Folders of this computer are not named in it: it says ${HERE} there.`
const NO_RECORDS =
  "The request, the answers, the evidence pictures and the decision are not in it; PDF and Markdown have them."

/** A file on this computer: `source` when it carries what QualityLayer opens again. */
export type SavedPage = SharePage & { source: boolean }

/**
 * The same page as a file on this computer. Nothing leaves with it, so what refuses a link only costs
 * the file its source, and the warning says what is not in it.
 */
export async function buildSharedFile(
  ctx: Ctx,
  target: ShareTarget,
  version: SharedVersion,
): Promise<Result<SavedPage>> {
  const { gathered, parts, block } = packed(version)
  const { title, readable, hidden } = gathered
  const page = await drawnPage(ctx, target, gathered, readable)
  if (!page.ok) return page
  const html = page.data
  const named = await stillNames(ctx, target, { html, bundle: parts })
  const whole = named === null && block !== null ? withBlock(html, block) : null
  const source = whole !== null && fits(whole)
  const why =
    named === null
      ? NO_SOURCE
      : `It still names ${named}, so it carries no source and cannot be opened again for changes.`
  return ok({
    title,
    pages: titlesOf(gathered, readable),
    html: source ? whole : html,
    drawn: html,
    source,
    ...warningOf([
      hiddenPages(hidden),
      source ? "" : why,
      html.includes(HERE) ? NO_FOLDERS : "",
      readable.length === 0 ? NO_RECORDS : "",
    ]),
  })
}
