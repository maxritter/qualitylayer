// Bounded citation inventory and pruning for recorded evidence pictures and outputs.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { publicationContext } from "../../publication-fs.ts"
import { ARTIFACT_DIR, EVIDENCE_DIR, RECORDS_DIR } from "../docs/names.ts"
import {
  EVIDENCE_OUTPUT_MAX_BYTES,
  EVIDENCE_ROWS_KEPT,
  EVIDENCE_RUNS_KEPT,
  SCREEN_MAX_BYTES,
} from "../home-caps.ts"
import { evidenceNamed } from "../stop/evidence-pictures.ts"
import { stopPageOfFile } from "../stop/names.ts"
import type { Task } from "../task/store.ts"
import { readAllVerdictEntries, verdictsDir } from "../verdicts-read.ts"
import { readAssignment } from "../verification-receipt.ts"
import { type EvidenceRow, isOutputFile } from "./screen-evidence.ts"
import { type CitationInventory, safeEvidenceFile, scanTaskMarkdown } from "./screens-citations.ts"

export { safeEvidenceFile }

const VERDICT_CITATION =
  /(?<![\w./:-])(evidence\/screen-[a-f0-9]{24}\.png|records\/output-[a-f0-9]{24}\.txt)(?![\w/-]|\.\w)/g

async function scanVerdictEvidence(ctx: Ctx, task: Task, cited: Set<string>): Promise<void> {
  const dir = verdictsDir(task)
  const names = (await ctx.fs.readdir(dir).catch(() => [] as string[]))
    .filter((name) => name.endsWith(".jsonl"))
    .sort((a, b) => a.localeCompare(b))
  for (const name of names) {
    const assignment = name.slice(0, -".jsonl".length)
    for (const entry of await readAllVerdictEntries(ctx, task, assignment)) {
      if (safeEvidenceFile(entry.evidence)) cited.add(entry.evidence)
      for (const match of entry.text.matchAll(VERDICT_CITATION)) {
        const file = match[1]
        if (safeEvidenceFile(file)) cited.add(file)
      }
    }
  }
}

async function citedInventory(ctx: Ctx, task: Task, rows: EvidenceRow[]): Promise<Set<string>> {
  const fs = publicationContext(ctx, task).fs
  const { lstat, stat } = fs
  if (!lstat || !stat) throw new Error("Screen evidence references cannot be checked safely")
  const inventory: CitationInventory = {
    fs,
    task,
    documents: 0,
    bytes: 0,
    entries: 0,
    cited: new Set(),
  }
  await scanTaskMarkdown(inventory)
  await scanVerdictEvidence(ctx, task, inventory.cited)
  const keep = new Set(rows.flatMap((row) => (safeEvidenceFile(row.file) ? [row.file] : [])))
  for (const file of inventory.cited) {
    const path = join(task.dir, file)
    if (!(await fs.exists(path))) continue
    const info = await stat(path)
    const limit = isOutputFile(file) ? EVIDENCE_OUTPUT_MAX_BYTES : SCREEN_MAX_BYTES
    if ((await lstat(path))?.kind !== "file" || !info || info.size > limit)
      throw new Error("Referenced screen evidence exceeds its file limit")
    keep.add(file)
  }
  if (keep.size > EVIDENCE_ROWS_KEPT)
    throw new Error("Screen evidence retention is full; cited historical pictures cannot be pruned")
  return keep
}

/** The files to keep: a bounded citation inventory. Null means prune nothing. */
export async function retainedPictures(
  ctx: Ctx,
  task: Task,
  rows: EvidenceRow[],
): Promise<Set<string> | null> {
  try {
    return await citedInventory(ctx, task, rows)
  } catch {
    return null
  }
}

/** The pictures the task's drawn pages show by name, which a page keeps however many runs came after. */
async function picturesOnPages(ctx: Ctx, task: Task): Promise<Set<string>> {
  const folder = join(task.dir, ARTIFACT_DIR)
  const entries = await ctx.fs.entries(folder).catch(() => [])
  const pages = entries.filter((entry) => stopPageOfFile(entry.name) !== null)
  const texts = await Promise.all(
    pages.map(({ name, kind }) =>
      ctx.fs
        .readFile(kind === "directory" ? join(folder, name, "index.html") : join(folder, name))
        .catch(() => ""),
    ),
  )
  return new Set(texts.flatMap(evidenceNamed))
}

/**
 * Keep the latest runs, the passed run, any run of an open judge assignment, and every picture a drawn
 * page shows.
 */
export async function retainEvidenceRows(
  ctx: Ctx,
  task: Task,
  rows: EvidenceRow[],
  passed: string | null,
): Promise<EvidenceRow[]> {
  const runs = [...new Set(rows.map((row) => row.run))]
  const keep = new Set(runs.slice(-EVIDENCE_RUNS_KEPT))
  if (passed !== null) keep.add(passed)
  const drawn = await picturesOnPages(ctx, task)
  const current = await readAssignment(ctx, task)
  const activeRevision = current !== null && current.result === undefined ? current.revision : null
  return rows.filter(
    (row) =>
      keep.has(row.run) ||
      (row.file !== null && drawn.has(row.file)) ||
      (activeRevision !== null && row.buildRevision === activeRevision),
  )
}

export async function prunePictures(ctx: Ctx, task: Task, keep: Set<string>): Promise<void> {
  for (const folder of [EVIDENCE_DIR, RECORDS_DIR]) {
    for (const name of await ctx.fs.readdir(join(task.dir, folder)).catch(() => [])) {
      const rel = `${folder}/${name}`
      if (safeEvidenceFile(rel) && !keep.has(rel)) await ctx.fs.remove(join(task.dir, rel))
    }
  }
}
