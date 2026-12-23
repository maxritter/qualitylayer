import { renameSync, rmSync } from "node:fs"
import { join } from "node:path"
import {
  checksum,
  cleanup,
  type FileEntry,
  files,
  JOURNAL,
  MAX_ENTRIES,
  managedPath,
  readFile,
  type Transaction,
} from "./import-files.ts"

const HASH = /^[a-f0-9]{64}$/

const optionalHash = (value: string | null) => value === null || HASH.test(value)

function validEntry(entry: FileEntry) {
  if (!entry || typeof entry.path !== "string" || !managedPath(entry.path)) return false
  return optionalHash(entry.before) && optionalHash(entry.checksum)
}

function validTransaction(transaction: Transaction) {
  if (transaction?.v !== 1 || !/^[0-9a-f-]{36}$/.test(transaction.token)) return false
  return (
    Array.isArray(transaction.entries) &&
    transaction.entries.length <= MAX_ENTRIES &&
    transaction.entries.every(validEntry)
  )
}

type StagedFile = { path: string; next: string | null }

async function recoverRemoval(
  root: string,
  entry: FileEntry,
  file: ReturnType<typeof files>,
  next: string | null,
  liveHash: string | null,
): Promise<StagedFile | undefined> {
  if (next !== null || (liveHash !== null && liveHash !== entry.before))
    throw new Error(`Cannot recover Product because ${entry.path} changed after the interruption.`)
  // Unlike replacement, removal has no staged next file. Require its original
  // rollback copy before a read can finish an interrupted deletion.
  if (liveHash === null) return undefined
  const original = await readFile(root, file.backup)
  if (original === null || checksum(original) !== liveHash)
    throw new Error(
      "Cannot finish removing Product because its rollback copy is missing or changed.",
    )
  return { ...file, next: null }
}

function replacementChanged(entry: FileEntry, next: string | null, liveHash: string | null) {
  if (next === null) return liveHash !== entry.checksum
  return checksum(next) !== entry.checksum || liveHash !== entry.before
}

async function recoverEntry(
  root: string,
  token: string,
  entry: FileEntry,
): Promise<StagedFile | undefined> {
  const file = files(root, token, entry.path)
  const [next, current] = await Promise.all([readFile(root, file.next), readFile(root, file.path)])
  const liveHash = current === null ? null : checksum(current)
  if (entry.checksum === null) return recoverRemoval(root, entry, file, next, liveHash)
  if (replacementChanged(entry, next, liveHash))
    throw new Error(
      `Cannot recover MakeKit import because ${entry.path} changed after the interruption.`,
    )
  return next === null ? undefined : file
}

/** Finish a person's already-selected import after a process exited between file renames. */
export async function recoverImportWithinLock(root: string) {
  const raw = await readFile(root, join(root, JOURNAL))
  if (raw === null) return
  const transaction = JSON.parse(raw) as Transaction
  if (!validTransaction(transaction))
    throw new Error("Cannot recover the MakeKit import because its saved transaction is invalid.")
  if (new Set(transaction.entries.map(({ path }) => path)).size !== transaction.entries.length)
    throw new Error("Cannot recover Product because its saved transaction has duplicate paths.")
  const staged: StagedFile[] = []
  for (const entry of transaction.entries) {
    const file = await recoverEntry(root, transaction.token, entry)
    if (file) staged.push(file)
  }
  for (const { next, path } of staged) {
    if (next === null) rmSync(path)
    else renameSync(next, path)
  }
  rmSync(join(root, JOURNAL))
  await cleanup(root, transaction)
}
