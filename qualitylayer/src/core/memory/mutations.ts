import type { Ctx } from "../../ctx.ts"
import type { MemoryRecord, MemoryRetiredBy } from "../../memory-contracts.ts"
import { PERSONAL_NO_CONFIRM, PERSONAL_PROJECT } from "../../memory-contracts.ts"
import type { MemoryCatalogAdapter, MemoryService } from "./index.ts"
import { saveLifecycle } from "./lifecycle.ts"
import { checkedKey, localFacts } from "./local-facts.ts"
import { MEMORY_NOT_FOUND } from "./not-found.ts"
import type { MemoryProjects } from "./projects.ts"
import type { MemoryRuntime } from "./runtime.ts"
import { segment } from "./validation.ts"

const sourcesKey = (project: string) => `sources:${project}`
const REASON_MAX = 300
type RetiredWhy = { reason: string; by: MemoryRetiredBy }
/** A lesson the person retires themselves needs no reason. */
const RETIRED_BY_HAND: RetiredWhy = { reason: "", by: "you" }

export class MemoryMutations {
  constructor(
    private readonly ctx: Ctx,
    private readonly runtime: MemoryRuntime,
    private readonly projects: MemoryProjects,
  ) {}
  /**
   * Retires or restores one lesson; the caller holds the mutation lock. A retired lesson loses its
   * pin and keeps why on this computer; a restore clears it. A lesson already retired keeps its reason.
   */
  async setLifecycle(
    db: MemoryCatalogAdapter,
    old: MemoryRecord,
    active: boolean,
    why: RetiredWhy = RETIRED_BY_HAND,
    replacedBy?: string,
  ): Promise<MemoryRecord> {
    const record = db.atomic(() =>
      saveLifecycle(db, old, { active, now: this.ctx.clock.now(), why, replacedBy }),
    )
    if (record === old && db.pending(old.id) === null) return old
    await this.runtime.index(record)
    if (record.state === "active") await this.runtime.embedRows(db, [record])
    return record
  }
  async retire(...[id, active, why]: Parameters<MemoryService["retire"]>) {
    if (typeof active !== "boolean") throw new Error("Invalid memory lifecycle change")
    if (
      why !== undefined &&
      (typeof why.reason !== "string" ||
        why.reason.length > REASON_MAX ||
        !["qualitylayer", "review", "agent", "you"].includes(why.by))
    )
      throw new Error(`A retirement reason is text of at most ${REASON_MAX} characters.`)
    return this.runtime.mutate(async (db) => {
      const old = db.read(id)
      if (!old) throw new Error(MEMORY_NOT_FOUND)
      const record = await this.setLifecycle(db, old, active, why)
      return {
        ...record,
        ...localFacts(db, id),
        pinned: db.isPinned(id),
        shared: db.isShared(id),
      }
    })
  }
  async confirm(...[id, reason]: Parameters<MemoryService["confirm"]>) {
    if (!segment(id)) throw new Error("Invalid memory identity")
    if (reason !== undefined && (typeof reason !== "string" || reason.length > REASON_MAX))
      throw new Error(`A reason is text of at most ${REASON_MAX} characters.`)
    return this.runtime.mutate(async (db) => {
      const record = db.read(id)
      if (!record) throw new Error(MEMORY_NOT_FOUND)
      if (record.project === PERSONAL_PROJECT) throw new Error(PERSONAL_NO_CONFIRM)
      if (record.state !== "active")
        throw new Error("A retired lesson cannot be confirmed. Restore it first.")
      const head = await this.projects.headOf(this.projects.get(db, record.project))
      if (!head) throw new Error("Only a lesson of a Git repository can be confirmed at a commit.")
      db.setMeta(sourcesKey(record.project), "")
      db.setMeta(
        checkedKey(id),
        JSON.stringify({
          commit: head,
          at: this.ctx.clock.now(),
          ...(reason?.trim() ? { reason: reason.trim() } : {}),
        }),
      )
      return {
        ...record,
        ...localFacts(db, id),
        pinned: db.isPinned(id),
        shared: db.isShared(id),
      }
    })
  }
}
