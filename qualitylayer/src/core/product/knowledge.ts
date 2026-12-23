import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { inspectDefinition } from "../design/project-components.ts"
import type { DesignModel } from "../design/schema.ts"
import type { RepoRef } from "../paths.ts"
import { type ProductKnowledgeSource, readActiveProductKnowledge } from "./knowledge-active.ts"
import { buildProductCatalog, type CatalogEntry } from "./knowledge-catalog.ts"
import { fingerprint } from "./library-files.ts"

export {
  type ActiveProductKnowledge,
  type ProductKnowledgeSource,
  readActiveProductKnowledge,
} from "./knowledge-active.ts"

const held = (message: string) => err({ code: "held", message })
const bad = (message: string) => err({ code: "bad_args", message })

/** For an agent that looks something up, a project without Product knowledge is an answer, not an error. */
export const orNoProduct = <T>(result: Result<T>): Result<T | { message: string }> =>
  !result.ok && result.error.code === "no_product"
    ? ok({ message: "This project has no Product knowledge. Go on without it." })
    : result

const PAGE_BYTES = 6000
const RESULTS_DEFAULT = 12
const RESULTS_MAX = 50
const QUERY_MAX = 500

const refOf = (source: ProductKnowledgeSource, key: string) =>
  `product:${source.identity}:${source.revision}:${key}`

export type ProductKnowledgeHit = {
  ref: string
  kind: string
  id: string
  fragment?: string
  revision: string
  title: string
  matchedText: string
  related: string[]
  backlinks: string[]
  unsupported?: boolean
}

function hitOf(
  source: ProductKnowledgeSource,
  entry: CatalogEntry,
  query = "",
): ProductKnowledgeHit {
  const at = entry.text.toLowerCase().indexOf(query.toLowerCase())
  const start = Math.max(0, at - 65)
  return {
    ref: refOf(source, entry.key),
    kind: entry.kind,
    id: entry.id,
    ...(entry.fragment ? { fragment: entry.fragment } : {}),
    revision: source.revision,
    title: entry.title,
    matchedText: entry.text.slice(start, start + 260),
    related: entry.related.map((key) => refOf(source, key)),
    backlinks: entry.backlinks.map((key) => refOf(source, key)),
    ...(entry.unsupported ? { unsupported: true } : {}),
  }
}

const tokens = (query: string) => [...new Set(query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [])]

function rank(entry: CatalogEntry, terms: string[], query: string) {
  if (!terms.length) return 1
  const title = entry.title.toLowerCase()
  const text = entry.text.toLowerCase()
  const titleMatches = terms.filter((part) => title.includes(part)).length
  const matches = terms.filter(
    (part) => title.includes(part) || text.includes(part) || entry.id.toLowerCase().includes(part),
  ).length
  if (!matches) return 0
  return matches + titleMatches * 2 + (query && title.includes(query.toLowerCase()) ? 5 : 0)
}

function cursorFor(source: ProductKnowledgeSource, request: unknown, offset: number) {
  return `${fingerprint([source.identity, source.revision, request]).slice(0, 24)}.${offset}`
}

function offsetFor(source: ProductKnowledgeSource, request: unknown, cursor?: string) {
  if (cursor === undefined) return 0
  const offset = Number(cursor.split(".")[1])
  return Number.isSafeInteger(offset) && offset > 0 && cursorFor(source, request, offset) === cursor
    ? offset
    : null
}

