// `qualitylayer question answered` and typed-answer verification.

import { sessionIdentity } from "../../core/agents/detect.ts"
import { foreignBuildLead } from "../../core/handoff/outside.ts"
import { foreignLeadRefusal } from "../../core/handoff/outside-actions.ts"
import { aboutTask } from "../../core/run/asked-about.ts"
import { personAsked } from "../../core/run/person-asked.ts"
import { sessionCaller } from "../../core/run/session-caller.ts"
import { typedByApp } from "../../core/run/typed-by-app.ts"
import { PLACE_QUESTION, PLACE_QUESTION_ID } from "../../core/task/place-question.ts"
import { ASK_REFUSAL, heldIn, quoteAsked } from "../../core/task/prompts.ts"
import {
  agentSession,
  answerQuestion,
  openQuestion,
  type Question,
  takeMeanwhile,
} from "../../core/task/question.ts"
import { answerFromApp } from "../../core/task/question-app.ts"
import {
  answerBatch,
  answerBatchInChat,
  pickedBatchAnswer,
  readBatch,
} from "../../core/task/question-batch.ts"
import { userMessages } from "../../core/task/session-proof.ts"
import { askedInAgent } from "../../core/task/sides.ts"
import { requiresChoice, typedAnswer, typedChoiceRefusal } from "../../core/task/typed-choice.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { pickedAnswer } from "./question-picked.ts"
import { closedQuestionMessage, type Host } from "./question-shared.ts"

type LoadedBatch = Awaited<ReturnType<typeof readBatch>>

/**
 * Which condition kept words from counting as the person's typed answer, or null when none did.
 * The words are in a message of the person's since the question was asked, any of them, so answers
 * typed back to back, or several in one message, each count. A gate's question takes them only as
 * a clause the person typed themselves (see heldIn): "do not approve" never approves.
 */
export function typedAnswerProblem(input: {
  session: { agent: string; id: string } | null
  messages: ({ recordedAt: number; prompt: string } | null)[]
  open: { asked: number; found?: { at: number }; session?: string | null; gate?: string }
  batch: { session?: string | null } | null
  raw: string
}): string | null {
  const { session, messages, open, batch, raw } = input
  if (!session) return "this command cannot tell which chat it runs in"
  const since = Math.max(open.asked, open.found?.at ?? 0)
  const said = messages.flatMap((m) => (m !== null && m.recordedAt > since ? [m.prompt] : []))
  if (said.length === 0)
    return `the ${session.agent} record of chat ${session.id} has no message from the person since the question was asked at ${since}`
  if (!said.some((prompt) => heldIn(prompt, raw, open.gate !== undefined)))
    return `no message since the question holds "${raw.trim().slice(0, 80)}"; the latest is "${(said.at(-1) ?? "").trim().slice(0, 80)}"`
  return sessionMismatch(open, batch, session.id)
}

function sessionMismatch(
  open: { session?: string | null },
  batch: { session?: string | null } | null,
  sessionId: string,
): string | null {
  if (open.session && open.session !== sessionId)
    return `the question is bound to chat ${open.session}, this is chat ${sessionId}`
  if (batch && batch.session !== sessionId)
    return `the batch is bound to chat ${batch.session ?? "none"}, this is chat ${sessionId}`
  return null
}

/** QualityLayer's own question about the place, as it asks it: no gate hangs on it. */
const asksPlace = ({ id, question, gate }: Question): boolean =>
  id === PLACE_QUESTION_ID && question === PLACE_QUESTION && gate === undefined

async function resolvePendingAnswerTarget(
  ctx: Ctx,
  task: Host,
  id: string | undefined,
  batch: LoadedBatch,
): Promise<Result<Question>> {
  const findPending = async () =>
    id
      ? (batch?.questions.find((q) => q.id === id) ?? (await openQuestion(ctx, task)))
      : await openQuestion(ctx, task)
  // Once another session leads the build, a question of the build is its to answer: a planner whose
  // build was handed off keeps only the questions it asked itself.
  const foreign = await foreignBuildLead(ctx, task)
  if (foreign !== null) {
    const asked = await findPending()
    if (!asked?.session || !ownSessions(ctx).includes(asked.session))
      return foreignLeadRefusal(foreign.message, task.slug, "the person's answer in the App")
  }
  const pending = await findPending()
  if (pending && (!id || pending.id === id)) return ok(pending)
  return err({
    code: "bad_args",
    message: closedQuestionMessage(id),
  })
}

