import type { MemoryPreview } from "../../../memory-contracts.ts"
import { localFacts } from "../local-facts.ts"
import {
  contentWords,
  cutChars,
  exactFirst,
  fuseRanks,
  MIN_COSINE,
  SPECIFIC_COSINE,
  strongPersonalHit,
} from "../ranking.ts"
import { preview } from "../validation.ts"
import type { SearchCandidates } from "./candidates.ts"
import type { MemoryQuery } from "./query.ts"

function narrow(query: MemoryQuery, pool: SearchCandidates) {
  let candidates = pool.near,
    wordHits = pool.fts
  const keywords = query.keywordRelevance(pool.near)
  if (keywords) {
    wordHits = wordHits.filter(keywords)
    candidates = candidates
      .filter((row) => row.cosine >= MIN_COSINE)
      .sort((a, b) => b.cosine - a.cosine)
      .slice(0, Math.max(query.cap, 64))
      .filter((row) => keywords(row.id))
  }
  const fileHits = query.preparePaths()
  if (query.paths.length) {
    const similarities = new Map(pool.near.map((row) => [row.id, row.cosine]))
    const relevant = (id: string) =>
      query.byPath(id) || (similarities.get(id) ?? 0) >= SPECIFIC_COSINE
    wordHits = [...new Set([...fileHits, ...wordHits.filter(relevant)])]
    candidates = candidates.filter((row) => relevant(row.id))
  }
  const symbols = query.symbolRelevance()
  if (symbols) {
    wordHits = wordHits.filter(symbols)
    candidates = candidates.filter((row) => symbols(row.id))
  }
  return { wordHits, candidates }
}

function currentRecord(query: MemoryQuery, id: string) {
  const record = query.db.read(id)
  if (!record || record.project !== query.input.project) return null
  return record.state === "active" || query.input.options.includeRetired === true ? record : null
}

function project(query: MemoryQuery, ranked: string[], pins: Set<string>, limit: number) {
  const lessons: MemoryPreview[] = [],
    contentSeen = new Set<string>()
  for (const id of ranked) {
    const record = currentRecord(query, id)
    if (!record) continue
    if (!query.managing) {
      const canonical = record.content.trim()
      if (contentSeen.has(canonical)) continue
      contentSeen.add(canonical)
    }
    lessons.push({
      ...preview(record),
      ...localFacts(query.db, id),
      pinned: pins.has(id),
      shared: query.db.isShared(id),
    })
    if (lessons.length === limit) break
  }
  return lessons
}

/** How much of a lesson's body counts for shared words; the rest counts only through meaning. */
const GIST_CHARS = 160

/**
 * The ids whose lesson shows strong evidence for the query: a close meaning, or two words shared
 * with its title and the start of its body. A long body shares two words with almost any query.
 */
function strongOnly(
  query: MemoryQuery,
  pool: SearchCandidates,
  ranked: string[],
  exact: ReadonlySet<string>,
) {
  // Someone who types one name expects the lesson that says it, wherever in its text.
  const named = contentWords(query.input.text).length === 1 ? exact : new Set<string>()
  const similarities = new Map(pool.near.map((row) => [row.id, row.cosine]))
  return ranked.filter((id) => {
    if (named.has(id)) return true
    const record = query.db.read(id)
    if (record === null) return false
    const gist = `${record.title}\n${cutChars(record.content, GIST_CHARS)}`
    return strongPersonalHit(query.input.text, gist, similarities.get(id) ?? 0)
  })
}

export function searchResults(query: MemoryQuery, pool: SearchCandidates, limit: number) {
  const { wordHits, candidates } = narrow(query, pool)
  const exact = query.exact(wordHits)
  const fused = fuseRanks(wordHits, candidates, query.cap, exact)
  const ranked = query.input.options.strongOnly ? strongOnly(query, pool, fused, exact) : fused,
    pins = new Set(query.db.pinnedIds(query.input.project))
  if (query.paths.length) ranked.sort((a, b) => Number(query.byPath(b)) - Number(query.byPath(a)))
  // Stable sorting keeps relevance within each group: what was typed, then pinned, then the rest.
  ranked.sort((a, b) => Number(pins.has(b)) - Number(pins.has(a)))
  const lessons = project(
    query,
    exactFirst(ranked, exact, (id) => id),
    pins,
    limit,
  )
  return { lessons, exact: lessons.map(({ id }) => id).filter((id) => exact.has(id)) }
}