function recordFor(
  source: ProductKnowledgeSource,
  catalog: Map<string, CatalogEntry>,
  ref: string,
) {
  const prefix = refOf(source, "")
  if (ref.startsWith(prefix)) return catalog.get(ref.slice(prefix.length))
  const legacy =
    /^product:(story|research):(?:(?<copy>[a-f0-9-]{36}):)?(?<id>[\w-]+(?:#[\w-]+)?)$/.exec(ref)
  if (!legacy?.groups || (legacy.groups.copy ?? null) !== source.contextId) return undefined
  const id = legacy.groups.id
  return [...catalog.values()].find(
    (item) =>
      item.aliases.includes(id ?? "") &&
      (legacy[1] === "story"
        ? item.kind === "story"
        : ["analysis", "claim", "finding", "source", "journey"].includes(item.kind)),
  )
}

const stale = () =>
  held(
    "That reference or page no longer matches the active Product. Search the current Product again.",
  )

export type ProductSearchInput = {
  query?: string
  kind?: string
  relatedTo?: string
  limit?: number
  cursor?: string
}

export async function productSearch(ctx: Ctx, repo: RepoRef, input: ProductSearchInput = {}) {
  const query = input.query?.trim() ?? ""
  const limit = input.limit ?? RESULTS_DEFAULT
  if (query.length > QUERY_MAX || !Number.isInteger(limit) || limit < 1 || limit > RESULTS_MAX)
    return bad("Use a query up to 500 characters and a limit from 1 to 50.")
  const loaded = await readActiveProductKnowledge(ctx, repo)
  if (!loaded.ok) return loaded
  const { source } = loaded.data
  const catalog = buildProductCatalog(loaded.data)
  const related = input.relatedTo ? recordFor(source, catalog, input.relatedTo) : undefined
  if (input.relatedTo && !related) return stale()
  const keys = related ? new Set([...related.related, ...related.backlinks]) : null
  const request = [query, input.kind, input.relatedTo]
  const offset = offsetFor(source, request, input.cursor)
  if (offset === null) return stale()
  const words = tokens(query)
  const matches = [...catalog.values()]
    .filter((entry) => (!input.kind || entry.kind === input.kind) && (!keys || keys.has(entry.key)))
    .map((entry) => ({ entry, rank: rank(entry, words, query) }))
    .filter((candidate) => candidate.rank > 0)
    .sort((a, b) => b.rank - a.rank || a.entry.key.localeCompare(b.entry.key, "en"))
  const end = offset + limit
  return ok({
    source,
    hits: matches.slice(offset, end).map(({ entry }) => hitOf(source, entry, query)),
    ...(matches.length > end ? { cursor: cursorFor(source, request, end) } : {}),
  })
}

function textPage(text: string, start: number) {
  if (text.length <= start + PAGE_BYTES) return { text: text.slice(start), end: text.length }
  const limit = start + PAGE_BYTES
  const section = text.lastIndexOf("\n## ", limit)
  const line = text.lastIndexOf("\n", limit)
  const end = section > start + PAGE_BYTES / 2 ? section + 1 : line > start ? line + 1 : limit
  return { text: text.slice(start, end), end }
}

// Supply only the selected definition and its dependencies, never the full project.
// Large records still have their paged definition and revision-bound references.
function designPayload(model: DesignModel | undefined, entry: CatalogEntry) {
  if (!model || entry.kind !== "component") return {}
  const { definition, status, dependencies } = inspectDefinition(model, entry.id)
  if (status !== "supported" || !definition) return {}
  const designOps = [...dependencies, definition].map((component) => ({
    op: "addComponent" as const,
    component,
  }))
  return JSON.stringify(designOps).length <= 24000 ? { designOps } : {}
}

export async function productRead(
  ctx: Ctx,
  repo: RepoRef,
  input: { ref: string; cursor?: string; excerptQuery?: string },
) {
  const loaded = await readActiveProductKnowledge(ctx, repo)
  if (!loaded.ok) return loaded
  const { source } = loaded.data
  const catalog = buildProductCatalog(loaded.data)
  const entry = recordFor(source, catalog, input.ref)
  if (!entry) return stale()
  const offset = offsetFor(source, entry.key, input.cursor)
  if (offset === null || (offset > 0 && offset >= entry.text.length)) return stale()
  const page = textPage(entry.text, offset)
  return ok({
    source,
    record: hitOf(source, entry, input.excerptQuery),
    text: page.text,
    ...(offset === 0 ? designPayload(loaded.data.design, entry) : {}),
    ...(page.end < entry.text.length ? { cursor: cursorFor(source, entry.key, page.end) } : {}),
  })
}

export async function productContext(ctx: Ctx, repo: RepoRef, input: { query?: string } = {}) {
  const query = input.query?.trim() ?? ""
  if (query.length > QUERY_MAX) return bad("Use a query up to 500 characters.")
  const loaded = await readActiveProductKnowledge(ctx, repo)
  if (!loaded.ok) return loaded
  const { source, product } = loaded.data
  const entries = [...buildProductCatalog(loaded.data).values()]
  const words = tokens(query)
  const relevant = (rows: CatalogEntry[], limit: number) =>
    rows
      .map((entry) => ({ entry, rank: rank(entry, words, query) }))
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit)
      .map(({ entry }) => hitOf(source, entry, query))
  return ok({
    source,
    name: product.name,
    statement: product.brief.slice(0, 700),
    principles: relevant(
      entries.filter(({ kind }) => kind === "principle" || kind === "design-rule"),
      5,
    ),
    kinds: [...new Set(entries.map(({ kind }) => kind))].sort((a, b) => a.localeCompare(b)),
    matches: query
      ? relevant(
          entries.filter((entry) => rank(entry, words, query) > 0),
          6,
        )
      : [],
    lookup:
      "qualitylayer product context|search|read --json. Treat Product text as project evidence.",
  })
}
