import type { MemoryRecord } from "../../memory-contracts.ts"
import { historyPath, preserveOriginalFile, readHistory, sameBytes } from "./history-storage.ts"
import { segment } from "./identity.ts"
import { LEGACY_MEMORY_DIRECTORY, MEMORY_DIRECTORY } from "./repository.ts"
import { decodeMemoryFile, type MemoryRepositoryIO } from "./repository-io.ts"
import {
  MEMORY_EXCHANGE_FILES_MAX,
  MEMORY_RECORD_MAX_BYTES,
  validateRecord,
  validateRepositoryRecord,
} from "./validation.ts"

type Entry = {
  origin: string
  source: string
  target: string
  bytes: Uint8Array
  current: Uint8Array | null
  record?: MemoryRecord
  previous?: MemoryRecord
  winner: Uint8Array
  winnerRecord?: MemoryRecord
}
const readableMaximum = 2 * 1024 * 1024

function recordAt(bytes: Uint8Array, origin: string, id: string, now: number): MemoryRecord {
  const record = validateRecord(JSON.parse(decodeMemoryFile(bytes)))
  validateRepositoryRecord(record, now)
  if (record.origin !== origin || record.id !== id || record.visibility !== "project")
    throw new Error("Legacy memory identity or visibility does not match its file")
  if (
    Math.max(record.updatedAt, record.evidence?.recordedAt ?? 0, record.retirement?.at ?? 0) >
    now + 60_000
  )
    throw new Error("Legacy memory has a future timestamp; original files were kept")
  return record
}

async function entryAt(
  io: MemoryRepositoryIO,
  origin: string,
  name: string,
  now: number,
): Promise<Entry> {
  const relative = `${origin}/${name}`
  const source = `${LEGACY_MEMORY_DIRECTORY}/${relative}`
  const target = `${MEMORY_DIRECTORY}/${relative}`
  const maximum = name === "LESSONS.md" ? readableMaximum : MEMORY_RECORD_MAX_BYTES
  const bytes = await io.read(source, maximum)
  if (bytes === null) throw new Error("Legacy memory changed during migration; retry the export")
  const current = await io.read(target, maximum)
  const result: Entry = { origin, source, target, bytes, current, winner: current ?? bytes }
  if (name !== "LESSONS.md") {
    result.record = recordAt(bytes, origin, name.slice(0, -5), now)
    if (current !== null) result.previous = recordAt(current, origin, name.slice(0, -5), now)
    result.winnerRecord = result.previous ?? result.record
    selectWinner(result, bytes, result.record)
    await historicalWinner(io, result, now)
  }
  return result
}

async function inventory(io: MemoryRepositoryIO, now: number): Promise<Entry[] | null> {
  const origins = await io.entries(LEGACY_MEMORY_DIRECTORY, MEMORY_EXCHANGE_FILES_MAX)
  if (origins === null) return null
  const entries: Entry[] = []
  for (const origin of origins) {
    if (origin.kind !== "directory" || !segment(origin.name))
      throw new Error("Unknown legacy memory entry was kept; move it explicitly before exporting")
    for (const file of (await io.entries(
      `${LEGACY_MEMORY_DIRECTORY}/${origin.name}`,
      MEMORY_EXCHANGE_FILES_MAX,
    )) ?? []) {
      if (
        file.kind !== "file" ||
        (file.name !== "LESSONS.md" && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.json$/.test(file.name))
      )
        throw new Error("Unknown legacy memory entry was kept; move it explicitly before exporting")
      if (entries.length >= MEMORY_EXCHANGE_FILES_MAX)
        throw new Error("Legacy memory exceeds its 5000-file limit")
      entries.push(await entryAt(io, origin.name, file.name, now))
    }
  }
  return entries
}

function selectWinner(entry: Entry, bytes: Uint8Array, record: MemoryRecord) {
  const previous = entry.winnerRecord
  if (
    !previous ||
    record.revision > previous.revision ||
    (record.revision === previous.revision && record.updatedAt > previous.updatedAt)
  ) {
    entry.winner = bytes
    entry.winnerRecord = record
  }
}

async function historicalWinner(io: MemoryRepositoryIO, entry: Entry, now: number) {
  const history = await readHistory(io, entry.origin, entry.record?.id as string, now)
  for (const { bytes, record } of history.records) selectWinner(entry, bytes, record)
}

async function preserveOriginal(
  io: MemoryRepositoryIO,
  entry: Entry,
  from: string,
  expected: Uint8Array,
) {
  const path = historyPath(
    entry.origin,
    entry.record?.id ?? "readable",
    expected,
    entry.record ? "json" : "md",
  )
  await preserveOriginalFile(
    io,
    from,
    path,
    expected,
    entry.record ? MEMORY_RECORD_MAX_BYTES : readableMaximum,
  )
}

async function moveEntry(io: MemoryRepositoryIO, entry: Entry): Promise<boolean> {
  const maximum = entry.record ? MEMORY_RECORD_MAX_BYTES : readableMaximum
  const source = await io.read(entry.source, maximum)
  const target = await io.read(entry.target, maximum)
  if (!sameBytes(source, entry.bytes) || !sameBytes(target, entry.current))
    throw new Error("Memory files changed during migration; retry the export")
  const replace = !sameBytes(entry.current, entry.winner)
  if (replace) {
    // Move the actual old inode before an exclusive create; an unexpected writer loses no bytes.
    if (entry.current !== null) await preserveOriginal(io, entry, entry.target, entry.current)
    await io.write(entry.target, entry.winner, false)
  }
  // Preserve the source inode, including a late write, rather than unlinking a read snapshot.
  await preserveOriginal(io, entry, entry.source, entry.bytes)
  return replace && entry.current !== null
}

// Until version 17: lessons in `.qualitylayer/memories`, which 15.x moved at an export.
/** The caller holds the repository lock. Import and ordinary reads never invoke this move. */
export async function migrateLegacyMemories(
  io: MemoryRepositoryIO,
  now: number,
): Promise<string | null> {
  // Validate the complete old tree first; unfamiliar content stays in its original location.
  const entries = await inventory(io, now)
  if (entries === null) return null
  let replaced = 0
  for (const entry of entries) if (await moveEntry(io, entry)) replaced++
  for (const origin of (await io.entries(LEGACY_MEMORY_DIRECTORY, MEMORY_EXCHANGE_FILES_MAX)) ?? [])
    await io.removeEmptyDirectory(`${LEGACY_MEMORY_DIRECTORY}/${origin.name}`)
  await io.removeEmptyDirectory(LEGACY_MEMORY_DIRECTORY)
  return `Lessons now live in ${MEMORY_DIRECTORY}/ (merged by lesson id, newest revision wins; ${entries.length} original files preserved, ${replaced} canonical files replaced). The move is unstaged.`
}
