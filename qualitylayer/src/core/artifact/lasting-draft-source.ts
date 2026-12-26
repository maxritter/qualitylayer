// What a draft on a lasting artifact copies: its pages, the files they use, and the draft's name.
import { join } from "node:path"
import { ok, type Result } from "../../ctx.ts"
import { trimEdgeCharacters } from "../text-boundaries.ts"
import { ARTIFACT_NAME, DESIGN_ENTRY, LASTING_CONFIG, LASTING_NAME_MAX } from "./format.ts"
import { fileBlobId, readLasting } from "./lasting.ts"
import { bad, listFiles, pageWithFiles, taken } from "./lasting-files.ts"

export type DraftOnInput = {
  artifact: string
  /** One page (and the files it uses); absent: the whole artifact. */
  page?: string
  /**
   * Several pages with the files they use, once each, in one draft. The draft then records no single
   * `page`: its own pages are what it holds, and the fold takes the ones that changed.
   */
  pages?: string[]
  /** The draft's name; by default the artifact's, with the page's after it. */
  as?: string
  title?: string
  purpose?: string
}

const pageName = (page: string, isDesign = false): string =>
  isDesign
    ? page === DESIGN_ENTRY || page === "design"
      ? DESIGN_ENTRY
      : page
    : page.endsWith(".html")
      ? page
      : `${page}.html`

const draftNameFor = (artifact: string, page?: string): string =>
  page === undefined || page === DESIGN_ENTRY
    ? artifact
    : `${artifact}-${trimEdgeCharacters(
        page
          .replace(/\.html$/, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-"),
        "-",
      )}`.slice(0, LASTING_NAME_MAX)

export type CopyLastingTarget = {
  root: string
  project: string
  input: DraftOnInput
  artifacts: string
  prefix: string
  owner: string
}

export async function resolveDraftRels(dir: string, asked: string[]): Promise<Result<string[]>> {
  if (asked.length === 0) {
    const all = await listFiles(dir)
    return all.ok ? ok(all.data.filter((rel) => rel !== LASTING_CONFIG)) : all
  }
  const union = new Set<string>()
  for (const each of asked) {
    const used = await pageWithFiles(dir, each)
    if (!used.ok) return used
    for (const rel of used.data) union.add(rel)
  }
  // Provenance keys keep their locale-independent code-unit order.
  return ok([...union].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)))
}

export async function collectBaseBlobs(
  dir: string,
  rels: string[],
): Promise<Record<string, string>> {
  const base: Record<string, string> = {}
  // Every copied file, not only the pages: a script a page uses is part of what the draft changes.
  for (const rel of rels) {
    const blob = await fileBlobId(join(dir, rel))
    if (blob !== null) base[rel] = blob
  }
  return base
}

export async function resolveCopyTarget(target: CopyLastingTarget) {
  const { root, input, artifacts, prefix, owner } = target
  const read = await readLasting(root, input.artifact)
  if (!read.ok) return bad(`${input.artifact}: ${read.error.message}`)
  if (read.data.config.archivedAt !== undefined)
    return bad("This artifact is archived. Restore it before starting another draft.")
  const isDesign = read.data.config.kind === "design"
  const asked = [...new Set((input.pages ?? []).map((p) => pageName(p, isDesign)))]
  if (input.page !== undefined) {
    const normalized = pageName(input.page, isDesign)
    if (!asked.includes(normalized)) asked.unshift(normalized)
  }
  const missing = asked.find((each) => !read.data.pages.includes(each))
  if (missing !== undefined)
    return bad(`${input.artifact} has no page ${missing} (it has ${read.data.pages.join(", ")})`)
  const draft = input.as ?? draftNameFor(input.artifact, asked[0])
  if (!ARTIFACT_NAME.test(draft) || draft.length > LASTING_NAME_MAX)
    return bad(`"${draft}" is not an artifact name (lower-case letters, digits and dashes)`)
  return (await taken(join(artifacts, draft))) || (await taken(join(artifacts, `${draft}.html`)))
    ? bad(`${prefix}/${draft} already exists in ${owner}: draft on it under another name`)
    : ok({ read: read.data, asked, draft, isDesign })
}
