import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { documentsFs } from "../../publication-fs.ts"
import { numberedItems } from "../briefs.ts"
import { withoutAdded } from "../docs/added.ts"
import { sectionText } from "../docs/build-log.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { agentFileOf, RESEARCH_QUESTIONS } from "../docs/names.ts"
import { parsePrerequisites } from "../docs/outline.ts"
import type { Comment } from "../gate/comments.ts"
import type { GateFile } from "../gate/gate.ts"
import { type AnswerKind, type Item, KIND_LABEL, type StepChecks } from "../items.ts"
import {
  clipText,
  FINAL,
  makeItem,
  plainText,
  readOptionalText,
  withoutComments,
} from "./items-helpers.ts"
import { type Task, taskDocPath } from "./store.ts"

async function hasSavedProbeOutput(
  fs: Pick<Ctx["fs"], "readFile">,
  taskDir: string,
  row: { n: string; status: string; what: string; metBy: string },
): Promise<boolean> {
  const isAgentMet =
    /^P?\d+$/i.test(row.n) &&
    /^met\b/i.test(plainText(row.status)) &&
    /^(?:the\s+)?(?:agent|codex|claude(?:[- ]code)?)\b/i.test(plainText(row.metBy))
  if (!isAgentMet) return false
  const paths = [
    ...new Set(
      `${row.status} ${row.what} ${row.metBy}`.match(/\b(?:evidence|records)\/[A-Za-z0-9._/-]+/g) ??
        [],
    ),
  ]
  for (const path of paths) {
    if (path.split("/").includes("..")) continue
    try {
      if (withoutComments(await fs.readFile(join(taskDir, path))).trim() !== "") return true
    } catch {
      /* Missing files and files outside the task boundary are not saved output. */
    }
  }
  return false
}

/**
 * The facts the agents proved, for the Plan's violet line: what was read and tested, never more
 * than the files say.
 */
export async function checkFacts(ctx: Ctx, task: Task, review: string | null): Promise<StepChecks> {
  const agents = withoutComments(await readOptionalText(ctx, join(task.dir, agentFileOf("plan"))))
  const questions = numberedItems(sectionText(agents, RESEARCH_QUESTIONS)).length
  const researched = sectionText(agents, "Findings").trim() !== ""
  const planText = await readOptionalText(ctx, taskDocPath(task, "plan"))
  const plan: string[] = []
  if (task.type === "bugfix") {
    const body = withoutComments(withoutAdded(parseDoc(planText).body))
    if (sectionText(body, "What breaks") !== "") plan.push("reproduced the bug")
    if (sectionText(agents, "Investigation") !== "") plan.push("traced it to its cause")
  } else if (questions > 0) {
    plan.push(
      researched
        ? "research findings recorded"
        : `${questions} research ${questions === 1 ? "question" : "questions"} awaiting records`,
    )
  }
  const fs = documentsFs(ctx, task)
  const probes = (
    await Promise.all(
      parsePrerequisites(planText).rows.map((row) => hasSavedProbeOutput(fs, task.dir, row)),
    )
  ).filter(Boolean).length
  if (probes > 0)
    plan.push(`${probes} recorded agent ${probes === 1 ? "check" : "checks"} with saved output`)
  if (review !== null) plan.push(review)
  return { plan }
}

function isPlanNoteComment(c: Comment, decided: number | undefined): boolean {
  if (c.delivered !== true || c.answer === undefined) return false
  if (c.item !== undefined || c.build !== undefined || c.source !== undefined) return false
  if (decided !== undefined && c.created > decided) return false
  return c.doc !== FINAL && c.doc !== "build"
}

/**
 * Answers to feedback stay in the document thread. They are information, never another
 * mandatory planning choice; a new unresolved choice uses the question transport.
 */
export function noteItems(comments: Comment[], gate: GateFile | null | true): Item[] {
  if (gate === null) return []
  const decided = gate !== true && gate.decision === "approved" ? gate.decided : undefined
  return comments
    .filter((c) => isPlanNoteComment(c, decided))
    .map((c) => {
      const passage = c.quote.trim() !== ""
      return makeItem({
        id: `plan:note:${c.id}`,
        step: "plan",
        kind: "note",
        uncounted: true,
        blocking: false,
        kindLabel: `${passage ? "Your comment" : KIND_LABEL.note} · answered`,
        what: clipText(plainText(c.answer ?? ""), 220),
        why: passage
          ? `On “${clipText(plainText(c.quote), 90)}” you wrote: ${clipText(plainText(c.remark), 160)}`
          : `You asked: “${clipText(plainText(c.remark), 160)}”`,
        answers: { options: passage ? (["resolve", "reply"] as AnswerKind[]) : [] },
      })
    })
}
