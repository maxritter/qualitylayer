import type { Ctx } from "../../ctx.ts"
import type { MemorySources } from "../../memory-contracts.ts"
import type { MemoryCatalogAdapter } from "./index.ts"
import { localFacts } from "./local-facts.ts"
import type { MemoryMutations } from "./mutations.ts"
import type { MemoryRuntime } from "./runtime.ts"
import { checkPoint, type GitReader, projectSources, type SourcesLesson } from "./sources.ts"
import { lastUsed } from "./usage.ts"
import { hash } from "./validation.ts"

const STALE_MS = 90 * 24 * 60 * 60 * 1000
const sourcesKey = (project: string) => `sources:${project}`

export function sourceLessons(db: MemoryCatalogAdapter, project: string): SourcesLesson[] {
  return db
    .activeRecords(project)
    .map((record) => ({ record, checked: localFacts(db, record.id).checked }))
}

export function uncheckedSources(
  lessons: SourcesLesson[],
  reason: string,
): Map<string, MemorySources> {
  return new Map(
    lessons.map(({ record }) => [
      record.id,
      record.files.length ? { state: "unchecked", reason } : { state: "none" },
    ]),
  )
}

type SourceOwner = { ctx: Ctx; runtime: MemoryRuntime; mutations: MemoryMutations }

/** A Git observation belongs to these exact revisions and effective local check points. */
export class MemorySourceObservation {
  private readonly observed: string
  constructor(
    private readonly owner: SourceOwner,
    private readonly db: MemoryCatalogAdapter,
    private readonly project: string,
    private readonly lessons: SourcesLesson[],
    private readonly head: string,
  ) {
    this.observed = this.identity(lessons)
  }

  private active() {
    return sourceLessons(this.db, this.project)
  }

  private identity(rows: SourcesLesson[]) {
    return hash(
      JSON.stringify(
        rows
          .map(({ record, checked }) => [record.id, record.revision, checkPoint(record, checked)])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ),
    )
  }

  private key(rows: SourcesLesson[]) {
    return `${this.head}:${this.db.meta(`generation:${this.project}`) ?? "0"}:${this.identity(rows)}:first:snapshot`
  }

  async read(root: string, git: GitReader) {
    const cached = this.cached()
    if (cached) return this.settle(cached, false)
    return this.settle(await projectSources(root, this.lessons, git), true)
  }

  private cached(): Map<string, MemorySources> | null {
    try {
      const cached = JSON.parse(this.db.meta(sourcesKey(this.project)) || "null") as {
        key?: string
        states?: Record<string, MemorySources>
      } | null
      if (cached?.key === this.key(this.lessons) && cached.states)
        return new Map(Object.entries(cached.states))
    } catch {
      // A damaged cache is read again from Git.
    }
    return null
  }

  private async settle(found: Map<string, MemorySources>, cache: boolean) {
    const now = this.owner.ctx.clock.now()
    return this.owner.runtime.mutate(async (locked) => {
      const current = this.active()
      if (this.identity(current) !== this.observed)
        return uncheckedSources(
          current,
          "Its lesson changed while its files were being read. Read it again.",
        )
      for (const [id, state] of found) await this.retire(locked, { id, state, now })
      if (cache) this.cache(locked, found)
      return found
    })
  }

  private async retire(
    db: MemoryCatalogAdapter,
    observation: { id: string; state: MemorySources; now: number },
  ) {
    const { id, state, now } = observation
    // A restore's local marker wins over an older Git observation.
    if (db.meta(`auto-retired:${id}`)) return
    const old = db.read(id)
    if (old?.state !== "active") return
    // Files gone retire a lesson; changed files do only once no agent has used it for 90 days.
    const stale =
      state.state === "changed" &&
      state.first !== undefined &&
      now - state.first.at > STALE_MS &&
      now - lastUsed(db, old) > STALE_MS
    if (state.state !== "gone" && !stale) return
    const commits = state.state === "gone" ? undefined : (state.commits ?? 1)
    db.setMeta(`auto-retired:${id}`, "1")
    const checked = new Date(checkPoint(old, localFacts(db, id).checked).at)
    await this.owner.mutations.setLifecycle(db, old, false, {
      reason:
        commits === undefined
          ? "its files are gone"
          : `Its files changed in ${commits} ${commits === 1 ? "commit" : "commits"} since it was last checked on ${checked.toISOString().slice(0, 10)}, and no agent has used it for 90 days.`,
      by: "qualitylayer",
    })
  }

  private cache(db: MemoryCatalogAdapter, found: Map<string, MemorySources>) {
    const remaining = this.active(),
      ids = new Set(remaining.map(({ record }) => record.id))
    db.setMeta(
      sourcesKey(this.project),
      JSON.stringify({
        key: this.key(remaining),
        states: Object.fromEntries([...found].filter(([id]) => ids.has(id))),
      }),
    )
  }
}
