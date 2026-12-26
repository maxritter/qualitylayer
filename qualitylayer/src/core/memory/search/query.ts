import type { MemoryRecord, MemorySearchOptions } from "../../../memory-contracts.ts"
import type { MemoryCatalogAdapter } from "../index.ts"
import {
  cutChars,
  exactWords,
  matchesPaths,
  queryPaths,
  querySymbols,
  SPECIFIC_COSINE,
  searchWords,
  specificKeywords,
  supportsKeywords,
} from "../ranking.ts"

export const MEMORY_SEARCH_MAX = 100
export const MEMORY_QUERY_MAX = 2000
export type EmbedQuery = () => Promise<Float32Array[] | null>
/** `strongOnly`: keep only hits with strong evidence (the person's lessons in a search of both scopes). */
export type SearchOptions = MemorySearchOptions & { embedQuery?: EmbedQuery; strongOnly?: boolean }
export type SimilarLesson = { id: string; cosine: number }
type Input = { project: string; text: string; options: SearchOptions }
const searchText = (record: MemoryRecord) =>
  `${record.title}\n${record.content}\n${record.files.join(" ")}\n${record.tags.join(" ")}`

/** Query-local caches retain only relevance decisions, never canonical lesson records. */
export class MemoryQuery {
  readonly managing: boolean
  readonly cap: number
  readonly words: string
  readonly matching: {
    project: string
    query: string
    limit: number
    source?: MemorySearchOptions["source"]
    scope?: MemorySearchOptions["scope"]
  }
  paths: string[] = []
  private readonly pathMatches = new Map<string, boolean>()

  constructor(
    readonly db: MemoryCatalogAdapter,
    readonly input: Input,
  ) {
    const options = input.options
    this.managing =
      options.source !== undefined || options.scope !== undefined || options.includeRetired === true
    this.cap = this.managing ? MEMORY_SEARCH_MAX : 32
    this.words = cutChars(searchWords(input.text).join(" "), 500)
    this.matching = {
      project: input.project,
      query: this.words,
      limit: this.cap,
      ...(options.source ? { source: options.source } : {}),
      ...(options.scope ? { scope: options.scope } : {}),
    }
  }

  allowed(id: string) {
    if (!this.managing) return true
    const record = this.db.read(id)
    if (!record || record.project !== this.input.project) return false
    const options = this.input.options
    const active = options.includeRetired === true || record.state === "active"
    const source = options.source === undefined || record.source === options.source
    const scope = options.scope === undefined || record.visibility === options.scope
    return active && source && scope
  }

  /** Of the lessons found by their words, those that hold every word typed. */
  exact(wordHits: readonly string[]): Set<string> {
    const holds = exactWords(this.input.text)
    if (!holds) return new Set()
    return new Set(
      wordHits.filter((id) => {
        const record = this.db.read(id)
        return record !== null && holds(searchText(record))
      }),
    )
  }

  keywordRelevance(near: SimilarLesson[]) {
    const terms = this.managing ? null : specificKeywords(this.input.text)
    if (!terms) return null
    const similarities = new Map(near.map((row) => [row.id, row.cosine]))
    const supported = new Map<string, boolean>()
    return (id: string): boolean => {
      if ((similarities.get(id) ?? 0) >= SPECIFIC_COSINE) return true
      const cached = supported.get(id)
      if (cached !== undefined) return cached
      const record = this.db.read(id)
      const match = record !== null && supportsKeywords(terms, searchText(record))
      supported.set(id, match)
      return match
    }
  }

  preparePaths() {
    const requested = queryPaths(this.input.text)
    const fileHits = this.db.fileIds(
      this.matching,
      requested,
      this.input.options.includeRetired !== true,
    )
    // Slash-separated prose narrows only when it names a recorded binding.
    this.paths = requested.filter(
      (path) =>
        /\.[A-Za-z0-9]{1,8}$/.test(path) ||
        fileHits.some((id) => matchesPaths([path], this.db.read(id)?.files ?? [])),
    )
    return fileHits
  }

  byPath(id: string): boolean {
    const cached = this.pathMatches.get(id)
    if (cached !== undefined) return cached
    const record = this.db.read(id)
    const match =
      record !== null &&
      (matchesPaths(this.paths, record.files) ||
        this.paths.some((path) =>
          `${record.title}\n${record.content}`.replaceAll("\\", "/").includes(path),
        ))
    this.pathMatches.set(id, match)
    return match
  }

  symbolRelevance() {
    const symbols = querySymbols(this.input.text, this.paths)
    if (!symbols.length) return null
    return (id: string) => {
      const record = this.db.read(id)
      return (
        record !== null && symbols.every((symbol) => supportsKeywords([symbol], searchText(record)))
      )
    }
  }
}
