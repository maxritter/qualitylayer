// helper result <helper-id> [--file <path>]: the report a helper returned is kept under the task
// at once (records/research-<id>.md), so a compaction of the agent's context cannot lose it.

import { resolve } from "node:path"
import { reportProgress, saveHelperResult } from "../../core/helpers.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { parseArgs, requireTask } from "./shared.ts"

const USAGE =
  "usage: qualitylayer helper result <helper-id> [--file <path>]   (without --file the report is read from standard input)"

async function readReport(
  ctx: Ctx,
  fileFlag: string | true | undefined,
  stdin: () => Promise<string>,
): Promise<Result<string>> {
  try {
    const report =
      typeof fileFlag === "string"
        ? await ctx.fs.readFile(resolve(ctx.env.cwd(), fileFlag))
        : await stdin()
    return ok(report)
  } catch {
    return err({ code: "bad_args", message: "the report could not be read" })
  }
}

export async function helperCmd(
  ctx: Ctx,
  args: string[],
  stdin: () => Promise<string> = readStdin,
): Promise<Result<unknown>> {
  const [sub, ...rest] = args
  const { positional, flags } = parseArgs(rest, ["file"])
  const id = positional[0]
  if (sub !== "result" || id === undefined || positional.length !== 1 || flags.file === true)
    return err({ code: "bad_args", message: USAGE })
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const report = await readReport(ctx, flags.file, stdin)
  if (!report.ok) return report
  const saved = await saveHelperResult(ctx, task.data, id, report.data)
  if (!saved.ok) return saved
  // A helper whose final report was saved has finished: mark its progress done so Verify never stalls waiting on it.
  await reportProgress(ctx, id, "done").catch(() => {})
  return ok({
    ...saved.data,
    then_do: `Read ${saved.data.file} when you fold this helper's answers into the research document; it stays on disk if your context is compacted.`,
  })
}

async function readStdin(): Promise<string> {
  return process.stdin.isTTY ? "" : await Bun.stdin.text()
}