/** What the person typed in this chat, not what the App typed for them. */
async function typedHere(
  ctx: Ctx,
  session: ReturnType<typeof sessionIdentity>,
  since?: number,
): Promise<NonNullable<Awaited<ReturnType<typeof userMessages>>>> {
  if (!session) return []
  const appTyped = typedByApp(ctx.home, session.id)
  const all = await userMessages(ctx, { agent: session.agent, session: session.id }, since)
  return (all ?? []).filter((message) => message === null || !appTyped(message.prompt))
}

/**
 * Where the person answers and approves, from their own words, the request's included: naming the place
 * there answers the question before it is asked. It decides nothing about the change; every other question,
 * and above all an approval, counts only what was typed since it was asked. `choice` is the choice the agent
 * reads in the words, where they are none of the choices' own.
 */
async function recordPlace(
  ctx: Ctx,
  task: Host,
  open: Question,
  raw: string,
  choice: number | undefined,
): Promise<Result<unknown>> {
  const said = await typedHere(ctx, sessionIdentity(ctx.env))
  if (!said.some((message) => message !== null && heldIn(message.prompt, raw)))
    return err({
      code: "bad_args",
      message:
        "Quote the words the person named the place with, exactly as they typed them in this chat, or ask the question; nothing changed",
    })
  const typed = typedAnswer(raw, open.choices)
  const index = choice === undefined && typed.kind === "choice" ? typed.index : (choice ?? 0) - 1
  if (open.choices[index] === undefined)
    return err({
      code: "bad_args",
      message: `Add --choice <n> for the choice their words mean: ${open.choices.map(({ label }, at) => `${at + 1}. ${label}`).join(", ")}.`,
    })
  const answer = { id: open.id, choice: index }
  const saved = await answerFromApp(ctx, task, answer, { via: "chat", expected: open })
  return saved.ok ? ok({ recorded: true, place: open.choices[index].label }) : saved
}

async function recordAgentAskedAnswer(
  ctx: Ctx,
  task: Host,
  open: Question,
  batch: LoadedBatch,
  raw: string,
): Promise<Result<unknown>> {
  const session = sessionIdentity(ctx.env)
  const messages = await typedHere(ctx, session, open.asked)
  // An older batch another chat asked says nothing about a question that is not one of its own.
  const member = batch?.questions.some((q) => q.id === open.id) ? batch : null
  const unproven = typedAnswerProblem({ session, messages, open, batch: member, raw })
  if (unproven !== null)
    return err({
      code: "bad_args",
      message: `Quote the person's words exactly as they typed them in this chat since the question was asked (any of their messages since then counts), or ask them to answer in the App; nothing changed (${unproven})`,
    })
  const saved = await keepTyped(ctx, task, open, { batch, raw })
  return saved.ok ? ok({ ...(saved.data as object), ...(await takeMeanwhile(ctx, task)) }) : saved
}

/** The person's words as the answer: one of the choices where they name it, else their own text. */
async function keepTyped(
  ctx: Ctx,
  task: Host,
  open: Question,
  { batch, raw }: { batch: LoadedBatch; raw: string },
): Promise<Result<unknown>> {
  const member = batch?.questions.some((q) => q.id === open.id) ? batch : null
  // A review, hold or prerequisite question settles something only through one of its choices.
  const typed = typedAnswer(raw, open.choices)
  if (
    typed.kind !== "choice" &&
    requiresChoice(open) &&
    !/^(?:(?:tell me )?more|not sure|unsure)$/i.test(raw.trim())
  )
    return err({
      code: "bad_args",
      message: typedChoiceRefusal(raw, open.choices, typed, open.gate),
    })
  let answer = pickedBatchAnswer(
    open,
    batch?.id ?? "",
    { question: open.question, answer: raw },
    "typed",
  )
  // A number, "the first one" or "Confirmed" with words beside it is that choice; the words are its note.
  const own = typedAnswer(raw, open.choices, {
    recommended: open.recommended,
    own: !requiresChoice(open),
  })
  const note = "text" in answer && own.kind === "choice" ? own.note : undefined
  if (note !== undefined && own.kind === "choice")
    answer = { batch: batch?.id ?? "", id: open.id, choice: own.index }
  const { batch: _batch, ...singleAnswer } = answer
  const options = { via: "chat" as const, expected: open, ...(note !== undefined ? { note } : {}) }
  const saved = member
    ? await answerBatch(ctx, task, answer, options)
    : await answerFromApp(ctx, task, singleAnswer, options)
  return saved.ok ? ok({ ...saved.data, recorded: true }) : saved
}

