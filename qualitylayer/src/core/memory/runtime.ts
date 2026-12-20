import { randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { MemoryEmbedder, MemoryEngine, MemoryRecord } from "../../memory-contracts.ts"
import { MemoryCatalog } from "../../memory-store/catalog.ts"
import type { MemoryCatalogAdapter, MemoryServiceOptions } from "./index.ts"
import { pinRetry } from "./local-facts.ts"
import { VECTOR_DIMENSIONS, VECTOR_MODEL } from "./ranking.ts"
import { USAGE_SINCE } from "./usage.ts"

export type VectorRow = { id: string; revision: number; title: string; content: string }
export const VECTORS_PER_SEARCH = 64
const VECTORS_PER_PASS = 32

/** One service owns the canonical catalog and its disposable indexes and vectors. */
export class MemoryRuntime {
  private opening: Promise<MemoryCatalogAdapter> | undefined
  private closed = false
  private failure: string | undefined
  private readonly embedder: MemoryEmbedder | undefined

  constructor(
    private readonly ctx: Ctx,
    readonly engine: MemoryEngine | undefined,
    private readonly options: Pick<MemoryServiceOptions, "openCatalog" | "embedder">,
  ) {
    this.embedder = options.embedder
  }

  get hasEmbedder() {
    return !!this.embedder
  }
  get embeddingIssue() {
    return this.failure
  }

  catalog(): Promise<MemoryCatalogAdapter> {
    if (this.closed) throw new Error("Memory service is closed")
    this.opening ??= this.openCatalog()
    return this.opening
  }

  private async openCatalog() {
    const directory = join(this.ctx.home, "memory")
    await this.ctx.fs.assertSafeDirectory?.(directory)
    await this.ctx.fs.mkdir(directory, { mode: 0o700 })
    if (this.ctx.fs.lstat) {
      const entry = await this.ctx.fs.lstat(join(directory, "catalog.sqlite"))
      if (entry && entry.kind !== "file") throw new Error("Memory catalog must be a regular file")
    }
    const file = join(directory, "catalog.sqlite")
    const db = this.options.openCatalog ? this.options.openCatalog(file) : new MemoryCatalog(file)
    const origin = db.ensureMeta("origin", randomUUID())
    // Lessons used before use was recorded count as used now.
    if (!db.meta(USAGE_SINCE)) db.setMeta(USAGE_SINCE, String(this.ctx.clock.now()))
    db.migrateRepositorySources(origin)
    // Tag private answers before migrating older publications.
    db.tagAnswers()
    db.publishExisting(origin)
    return db
  }

  async mutate<T>(action: (db: MemoryCatalogAdapter) => Promise<T>): Promise<T> {
    const db = await this.catalog()
    return this.ctx.fs.withLock(join(this.ctx.home, "memory", "mutation.lock"), () => action(db))
  }

  async index(record: MemoryRecord) {
    if (!this.engine) return
    try {
      if (record.state === "retired") await this.engine.remove(record.project, record.id)
      else {
        await this.engine.upsert(record.project, record)
        const db = await this.catalog(),
          pinned = db.isPinned(record.id)
        if (pinned || db.meta(pinRetry(record.id)))
          await this.engine.pin(record.project, record.id, pinned)
      }
      const db = await this.catalog()
      if (db.meta(pinRetry(record.id))) db.setMeta(pinRetry(record.id), "")
      db.acknowledgeIndex(record.id, record.revision)
      db.healIndex(record.project)
    } catch {
      ;(await this.catalog()).failIndex(record.project)
    }
  }

  private embedFailed(cause: unknown) {
    const detail = (cause instanceof Error ? cause.message : "unknown error")
      .replace(/(?:\/|[A-Za-z]:\\)[^\s:;,)]+/g, "<path>")
      .slice(0, 160)
    this.failure ??= `Meaning search is unavailable (${detail}); lessons are found by words only.`
  }

  async embedTexts(texts: string[]): Promise<Float32Array[] | null> {
    if (!this.embedder || this.failure || !texts.length) return null
    try {
      const vectors = await this.embedder.embed(texts)
      if (
        vectors.length !== texts.length ||
        vectors.some((vector) => vector.length !== VECTOR_DIMENSIONS)
      )
        throw new Error("The embedder returned vectors of the wrong shape")
      return vectors
    } catch (cause) {
      this.embedFailed(cause)
      return null
    }
  }

  computeVectors(rows: VectorRow[]) {
    return this.embedTexts(rows.map((row) => `${row.title}\n${row.content}`))
  }

  keepVectors(db: MemoryCatalogAdapter, rows: VectorRow[], vectors: Float32Array[]) {
    return rows.filter((row, i) =>
      db.setVector(row.id, row.revision, VECTOR_MODEL, vectors[i] as Float32Array),
    ).length
  }

  /** The caller already holds the catalog mutation lock. */
  async embedRows(db: MemoryCatalogAdapter, rows: VectorRow[]) {
    const vectors = await this.computeVectors(rows)
    if (vectors) this.keepVectors(db, rows, vectors)
  }

  async close() {
    if (this.closed) return
    this.closed = true
    try {
      if (this.opening) (await this.opening.catch(() => null))?.close()
    } finally {
      this.embedder?.close()
      await this.engine?.close()
    }
  }
  async reindex() {
    const db = await this.catalog()
    let embedded = 0
    for (;;) {
      const rows = db.missingVectors(VECTOR_MODEL, VECTORS_PER_PASS)
      const vectors = await this.computeVectors(rows)
      if (!vectors) break
      const written = await this.mutate(async (locked) => this.keepVectors(locked, rows, vectors))
      if (!written) break
      embedded += written
    }
    return { embedded, ...(this.embeddingIssue ? { issue: this.embeddingIssue } : {}) }
  }
}
