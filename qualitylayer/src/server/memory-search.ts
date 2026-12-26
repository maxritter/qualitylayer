import { createHash } from "node:crypto"
import { exactFirst } from "../core/memory/ranking.ts"
import type { MemoryPage, MemoryPreview, MemoryQuery } from "../memory-contracts.ts"
import { type MemoryHandlerService, MemoryRequestError } from "./memory-http.ts"

/** A query without a project searches the projects that hold a lesson, this many at a time. */
const SEARCHED_PROJECTS = 50
/** The most lessons one project contributes to a query's results. */
const SEARCH_PER_PROJECT = 100

/** Where a ranked search stands: which window of projects, and how far into its merged results. */
type Place = { window: number; offset: number }

function placeKey(words: string, input: MemoryQuery): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        words,
        input.project ?? "",
        input.source ?? "",
        input.scope ?? "",
        input.sources ?? "",
        ...(input.state ? [input.state] : []),
      ]),
    )
    .digest("hex")
    .slice(0, 16)
}

function encodePlace(place: Place, key: string): string {
  return Buffer.from(JSON.stringify({ ...place, key })).toString("base64url")
}

function isValidPlace(raw: Record<string, unknown>, key: string): raw is Place & { key: string } {
  if (raw.key !== key) return false
  const validWindow = Number.isSafeInteger(raw.window) && (raw.window as number) >= 0
  const validOffset = Number.isSafeInteger(raw.offset) && (raw.offset as number) >= 0
  return validWindow && validOffset
}

function decodePlace(value: string | undefined, key: string): Place {
  if (!value) return { window: 0, offset: 0 }
  try {
    const raw = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >
    if (isValidPlace(raw, key)) return { window: raw.window, offset: raw.offset }
  } catch {
    // Falls through to the error below.
  }
  throw new MemoryRequestError("This page of results is no longer valid. Search again.")
}

/** The projects of one window of a query without a project, and whether more follow. */
async function searchWindow(
  service: MemoryHandlerService,
  window: number,
  retiredOnly: boolean,
): Promise<{ projects: string[]; more: boolean }> {
  const first = window * SEARCHED_PROJECTS
  const holders: string[] = []
  for (let cursor: string | undefined; holders.length <= first + SEARCHED_PROJECTS; ) {
    const page = await service.projects({
      cursor,
      limit: 100,
      ...(retiredOnly ? { recordState: "retired" as const } : {}),
    })
    for (const project of page.items) if (retiredOnly || project.count > 0) holders.push(project.id)
    if (page.next === null) break
    cursor = page.next
  }
  return {
    projects: holders.slice(first, first + SEARCHED_PROJECTS),
    more: holders.length > first + SEARCHED_PROJECTS,
  }
}

function interleaveByRank(found: MemoryPreview[][]): MemoryPreview[] {
  // Each project's list is in rank order; take one from each in turn so no project crowds the rest.
  const items: MemoryPreview[] = []
  for (let rank = 0; found.some((lessons) => rank < lessons.length); rank++) {
    for (const lessons of found) {
      const lesson = lessons[rank]
      if (lesson) items.push(lesson)
    }
  }
  return items
}

async function resolveSearchProjects(
  service: MemoryHandlerService,
  input: MemoryQuery,
  window: number,
): Promise<{ projects: string[]; more: boolean }> {
  if (input.project) {
    return window === 0 ? { projects: [input.project], more: false } : { projects: [], more: false }
  }
  return searchWindow(service, window, input.state === "retired")
}

/**
 * The lesson list. A query is ranked by the same fused search the agents use (words and meaning), so
 * a rephrased query finds its lesson; no query, or memory paused, lists by date as before. Unlike
 * the agents' search it includes retired lessons, so one can be found and restored, and a source or
 * scope narrows the matches before any limit. Pages carry a cursor and an exact total for what was
 * searched; across many projects the cursor moves on to the next window of projects.
 */
export async function listMemoryRecords(
  service: MemoryHandlerService,
  input: MemoryQuery,
): Promise<MemoryPage<MemoryPreview>> {
  const words = input.query?.trim()
  if (!words || !(await service.settings({})).enabled) return service.list(input)
  const key = placeKey(words, input)
  const place = decodePlace(input.cursor, key)
  const { projects, more } = await resolveSearchProjects(service, input, place.window)
  const options = {
    includeRetired: true,
    ...(input.source && input.source !== "all" ? { source: input.source } : {}),
    ...(input.scope && input.scope !== "all" ? { scope: input.scope } : {}),
  }
  const found: MemoryPreview[][] = []
  const exact = new Set<string>()
  for (const project of projects) {
    const result = await service.search(project, words, SEARCH_PER_PROJECT, options)
    for (const id of result.exact ?? []) exact.add(id)
    found.push(
      result.lessons.filter(
        (lesson) =>
          (input.sources !== "changed" || lesson.sources?.state === "changed") &&
          (!input.state || lesson.state === input.state),
      ),
    )
  }
  const items = exactFirst(interleaveByRank(found), exact, ({ id }) => id)
  const end = place.offset + (input.limit ?? 20)
  const next =
    end < items.length
      ? encodePlace({ window: place.window, offset: end }, key)
      : more
        ? encodePlace({ window: place.window + 1, offset: 0 }, key)
        : null
  return { items: items.slice(place.offset, end), total: items.length, next }
}
