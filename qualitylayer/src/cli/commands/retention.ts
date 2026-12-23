// retention sweep [--now <ISO date>]: keep the QualityLayer home inside its limits once, now. The
// server does it by itself every few hours and the prompt hook once a day; this is the same sweep
// by hand, with `--now` so a test can fix the calendar. `retention status` only reads: the Disk use
// row of Settings › About.

import { homedir } from "node:os"
import { homeWords, measureFolder } from "../../core/disk-use.ts"
import { type SweepReport, sweepHome } from "../../core/retention.ts"
import { sizeWords } from "../../core/size-words.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"

const USAGE =
  "usage: qualitylayer retention status · qualitylayer retention sweep [--json] [--now <ISO date>]"

/** One plain line for what the sweep did, for text mode. */
function summaryOf(report: SweepReport): string[] {
  if (report.busy) return ["Another sweep is running; nothing was done."]
  const did = [
    report.offsets > 0 && `${report.offsets} offsets removed`,
    report.liveSessions > 0 && `${report.liveSessions} idle live sessions removed`,
    report.bindings > 0 && `${report.bindings} old bindings removed`,
    report.cut > 0 && `${report.cut} logs cut to their newest part`,
    report.archivedMonths.length > 0 && `cost months archived: ${report.archivedMonths.join(", ")}`,
    report.taskIndex > 0 && `${report.taskIndex} dead tasks forgotten`,
    report.skipped > 0 && `${report.skipped} files skipped, tried again next time`,
    report.overLimit && "the home is still over its size limit; crash.log has each folder's share",
  ].filter((line): line is string => line !== false)
  return did.length > 0 ? did : ["Nothing to sweep."]
}

export async function retentionCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, ...rest] = args
  if (sub === "status" && rest.length === 0) {
    const size = await measureFolder(ctx.home)
    const path = homeWords(ctx.home, ctx.env.get("HOME") ?? homedir())
    return {
      ok: true,
      data: { ...size, path },
      terminalText: `Disk use: ${sizeWords(size.bytes)} in ${path}`,
    }
  }
  if (sub !== "sweep") return err({ code: "bad_args", message: USAGE })
  const at = rest.indexOf("--now")
  const named = at === -1 ? undefined : rest[at + 1]
  const now = named === undefined ? ctx.clock.now() : Date.parse(named)
  if (at !== -1 && Number.isNaN(now)) {
    return err({ code: "bad_args", message: `--now needs a date such as 2026-10-15. ${USAGE}` })
  }
  try {
    const report = await sweepHome(ctx, now)
    return ok({ summary: summaryOf(report), ...report })
  } catch (cause) {
    return err({
      code: "bad_args",
      message: `the sweep stopped: ${cause instanceof Error ? cause.message : String(cause)}`,
    })
  }
}
