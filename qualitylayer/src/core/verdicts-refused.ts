// A reviewer's fail or missing line that `qualitylayer verdict` refused (a wrong item name, no proof,
// no words). It stands beside the assignment's verdicts until it is recorded again or withdrawn, so
// `verdict finish` never writes a pass over something a reviewer found.

import { type Ctx, err, type Result } from "../ctx.ts"
import { quotedBlock } from "./quoted.ts"
import type { Task } from "./task/store.ts"
import type { VerdictEntry } from "./verdicts.ts"
import { parseVerdictLines, verdictsDir, verdictsPath } from "./verdicts-read.ts"

/** The text is what the reviewer said, or the line itself when it came without words. */
type RefusedLine = VerdictEntry & { reason: string; wordless?: boolean }

/** `fail`, and what reviewers write for it: `failed`, `[FAIL] the export …`. */
export const NEGATIVE = /^\W*(?:fail|missing)\w*\W*/i

const refusedPath = (task: Pick<Task, "runtimeDir">, assignment: string) =>
  verdictsPath(task, assignment).replace(/\.jsonl$/, ".refused")

const sameWords = (text: string) => text.replace(NEGATIVE, "").replace(/\s+/g, " ").trim()

/** The refusal of a line; one that says something fails is kept, and the reply says so. */
export async function refuseLine(
  ctx: Ctx,
  task: Task,
  line: { assignment: string; item: string; verdict: string; text: string; share?: number },
  reason: string,
): Promise<Result<never>> {
  const refused = (message: string) => err({ code: "bad_args", message })
  if (!NEGATIVE.test(line.verdict)) return refused(reason)
  const words = sameWords(`${line.verdict.replace(NEGATIVE, "")} ${line.text}`)
  const kept: RefusedLine = {
    at: ctx.clock.now(),
    item: line.item,
    verdict: /^\W*missing/i.test(line.verdict) ? "missing" : "fail",
    text: words || `${line.item} ${line.verdict}`.trim(),
    ...(words ? {} : { wordless: true }),
    reason,
    ...(line.share !== undefined ? { share: line.share } : {}),
  }
  await ctx.fs.mkdir(verdictsDir(task))
  await ctx.fs.append(refusedPath(task, line.assignment), `${JSON.stringify(kept)}\n`)
  return refused(
    `${reason}\nNothing is recorded yet. Record this finding again in the same words; \`verdict finish\` waits for it.`,
  )
}

const negative = ({ verdict }: VerdictEntry) => verdict === "fail" || verdict === "missing"

/** Whether a later line says it: in the same words, or as the verdict of the same single item. */
function answers(line: RefusedLine | VerdictEntry, later: VerdictEntry): boolean {
  if (later.at < line.at || later === line) return false
  if (line.share !== undefined && later.share !== line.share) return false
  if (sameWords(later.text) === sameWords(line.text)) return true
  if (line.item.includes(":") && later.item === line.item) return true
  return "wordless" in line && negative(later)
}

/**
 * The lines one share's block is written from. A fail recorded without `--share` belongs to nobody's
 * block, so every share carries it until a later line answers it.
 */
export function shareLines(entries: readonly VerdictEntry[], share: number): VerdictEntry[] {
  const nobodys = (entry: VerdictEntry) =>
    entry.share === undefined && negative(entry) && !entries.some((later) => answers(entry, later))
  return entries.filter((entry) => entry.share === share || nobodys(entry))
}

/** Why a round cannot be finished: its refused findings nobody recorded again or withdrew; else null. */
export async function unansweredRefusals(
  ctx: Ctx,
  task: Task,
  assignment: string,
  entries: readonly VerdictEntry[],
  { items, share }: { items: string; share?: number },
): Promise<Result<never> | null> {
  const path = refusedPath(task, assignment)
  if (!(await ctx.fs.exists(path))) return null
  const open = (parseVerdictLines(await ctx.fs.readFile(path)) as RefusedLine[]).filter(
    (line) =>
      (share === undefined || line.share === undefined || line.share === share) &&
      !entries.some((later) => answers(line, later)),
  )
  if (open.length === 0) return null
  const flag = share === undefined ? "" : ` --share ${share}`
  const command = `qualitylayer verdict ${assignment}`
  const said = open.map(
    (line) => `- ${line.item} ${line.verdict}: ${line.text}\n  Refused: ${line.reason}`,
  )
  return err({
    code: "bad_args",
    message:
      `Nothing is written yet: a finding of this review was refused and not recorded since.\n\n${quotedBlock([...new Set(said)].join("\n"))}\n\n` +
      `Record each again in the same words under a valid item (${items}): \`${command} <item> fail "<the same text>"${flag}\`. ` +
      `If it no longer holds, withdraw it: \`${command} review note "<the same text>"${flag}\`. Then finish again.`,
  })
}
