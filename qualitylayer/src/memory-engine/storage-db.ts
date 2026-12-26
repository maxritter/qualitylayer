import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { chmod, lstat } from "node:fs/promises"
import { join, resolve } from "node:path"
import {
  MEMORY_ENGINE_DB_MAX_BYTES,
  MEMORY_IDENTITY_MAX_BYTES,
  MEMORY_INDEX_MAX_BYTES,
  MEMORY_INDEXES_MAX_BYTES,
} from "../core/home-caps.ts"
import { materializeMemoryEngine, privateDirectory } from "./extract.ts"
import { embeddedMemoryEngine, type MemoryEnginePayload } from "./payload.ts"
import { MemoryStdio } from "./stdio.ts"
import { indexStorageLock, indexStorageUsage } from "./storage.ts"

export type MemoryEngineConfig = {
  home: string
  payload?: MemoryEnginePayload
  timeout: number
  maximum: number
  projectBytes: number
  totalBytes: number
  databaseBytes: number
  identityBytes: number
}

export type EngineSessionState = {
  config: MemoryEngineConfig
  closed: boolean
  active: MemoryStdio | null
  own: Set<Promise<unknown>>
}

const queues = new Map<string, { tail: Promise<unknown>; count: number }>()

export function engineProjectKey(project: string): string {
  return createHash("sha256").update(project).digest("hex")
}

export function validateIdentifier(value: string, name: string): void {
  const hasControl =
    typeof value === "string" && Array.from(value).some((character) => character.charCodeAt(0) < 32)
  if (typeof value !== "string" || !value.trim() || value.length > 256 || hasControl)
    throw new Error(`Invalid memory ${name}`)
}

function isValidByteLimit(value: number, min: number, max: number): boolean {
  return Number.isSafeInteger(value) && value >= min && value <= max
}

export function resolveEngineConfig(options: {
  home: string
  payload?: MemoryEnginePayload
  timeoutMs?: number
  maxPending?: number
  maxProjectBytes?: number
  maxTotalBytes?: number
}): MemoryEngineConfig {
  const home = resolve(options.home)
  if (options.timeoutMs !== undefined && !Number.isFinite(options.timeoutMs))
    throw new Error("Invalid memory engine timeout")
  if (options.maxPending !== undefined && !Number.isSafeInteger(options.maxPending))
    throw new Error("Invalid memory engine queue limit")
  const timeout = Math.max(100, Math.min(30000, options.timeoutMs ?? 5000))
  const maximum = Math.max(1, Math.min(32, options.maxPending ?? 16))
  const projectBytes = options.maxProjectBytes ?? MEMORY_INDEX_MAX_BYTES
  const totalBytes = options.maxTotalBytes ?? MEMORY_INDEXES_MAX_BYTES
  if (
    !isValidByteLimit(projectBytes, 1024 * 1024, MEMORY_INDEX_MAX_BYTES) ||
    !isValidByteLimit(totalBytes, projectBytes, MEMORY_INDEXES_MAX_BYTES)
  ) {
    throw new Error("Invalid memory index storage limits")
  }
  return {
    home,
    payload: options.payload,
    timeout,
    maximum,
    projectBytes,
    totalBytes,
    databaseBytes: Math.min(MEMORY_ENGINE_DB_MAX_BYTES, Math.floor(projectBytes / 4)),
    identityBytes: Math.min(MEMORY_IDENTITY_MAX_BYTES, Math.floor(projectBytes / 8)),
  }
}

