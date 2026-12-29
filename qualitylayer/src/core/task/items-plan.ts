// The Plan's items: the agent's question while it waits, the points of its Done means, and the
// comments of teammates.

import type { Ctx } from "../../ctx.ts"
import { recommendedIndices } from "../../interaction/question-recommendations.ts"
import { withoutAdded } from "../docs/added.ts"
import { sectionText } from "../docs/build-log.ts"
import { donePoints } from "../docs/done-means.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { folderDoc, isAgentFile } from "../docs/names.ts"
import { type Item, KIND_LABEL, type StepParts } from "../items.ts"
import { isStructured, readTeamComments } from "../team/comments.ts"
import { commentAuthor } from "../team/people.ts"
import {
  clipText,
  makeItem,
  plainText,
  readOptionalText,
  tableCells,
  withoutComments,
} from "./items-helpers.ts"
import { answeredQuestions, openQuestion, type Question, questionsAhead } from "./question.ts"
import { readSession, type Task, taskDocPath } from "./store.ts"

function questionLabel(question: Question): string {
  const ahead = questionsAhead(question)
  return `Question ${question.number}${ahead === undefined ? "" : ahead === 0 ? " · last questions" : ` · about ${ahead} to come`}`
}

/** The agent's question while it waits for the person. */
export async function askedItems(ctx: Ctx, task: Task): Promise<Item[]> {
  const question = await openQuestion(ctx, task)
  if (question === null) return []
  const history = await answeredQuestions(ctx, task)
  const session = await readSession(ctx, task)
  return [
    makeItem({
      id: `plan:question:${question.number}`,
      step: "plan",
      kind: "question",
      kindLabel: questionLabel(question),
      what: question.question,
      ...(question.why !== undefined ? { why: question.why } : {}),
      blocking: true,
      media: {
        kind: "choices",
        choices: question.choices.map((c, index) => ({
          label: c.label,
          ...(c.detail !== undefined ? { detail: c.detail } : {}),
          ...(recommendedIndices(question).includes(index) ? { recommended: true } : {}),
        })),
        answered: history.length,
        agent: session?.agent ?? "claude-code",
      },
    }),
  ]
}

/** A teammate's or a guest's comment on the documents of the Plan gate, as an item to reply to or resolve. */
export async function teammateItems(ctx: Ctx, task: Task): Promise<Item[]> {
  const first = (name: string) => name.trim().split(/[\s@]/)[0] ?? name
  return (await readTeamComments(ctx, task))
    .filter(
      (c) =>
        !isStructured(c) &&
        c.resolved === undefined &&
        c.remark.trim() !== "" &&
        c.doc === folderDoc("plan"),
    )
    .map((c) =>
      makeItem({
        id: `plan:teammate:${c.id}`,
        step: "plan",
        kind: "teammate",
        kindLabel: `Comment from ${first(commentAuthor(c))}${isAgentFile(c.doc) ? " · on the agent's version" : ""}`,
        what: clipText(
          c.quote.trim() !== ""
            ? `On “${clipText(plainText(c.quote), 90)}”: ${plainText(c.remark)}`
            : plainText(c.remark),
          300,
        ),
      }),
    )
}

const planBody = async (ctx: Ctx, task: Task) =>
  withoutComments(
    withoutAdded(parseDoc(await readOptionalText(ctx, taskDocPath(task, "plan"))).body),
  )

/** The points of the Plan's Done means, as one item with a child for each. */
export async function planItems(ctx: Ctx, task: Task): Promise<Item[]> {
  const done = donePoints(sectionText(await planBody(ctx, task), "Done means"))
  if (done.length === 0) return []
  return [
    makeItem({
      id: "plan:done:1",
      step: "plan",
      kind: "done",
      uncounted: true,
      blocking: false,
      kindLabel: `${KIND_LABEL.done} · ${done.length}`,
      what:
        task.type === "bugfix"
          ? "The checks the fix must pass"
          : "The checks the finished change must pass",
      count: done.length,
      answers: { options: [], link: "change" },
      children: done.map((point, index) =>
        makeItem({
          id: `plan:done:1:${index + 1}`,
          step: "plan",
          kind: "done",
          uncounted: true,
          blocking: false,
          what: point.outcome,
          ...(point.how !== "" ? { why: point.how } : {}),
          answers: { options: [] },
        }),
      ),
    }),
  ]
}

/**
 * Until version 17: the Decided with you rows of a Plan whose questions were answered before their
 * answers were kept.
 */
export async function planParts(ctx: Ctx, task: Task): Promise<NonNullable<StepParts["plan"]>> {
  return {
    decided: tableCells(sectionText(await planBody(ctx, task), "Decided with you"))
      .slice(1)
      .filter((cells) => (cells[1] ?? "") !== "" && (cells[2] ?? "") !== "")
      .map((cells) => ({ what: cells[1] ?? "", answer: cells[2] ?? "" })),
  }
}
