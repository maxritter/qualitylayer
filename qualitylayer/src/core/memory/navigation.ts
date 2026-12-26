import type { MemoryPreview } from "../../memory-contracts.ts"
import type { MemoryService } from "./index.ts"
import { pinRetry } from "./local-facts.ts"
import { MEMORY_NOT_FOUND } from "./not-found.ts"
import type { MemoryProjects } from "./projects.ts"
import type { MemoryRuntime } from "./runtime.ts"
import { preview, segment } from "./validation.ts"

const MEMORY_PINS_MAX = 5
const MEMORY_PINS_FULL = `${MEMORY_PINS_MAX} lessons are pinned in this project. Unpin one to pin this.`
export class MemoryNavigation {
  constructor(
    private readonly runtime: MemoryRuntime,
    private readonly projects: MemoryProjects,
  ) {}
  async pin(...[id, pinned]: Parameters<MemoryService["pin"]>) {
    if (!segment(id)) throw new Error("Invalid memory identity")
    if (typeof pinned !== "boolean") throw new Error("Invalid memory pin")
    return this.runtime.mutate(async (db) => {
      const record = db.read(id)
      if (!record) throw new Error(MEMORY_NOT_FOUND)
      this.projects.get(db, record.project)
      const was = db.isPinned(id)
      if (pinned && record.state !== "active")
        throw new Error("A retired lesson cannot be pinned. Restore it first.")
      if (pinned && !was && db.pinnedIds(record.project).length >= MEMORY_PINS_MAX)
        throw new Error(MEMORY_PINS_FULL)
      db.setPinned(id, pinned)
      if (
        this.runtime.engine &&
        record.state === "active" &&
        (was !== pinned || db.pending(id) !== null)
      ) {
        try {
          await this.runtime.engine.pin(record.project, id, pinned)
          db.healIndex(record.project)
        } catch {
          // The catalog owns the pin; the next write of this lesson tells the index again,
          // whether it was pinned or unpinned.
          db.setMeta(pinRetry(id), "1")
          db.markPending(id, record.project, record.revision)
          db.failIndex(record.project)
        }
      }
      return { ...record, pinned, shared: db.isShared(id) }
    })
  }
  async pinned(...[projectId]: Parameters<MemoryService["pinned"]>) {
    const db = await this.runtime.catalog()
    this.projects.get(db, projectId)
    const lessons: MemoryPreview[] = []
    for (const id of db.pinnedIds(projectId).slice(0, MEMORY_PINS_MAX)) {
      const record = db.read(id)
      if (record?.project === projectId && record.state === "active")
        lessons.push({ ...preview(record), pinned: true, shared: db.isShared(id) })
    }
    return lessons
  }
  async neighbours(...[id, around]: Parameters<MemoryService["neighbours"]>) {
    if (!segment(id)) throw new Error("Invalid memory identity")
    if (!Number.isSafeInteger(around) || around < 1 || around > 3)
      throw new Error("Choose 1 to 3 neighbours.")
    const db = await this.runtime.catalog(),
      record = db.read(id)
    if (!record) throw new Error(MEMORY_NOT_FOUND)
    if (!this.runtime.engine || record.state !== "active") return []
    try {
      const pins = new Set(db.pinnedIds(record.project)),
        found: MemoryPreview[] = []
      for (const neighbour of await this.runtime.engine.neighbours(record.project, id, around)) {
        const other = db.read(neighbour)
        if (other?.project === record.project && other.state === "active" && other.id !== id)
          found.push({
            ...preview(other),
            pinned: pins.has(other.id),
            shared: db.isShared(other.id),
          })
      }
      return found.slice(0, around * 2)
    } catch {
      return []
    }
  }
}
