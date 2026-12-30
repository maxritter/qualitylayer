import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { QuestionBatch } from "../../interaction/contracts.ts"
import { readGate } from "../gate/gate.ts"
import { listRuns } from "../run/registry.ts"
import { type AnsweredQuestion, parseQuestion, type Question } from "./question.ts"
import { type BatchHost, badBatch, holdingBatch, type StoredBatch } from "./question-batch-store.ts"
import { validMember } from "./question-batch-validate.ts"

export async function parseBatchMembers(
  ctx: Ctx,
  task: BatchHost,
  params: {
    rawQuestions: Record<string, unknown>[]
    history: AnsweredQuestion[]
    singleton: Question | null
    batches: StoredBatch[]
    agent?: string
  },
): Promise<Result<{ questions: Question[]; links: QuestionBatch["links"] }>> {
  const { rawQuestions, history, singleton, batches, agent } = params
  const questions: Question[] = []
  const links: QuestionBatch["links"] = []
  if (singleton && holdingBatch(batches, singleton.id) === undefined) {
    questions.push(singleton)
    links.push({ questionId: singleton.id, points: [] })
  }
  // Earlier questions have numbers even while their answers are outstanding.
  let number = Math.max(
    0,
    ...history.map((a) => a.number),
    ...batches.flatMap((b) => b.questions.map((q) => q.number)),
    ...questions.map((q) => q.number),
  )
  for (const raw of rawQuestions) {
    if (!validMember(raw))
      return badBatch(
        "give each question 2 to 6 choices; `points`, if you name any, are numbers of Done means",
      )
    const parsed = parseQuestion(ctx, { number: number + 1, ...raw }, history)
    if (!parsed.ok) return parsed
    const gate = parsed.data.gate ? await readGate(ctx, task) : null
    if (
      parsed.data.gate &&
      (gate?.decision !== "pending" ||
        gate.target !== parsed.data.gate ||
        raw.gateId !== (gate.id ?? String(gate.opened)))
    )
      return badBatch("that review is no longer open; use its current gate id")
    const q: Question = {
      ...parsed.data,
      ...(gate ? { gateId: gate.id ?? String(gate.opened) } : {}),
      asked: ctx.clock.now(),
      ...(agent ? { agent } : {}),
    }
    number = Math.max(number, q.number)
    questions.push(q)
    links.push({ questionId: q.id, points: [...new Set<number>((raw.points ?? []) as number[])] })
  }
  return ok({ questions, links })
}

export function attachBatchPlanner(ctx: Ctx, task: BatchHost, batch: QuestionBatch): void {
  if (task.stage !== "plan" || !batch.session) return
  const planners = listRuns(ctx.home).filter(
    (run) =>
      run.status === "running" &&
      run.nativeSession === batch.session &&
      run.taskRuntimeDir === task.runtimeDir &&
      (run.purpose.kind === "new-task" ||
        (run.purpose.kind === "task" && run.purpose.phase === "planning")),
  )
  const planner = planners.length === 1 ? planners[0] : undefined
  if (planner?.nativeSession && planner.task)
    batch.planner = {
      run: planner.id,
      generation: planner.generation,
      nativeSession: planner.nativeSession,
      task: planner.task,
    }
}