async function recordAppAskedAnswer(
  ctx: Ctx,
  task: Host,
  current: Question,
  input: { id: string | undefined; batch: LoadedBatch; raw: string },
): Promise<Result<unknown>> {
  const { id, batch, raw } = input
  const session = agentSession(ctx.env)
  if (
    (current.session && current.session !== session) ||
    !(await quoteAsked(ctx, task, session, raw, { after: current.asked }))
  )
    return err({ code: "bad_args", message: ASK_REFUSAL })
  const inBatch = Boolean(id && batch?.questions.some((q) => q.id === id))
  if (id && !inBatch && (await openQuestion(ctx, task))?.id !== id)
    return err({ code: "bad_args", message: closedQuestionMessage(id) })
  const closed = inBatch
    ? await answerBatchInChat(ctx, task, id as string, raw)
    : await answerQuestion(ctx, task, raw, { via: "chat" })
  if (!closed.ok) return closed
  const { entry: _entry, ...said } = closed.data
  return ok({
    ...said,
    instructions: closed.data.closed
      ? "QualityLayer recorded the answer in Decided with you. Update the agent's details; never edit the document's managed markers."
      : "No question was open; nothing changed.",
  })
}

/** The sessions this command may speak for, by the names a question keeps them under. */
const ownSessions = (ctx: Ctx) => [agentSession(ctx.env), sessionIdentity(ctx.env)?.id]

/**
 * The answer to a question another chat asked, passed on by the agent the person told it: their words must
 * say that they mean this task, as an approval from the Inbox does. An approval is never answered so. Null
 * for a question of this chat's own, which goes its usual way.
 */
async function answeredElsewhere(
  ctx: Ctx,
  task: Host,
  { raw, id, choice, batch }: { raw: string; batch: LoadedBatch } & Asked,
): Promise<Result<unknown> | null> {
  const caller = sessionCaller(ctx)
  if (!caller.ok || caller.data === null || !("slug" in task)) return null
  const open = batch?.questions.find((q) => q.id === id) ?? (await openQuestion(ctx, task))
  if (!open?.session || (id && open.id !== id) || ownSessions(ctx).includes(open.session))
    return null
  if (open.gate !== undefined || requiresChoice(open)) return null
  const allowed = await personAsked(ctx, {
    ...{ quote: raw, what: "answers a question of another task", passedOn: true },
    ...{ about: aboutTask(ctx, task), since: open.asked },
  })
  if (!allowed.ok) return allowed
  if (choice === undefined) return keepTyped(ctx, task, open, { batch, raw })
  if (open.choices[choice - 1] === undefined)
    return err({ code: "bad_args", message: `--choice takes 1 to ${open.choices.length}.` })
  const answer = { id: open.id, choice: choice - 1 }
  const options = { via: "chat" as const, expected: open, note: raw }
  const saved = batch?.questions.includes(open)
    ? await answerBatch(ctx, task, { ...answer, batch: batch.id }, options)
    : await answerFromApp(ctx, task, answer, options)
  return saved.ok ? ok({ ...saved.data, recorded: true }) : saved
}

type Asked = { id: string | undefined; choice: number | undefined }

export async function answeredQuestionCmd(
  ctx: Ctx,
  task: Host,
  raw: string,
  id: string | undefined,
  choice?: number,
): Promise<Result<unknown>> {
  const picked = await pickedAnswer(ctx, task, raw, id)
  if (picked !== null) return picked
  const batch = id ? await readBatch(ctx, task) : null
  const elsewhere = await answeredElsewhere(ctx, task, { raw, id, choice, batch })
  if (elsewhere !== null) return elsewhere
  const pending = await resolvePendingAnswerTarget(ctx, task, id, batch)
  if (!pending.ok) return pending
  if (asksPlace(pending.data)) return recordPlace(ctx, task, pending.data, raw, choice)
  if (choice !== undefined)
    return err({ code: "bad_args", message: "--choice is for the question where they answer only" })
  return askedInAgent(task, [pending.data])
    ? recordAgentAskedAnswer(ctx, task, pending.data, batch, raw)
    : recordAppAskedAnswer(ctx, task, pending.data, { id, batch, raw })
}
