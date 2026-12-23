// Whether a Plan can be proven at all: its template notes still open and its Done means steps. Never a
// refusal. The draft and `next` tell the agent, the Plan and the final page tell the person, and no
// reply says "passed" for a Plan without a step.

import type { Ctx, ValidationError } from "../ctx.ts"
import { proofOf } from "./acceptance.ts"
import { DONE_MEANS, proofList } from "./docs/acceptance.ts"
import { parseDoc } from "./docs/frontmatter.ts"
import { GUIDANCE_PREFIX } from "./docs/schema-template.ts"
import { planIsUnwritten } from "./plan-written.ts"
import { readStopPage } from "./stop/page.ts"
import { planStop } from "./stop/stops.ts"
import { type Task, taskDocPath } from "./task/store.ts"

/** How a step is written, for whoever adds the first one. */
export const STEP_SHAPE =
  'under "## Done means" as a point ("### 1. <the outcome>") with a "| Step | Action | Expected |" table, its steps A1, A2 …'

/** Whether no step of the task's Plan can prove its outcome. */
export async function planHasNoStep(ctx: Ctx, task: Pick<Task, "dir">): Promise<boolean> {
  return (await proofOf(ctx, task)).steps.length === 0
}

/** Whether nothing of the Plan is there yet: the file holds only its template and no page is drawn. */
export async function planUnwritten(ctx: Ctx, task: Task): Promise<boolean> {
  const markdown = await ctx.fs.readFile(taskDocPath(task, "plan")).catch(() => null)
  if (markdown === null || !planIsUnwritten(markdown)) return false
  const stop = await planStop(ctx, task)
  return stop === null || (await readStopPage(ctx, task, stop.id)) === null
}

/** For `gate open plan`: the approval is open and nothing of the Plan is there yet; else null. */
export async function unwrittenNote(ctx: Ctx, task: Task): Promise<string | null> {
  if (!(await planUnwritten(ctx, task))) return null
  return "The Plan is not written yet, and the App says so: write it, then run `qualitylayer plan draft` and this command again."
}

const warning = (
  line: number,
  rule: string,
  message: string,
  fix_hint: string,
): ValidationError => ({ line, rule, message, fix_hint, severity: "warning" })

/** The lines of `markdown` that still hold a template note. */
function openNotes(markdown: string): number[] {
  return markdown
    .split(/\r?\n/)
    .flatMap((line, index) => (line.includes(GUIDANCE_PREFIX) ? [index + 1] : []))
}

/** What the draft says of a Plan that is not written, or that nothing will prove. */
export function planProofWarnings(plan: string): ValidationError[] {
  const notes = openNotes(plan)
  const steps = proofList(parseDoc(plan).body).steps.length
  return [
    ...(notes.length > 0
      ? [
          warning(
            notes[0] ?? 1,
            "plan-unwritten",
            `${notes.length} of the template's notes still stand where the Plan's text belongs`,
            "write each section in place of its note; leave out an optional one",
          ),
        ]
      : []),
    ...(steps === 0
      ? [
          warning(
            1,
            "done-means-step",
            "the Plan has no Done means step, so Verify has nothing that proves the outcome",
            `write it ${STEP_SHAPE}; criteria under another heading than "${DONE_MEANS}" are not read`,
          ),
        ]
      : []),
  ]
}
