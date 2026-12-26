import type { Ctx } from "../../ctx.ts"
import type { MemoryRecordView, MemorySources } from "../../memory-contracts.ts"
import { MemoryChangedLessons } from "./changed-lessons.ts"
import type { MemoryService, MemoryServiceOptions } from "./index.ts"
import { localFacts } from "./local-facts.ts"
import type { MemoryMutations } from "./mutations.ts"
import { MEMORY_NOT_FOUND } from "./not-found.ts"
import type { MemoryProjects } from "./projects.ts"
import type { MemoryRuntime } from "./runtime.ts"
import { MemorySourceObservation, sourceLessons, uncheckedSources } from "./source-observation.ts"
import { covers, gitReader } from "./sources.ts"
import { preview, segment } from "./validation.ts"

export class MemorySourceCatalog {
  private readonly changed: MemoryChangedLessons
  constructor(
    private readonly ctx: Ctx,
    private readonly runtime: MemoryRuntime,
    private readonly projects: MemoryProjects,
    private readonly mutations: MemoryMutations,
    private readonly options: MemoryServiceOptions,
  ) {
    this.changed = new MemoryChangedLessons(runtime, projects, this.sources.bind(this))
  }
  async sources(projectId: string): Promise<Map<string, MemorySources>> {
    const db = await this.runtime.catalog(),
      project = this.projects.get(db, projectId)
    const lessons = sourceLessons(db, projectId)
    if (!project.git) return uncheckedSources(lessons, "This project is not a Git repository.")
    const head = (await this.projects.headOf(project)) ?? "none"
    const observation = new MemorySourceObservation(
      { ctx: this.ctx, runtime: this.runtime, mutations: this.mutations },
      db,
      projectId,
      lessons,
      head,
    )
    return observation.read(project.root, this.options.readGit ?? gitReader)
  }
  /** The sources of each listed lesson that is active; a project Git cannot read adds none. */
  async withSources<T extends { id: string; project: string; state: string }>(
    items: T[],
  ): Promise<(T & { sources?: MemorySources })[]> {
    const byProject = new Map<string, Map<string, MemorySources>>()
    for (const project of new Set(items.filter((i) => i.state === "active").map((i) => i.project)))
      byProject.set(project, await this.sources(project).catch(() => new Map()))
    const db = await this.runtime.catalog()
    return items.map((item) => {
      const sources =
        item.state === "active" ? byProject.get(item.project)?.get(item.id) : undefined
      // A list can predate retirement by its own source-count read. The catalog's current state wins,
      // even when the remaining-active cache no longer has that retired lesson's source observation.
      if (item.state === "active" && db.read(item.id)?.state === "retired")
        return { ...item, state: "retired", ...localFacts(db, item.id) }
      return sources ? { ...item, sources } : item
    })
  }
  async list(query: Parameters<MemoryService["list"]>[0] = {}) {
    const db = await this.runtime.catalog()
    if (query.project) this.projects.get(db, query.project)
    if (query.sources !== undefined && query.sources !== "changed")
      throw new Error("Unknown memory sources filter.")
    if (query.sources === "changed") {
      const page = await this.changed.list(query)
      return { ...page, changed: page.total }
    }
    const page = db.list(query)
    const changed = await this.changed
      .list({
        ...query,
        query: undefined,
        cursor: undefined,
        limit: 1,
      })
      .then((found) => found.total)
      .catch(() => undefined)
    return {
      ...page,
      items: await this.withSources(
        page.items.map((item) => ({ ...item, ...localFacts(db, item.id) })),
      ),
      ...(changed === undefined ? {} : { changed }),
    }
  }
  async read(...[id]: Parameters<MemoryService["read"]>) {
    if (!segment(id)) throw new Error("Invalid memory identity")
    const db = await this.runtime.catalog(),
      record = db.read(id)
    if (!record) throw new Error(MEMORY_NOT_FOUND)
    const [view] = await this.withSources([
      { ...record, ...localFacts(db, id), pinned: db.isPinned(id), shared: db.isShared(id) },
    ])
    return view as MemoryRecordView
  }
  async lessonsOn(...[projectId, paths]: Parameters<MemoryService["lessonsOn"]>) {
    const db = await this.runtime.catalog()
    this.projects.get(db, projectId)
    const records = db
      .activeRecords(projectId)
      .filter((record) => record.files.some((file) => paths.some((path) => covers(file, path))))
    return this.withSources(
      records.map((record) => ({
        ...preview(record),
        ...localFacts(db, record.id),
        pinned: db.isPinned(record.id),
        shared: db.isShared(record.id),
      })),
    )
  }
}
