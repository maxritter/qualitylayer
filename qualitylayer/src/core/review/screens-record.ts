// Recording new screen captures and terminal outputs, and grouping evidence by run.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { passedRun } from "../verdicts.ts"
import {
  type AddedRow,
  type EvidenceRow,
  type EvidenceRun,
  isBefore,
  isScreenRow,
  type ScreenRow,
  safeScreenKey,
} from "./screen-evidence.ts"
import type { EvidenceInput, ScreenInput } from "./screens.ts"
import { checkedOutput, checkedScreenPng, digestBytes, imageSize } from "./screens-png.ts"
import { commitEvidence, screenRows } from "./screens-store.ts"

/** One file can show several points, each by a row; one that named no point yet takes the first. */
const samePoint = (kept: EvidenceRow, row: EvidenceRow): boolean =>
  kept.point === undefined || kept.point === row.point

function sameScreenSlot(kept: ScreenRow, row: ScreenRow): boolean {
  const sameRun = kept.run === row.run && kept.step === row.step && kept.key === row.key
  const sameSize = kept.width === row.width && (kept.height ?? 900) === (row.height ?? 900)
  // The state before the change stays beside the one after it, whatever both are called.
  const sameShown = kept.theme === row.theme && samePoint(kept, row)
  return sameRun && sameSize && sameShown && isBefore(kept) === isBefore(row)
}

/** A capture of a planned screen, or why there is none; earlier runs' captures stay. */
export async function recordScreen(
  ctx: Ctx,
  task: Task,
  input: ScreenInput,
  png?: Uint8Array,
): Promise<ScreenRow> {
  if (!safeScreenKey(input.key)) throw new Error("Invalid surface key")
  if (input.outcome === "captured") {
    if (!png) throw new Error("Captured outcome needs a PNG")
    checkedScreenPng(png)
  } else if (png) throw new Error("An unavailable screen cannot have a picture")
  const shotDigest = png ? digestBytes(png) : null
  const file = shotDigest
    ? `evidence/screen-${digestBytes(`${input.run}:${input.step ?? ""}:${input.key}:${input.width}:${input.height ?? 900}:${input.theme}:${shotDigest}`).slice(0, 24)}.png`
    : null
  const row: ScreenRow = {
    ...input,
    kind: "picture",
    file,
    shotDigest,
    at: ctx.clock.now(),
    ...(png ? imageSize(png) : {}),
  }
  await commitEvidence(
    ctx,
    task,
    row,
    png,
    (kept) => isScreenRow(kept) && sameScreenSlot(kept, row),
  )
  return row
}

/** A picture or a terminal output of one run, kept beside the other runs' evidence. */
export async function recordEvidence(
  ctx: Ctx,
  task: Task,
  input: EvidenceInput,
  bytes: Uint8Array,
): Promise<AddedRow> {
  if (input.kind === "picture") checkedScreenPng(bytes)
  else checkedOutput(bytes)
  const shotDigest = digestBytes(bytes)
  const name = digestBytes(`${input.run}:${input.step ?? ""}:${shotDigest}`).slice(0, 24)
  const row: AddedRow = {
    ...input,
    file: input.kind === "picture" ? `evidence/screen-${name}.png` : `records/output-${name}.txt`,
    shotDigest,
    at: ctx.clock.now(),
    ...(input.kind === "picture" ? imageSize(bytes) : {}),
  }
  await commitEvidence(
    ctx,
    task,
    row,
    bytes,
    (kept) => kept.file === row.file && samePoint(kept, row),
  )
  return row
}

/** A task's evidence grouped by run, the latest run first; each run says how it happened. */
export async function evidenceByRun(ctx: Ctx, task: Task): Promise<EvidenceRun[]> {
  const rows = await screenRows(ctx, task)
  const passed = rows.length > 0 ? await passedRun(ctx, task) : null
  const runs = new Map<string, EvidenceRun>()
  for (const row of rows) {
    const run = runs.get(row.run) ?? {
      run: row.run,
      mode: row.mode,
      at: row.at,
      passed: row.run === passed,
      records: [],
    }
    run.records.push(row)
    runs.set(row.run, run)
  }
  return [...runs.values()].reverse()
}
