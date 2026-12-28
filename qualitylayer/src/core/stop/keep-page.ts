// A stop's page saved to the Library: the page as it reads by itself, with its recorded pictures in it.
// What a build proved goes along.

import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import type { Ctx, Result } from "../../ctx.ts"
import type { KeepResult } from "../artifact/format.ts"
import type { KeepInput } from "../artifact/lasting-keep.ts"
import { keepArtifact } from "../artifact/lasting-write.ts"
import type { Task } from "../task/store.ts"
import { filledStopPage } from "./fill.ts"
import { stopOfFile } from "./stops.ts"

/** `keepArtifact` for a task's draft; `file` is its name from the task folder, `from` where it lies. */
export async function keepFromTask(
  ctx: Ctx,
  task: Task,
  root: string,
  { file, from }: { file: string; from: string },
  input: KeepInput,
): Promise<Result<KeepResult>> {
  const stop = await stopOfFile(ctx, task, file)
  const html = stop === null ? null : await filledStopPage(ctx, task, stop)
  if (html === null) return keepArtifact(ctx, root, from, input)
  const staging = await mkdtemp(join(tmpdir(), "ql-keep-page-"))
  try {
    const page = join(staging, basename(file))
    await writeFile(page, html)
    return await keepArtifact(ctx, root, page, input)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
