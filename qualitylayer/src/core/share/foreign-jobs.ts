// What is done with the text of a page somebody else may have written. All of it runs in a worker that
// is ended when it takes too long (`foreign.ts`): no page can hold up the App, whatever is in it.

import { type DefaultTreeAdapterTypes as Html, parse } from "parse5"
import { ok, type Result } from "../../ctx.ts"
import { withBridge } from "../../server/artifact-bridge.ts"
import { withoutNotice } from "../../workflow/notice.ts"
import { packArtifactPage } from "../artifact/pack.ts"
import { type Bundle, textOf } from "./bundle.ts"
import { readBundle } from "./bundle-read.ts"
import { foundKeys } from "./keys.ts"
import { loadedFiles } from "./loaded-files.ts"
import { isPage } from "./paths.ts"
import { shareRefused } from "./refusal.ts"
import { designChanges, pageSource, returnedWords } from "./returned.ts"
import { sortedComments } from "./stale-comments.ts"

/** Deeper than any browser builds a page. */
const DEPTH_MAX = 1000

function nestsTooDeep(html: string): boolean {
  const open: [Html.Node, number][] = [[parse(html), 0]]
  for (let next = open.pop(); next; next = open.pop()) {
    const [node, depth] = next
    if (depth > DEPTH_MAX) return true
    if ("content" in node) open.push([node.content, depth + 1])
    if ("childNodes" in node) for (const child of node.childNodes) open.push([child, depth + 1])
  }
  return false
}

/**
 * A page as it arrived, with what its data block holds. Each page in it is read once here, so that one
 * nobody can read in time is refused at the door and never stored.
 */
async function read(html: string): Promise<Result<{ page: string; bundle: Bundle | null }>> {
  const found = await readBundle(html)
  if (!found.ok) return found
  const { page, bundle } = found.data
  const pages = [...(bundle?.files ?? []), ...(bundle?.designs ?? [])]
    .filter(({ path }) => isPage(path))
    .map(textOf)
  return [page, ...pages].some(nestsTooDeep)
    ? shareRefused("refused", "This page nests its parts deeper than a browser shows.")
    : found
}

/** The page as the App's closed frame shows it before anything is stored. */
async function shown(html: string): Promise<Result<{ html: string }>> {
  const found = await readBundle(html)
  return found.ok ? ok({ html: withBridge(found.data.page) }) : found
}

/** A folder's page as one page. `html` stands in for the text of the page itself. */
const pack = (at: { dir: string; page: string }, runtime: string, html?: string) =>
  packArtifactPage(
    at.dir,
    at.page,
    async () => runtime,
    (own) => withoutNotice(html ?? own),
  )

export const JOBS = {
  pack,
  read,
  shown,
  files: loadedFiles,
  comments: sortedComments,
  keys: foundKeys,
  source: pageSource,
  returned: returnedWords,
  changes: designChanges,
}
export type Jobs = typeof JOBS
