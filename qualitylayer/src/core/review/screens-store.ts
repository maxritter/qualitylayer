// Reading, validating, and atomically committing records in records/screens.json.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { writePicture } from "../../server/render.ts"
import {
  EVIDENCE_OUTPUT_MAX_BYTES,
  EVIDENCE_ROWS_KEPT,
  EVIDENCE_RUNS_KEPT,
  SCREEN_MAX_BYTES,
} from "../home-caps.ts"
import type { Task } from "../task/store.ts"
import { passedRun } from "../verdicts.ts"
import { type EvidenceRow, isEvidenceRow, isScreenRow } from "./screen-evidence.ts"
import { checkedOutput, checkedScreenPng, digestBytes } from "./screens-png.ts"
import { evidenceByRun, recordEvidence, recordScreen } from "./screens-record.ts"
import {
  prunePictures,
  retainEvidenceRows,
  retainedPictures,
  safeEvidenceFile,
} from "./screens-retention.ts"

export { evidenceByRun, recordEvidence, recordScreen }

const pathOf = (task: Task) => join(task.dir, "records", "screens.json")

const REFUSED =
  "records/screens.json holds records without a run, kind and mode; they are refused, not migrated. Remove that file and record the evidence again"

async function rawRows(ctx: Ctx, task: Task): Promise<{ rows: EvidenceRow[]; refused: number }> {
  if (!(await ctx.fs.exists(pathOf(task)))) return { rows: [], refused: 0 }
  const value: unknown = JSON.parse(await ctx.fs.readFile(pathOf(task)))
  if (!Array.isArray(value) || value.length > EVIDENCE_ROWS_KEPT)
    throw new Error("Invalid screen manifest")
  const rows = value.filter(isEvidenceRow)
  return { rows, refused: value.length - rows.length }
}

const checkedFiles = new WeakMap<Ctx["fs"], Map<string, { stamp: string; digest: string }>>()

function trimCache(cache: Map<string, { stamp: string; digest: string }>): void {
  while (cache.size > EVIDENCE_ROWS_KEPT * 4) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

async function intact(ctx: Ctx, task: Task, row: EvidenceRow): Promise<boolean> {
  if (!row.file || !safeEvidenceFile(row.file) || !ctx.fs.readBytes) return false
  const limit = row.kind === "output" ? EVIDENCE_OUTPUT_MAX_BYTES : SCREEN_MAX_BYTES
  try {
    const path = join(task.dir, row.file)
    const stat = await ctx.fs.stat?.(path)
    if (stat === null || (stat !== undefined && stat.size > limit)) return false
    const stamp = stat ? `${stat.mtimeMs}:${stat.size}` : null
    const cache = checkedFiles.get(ctx.fs) ?? new Map<string, { stamp: string; digest: string }>()
    checkedFiles.set(ctx.fs, cache)
    const known = cache.get(path)
    if (stamp !== null && known?.stamp === stamp && known.digest === row.shotDigest) return true
    const bytes = await ctx.fs.readBytes(path)
    if (row.kind === "output") checkedOutput(bytes)
    else checkedScreenPng(bytes)
    const fileDigest = digestBytes(bytes)
    const matches = fileDigest === row.shotDigest
    if (matches && stamp !== null) {
      cache.set(path, { stamp, digest: fileDigest })
      trimCache(cache)
    }
    return matches
  } catch {
    return false
  }
}

async function validRows(ctx: Ctx, task: Task, supplied?: EvidenceRow[]): Promise<EvidenceRow[]> {
  const rows = supplied ?? (await rawRows(ctx, task)).rows
  const valid: EvidenceRow[] = []
  for (const row of rows) {
    if ((isScreenRow(row) && row.outcome !== "captured") || (await intact(ctx, task, row)))
      valid.push(row)
  }
  return valid
}

/** Reads repair dangling rows and orphan capture files under the same lock as writes. */
export async function screenRows(ctx: Ctx, task: Task): Promise<EvidenceRow[]> {
  if (!(await ctx.fs.exists(pathOf(task)))) return []
  const raw = await rawRows(ctx, task)
  const valid = await validRows(ctx, task, raw.rows)
  if (valid.length === raw.rows.length || raw.refused > 0) return valid
  return ctx.fs.withLock(join(task.runtimeDir, "screens.lock"), async () => {
    const again = await rawRows(ctx, task)
    const rows = await validRows(ctx, task, again.rows)
    if (again.refused === 0) {
      const keep = await retainedPictures(ctx, task, rows)
      if (rows.length !== again.rows.length)
        await ctx.fs.atomicWrite(pathOf(task), `${JSON.stringify(rows)}\n`)
      if (keep !== null) await prunePictures(ctx, task, keep)
    }
    return rows
  })
}

export async function commitEvidence(
  ctx: Ctx,
  task: Task,
  row: EvidenceRow,
  bytes: Uint8Array | undefined,
  replaces: (old: EvidenceRow) => boolean,
): Promise<EvidenceRow> {
  await ctx.fs.mkdir(join(task.dir, "records"))
  return ctx.fs.withLock(join(task.runtimeDir, "screens.lock"), async () => {
    const found = await rawRows(ctx, task)
    if (found.refused > 0) throw new Error(REFUSED)
    const old = await validRows(ctx, task, found.rows)
    const first = old.find((kept) => kept.run === row.run)
    if (first && first.mode !== row.mode)
      throw new Error(
        `Run ${row.run} is recorded as ${first.mode}, and a run has one mode. Name the ${row.mode} run its own: --run ${row.run}-${row.mode}`,
      )
    const at = old.findIndex(replaces)
    const others = old.filter((kept) => !replaces(kept))
    const rows = await retainEvidenceRows(
      ctx,
      task,
      at < 0 ? [...others, row] : [...others.slice(0, at), row, ...others.slice(at)],
      await passedRun(ctx, task),
    )
    if (!rows.includes(row))
      throw new Error(
        `Run ${row.run} is older than the ${EVIDENCE_RUNS_KEPT} latest runs kept; record under a current run`,
      )
    if (rows.length > EVIDENCE_ROWS_KEPT)
      throw new Error(
        `This task already holds ${EVIDENCE_ROWS_KEPT} evidence records; record fewer pictures per run`,
      )
    const keep = await retainedPictures(ctx, task, rows)
    await ctx.fs.mkdir(join(task.dir, "evidence"))
    if (row.file && bytes) await writePicture(join(task.dir, row.file), bytes)
    await ctx.fs.atomicWrite(pathOf(task), `${JSON.stringify(rows)}\n`)
    if (keep !== null) await prunePictures(ctx, task, keep)
    return row
  })
}