async function openIdentityDb(dataDir: string, identityBytes: number): Promise<Database> {
  const mapPath = join(dataDir, "identity.db")
  try {
    const info = await lstat(mapPath)
    if (!info.isFile() || info.isSymbolicLink())
      throw new Error("Linked memory identity index is refused")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  const map = new Database(mapPath, { create: true })
  try {
    await chmod(mapPath, 0o600)
    const pageSize =
      map.query<{ page_size: number }, []>("PRAGMA page_size").get()?.page_size ?? 4096
    const pages = Math.floor(identityBytes / pageSize)
    const actual = map
      .query<{ max_page_count: number }, []>(`PRAGMA max_page_count=${pages}`)
      .get()?.max_page_count
    if (actual === undefined || actual > pages)
      throw new Error("Memory identity index exceeds its storage limit")
    map.exec(
      "PRAGMA busy_timeout = 3000; PRAGMA journal_size_limit=0; PRAGMA temp_store=MEMORY; CREATE TABLE IF NOT EXISTS identity (id TEXT PRIMARY KEY, observation INTEGER NOT NULL UNIQUE, revision INTEGER NOT NULL);",
    )
    return map
  } catch (error) {
    map.close()
    throw error
  }
}

async function assertPreStorageBudget(
  stores: string,
  key: string,
  config: MemoryEngineConfig,
): Promise<void> {
  const before = await indexStorageUsage(stores)
  const currentBytes = before.projects.get(key) ?? 0
  if (
    currentBytes > config.projectBytes ||
    before.total > config.totalBytes ||
    before.total + config.projectBytes - currentBytes > config.totalBytes
  ) {
    throw new Error("Project memory index exceeds its storage limit; saved records are preserved")
  }
}

async function assertPostStorageBudget(
  stores: string,
  key: string,
  config: MemoryEngineConfig,
): Promise<void> {
  const after = await indexStorageUsage(stores)
  if (after.total > config.totalBytes || (after.projects.get(key) ?? 0) > config.projectBytes) {
    throw new Error("Project memory index exceeds its storage limit; saved records are preserved")
  }
}

async function executeWithLockedStore<T>(
  state: EngineSessionState,
  project: string,
  operation: (engine: MemoryStdio, map: Database) => Promise<T>,
): Promise<T> {
  const { config } = state
  if (state.closed) throw new Error("Project memory engine is closed")
  const payload = config.payload ?? embeddedMemoryEngine()
  const binary = await materializeMemoryEngine(config.home, payload)
  if (state.closed) throw new Error("Project memory engine is closed")
  const memory = join(config.home, "memory")
  const isolated = join(memory, "runtime")
  const stores = join(memory, "indexes")
  await privateDirectory(isolated)
  await privateDirectory(stores)
  const release = await indexStorageLock(memory, config.timeout)
  try {
    const key = engineProjectKey(project)
    const data = join(stores, key)
    await privateDirectory(data)
    await assertPreStorageBudget(stores, key, config)
    const map = await openIdentityDb(data, config.identityBytes)
    try {
      if (state.closed) throw new Error("Project memory engine is closed")
      const engine = MemoryStdio.start(
        binary,
        isolated,
        data,
        key,
        config.timeout,
        config.databaseBytes,
      )
      state.active = engine
      let value: T
      try {
        await engine.initialize(payload.version)
        value = await operation(engine, map)
      } finally {
        await engine.close()
        state.active = null
      }
      await assertPostStorageBudget(stores, key, config)
      return value
    } finally {
      map.close()
    }
  } finally {
    release()
  }
}

export function runSerializedEngineTask<T>(
  state: EngineSessionState,
  project: string,
  operation: (engine: MemoryStdio, map: Database) => Promise<T>,
): Promise<T> {
  try {
    validateIdentifier(project, "project")
    if (state.closed) throw new Error("Project memory engine is closed")
    const queue = queues.get(state.config.home) ?? { tail: Promise.resolve(), count: 0 }
    if (queue.count >= state.config.maximum) throw new Error("Project memory engine is busy")
    queue.count++
    queues.set(state.config.home, queue)
    const result = queue.tail
      .catch(() => {})
      .then(() => executeWithLockedStore(state, project, operation))
    queue.tail = result
    state.own.add(result)
    void result
      .finally(() => {
        state.own.delete(result)
        queue.count--
        if (queue.count === 0) queues.delete(state.config.home)
      })
      .catch(() => {})
    return result
  } catch (error) {
    return Promise.reject(error)
  }
}
