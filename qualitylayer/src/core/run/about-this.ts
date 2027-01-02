// Whether the person's words mean what the command acts on, or another thing that stands beside it.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { ownWords } from "../task/prompt-words.ts"
import type { UserMessageProof } from "../task/session-proof-types.ts"
import { type Subject, taskOfCaller } from "./asked-about.ts"
import { mentions, namesIt, ownNames, shortName } from "./names-in-words.ts"
import type { Said, Wish } from "./person-asked.ts"
import { type CallerSession, refuse } from "./session-caller.ts"

const proof = (message: UserMessageProof | undefined) =>
  ok({ at: message?.recordedAt ?? 0, message: message?.prompt ?? "" })

/**
 * For what the command names itself (`Subject.named`). Their whole message may name no other one alone; what
 * names none is the agent's to read, unless it answers a question about another one alone.
 */
async function aboutNamed(
  { names, others: beside }: Subject,
  quote: string,
  said: readonly UserMessageProof[],
): Promise<Result<Said>> {
  const { names: others } = await beside()
  const namesThis = (words: string) => namesIt(words, names, others)
  const another = (words: string) => !namesThis(words) && namesIt(words, others, names)
  const own = ({ prompt }: UserMessageProof) => ownWords(prompt, false)
  const free = another(quote) ? [] : said.filter((message) => !another(own(message)))
  const meant =
    free.find((message) => namesThis(own(message))) ??
    free.find(({ dialog }) => dialog === undefined || !another(dialog.question))
  return meant ? proof(meant) : notThisOne(names, others)
}

/** The newest of these messages, when it is clear that the person means what the command acts on. */
export async function aboutThis(
  ctx: Ctx,
  caller: CallerSession,
  { about, quote = "", undoable, judged }: Wish,
  said: readonly UserMessageProof[],
): Promise<Result<Said>> {
  const newest = proof(said[0])
  if (about === undefined || (caller.run !== null && about.names.includes(caller.run)))
    return newest
  if (about.named) return aboutNamed(about, quote, said)
  const { names: others, several, alike } = await about.others()
  const meansAnother = (words: string) => namesIt(words, others, about.names)
  const named = said.find(({ prompt }) => namesIt(prompt, about.names, others))
  if (named) return proof(named)
  // "The PR round" is enough where only one stands, for what can be undone.
  const short = undoable && alike ? shortName(about.names[0] ?? "") : null
  if (short !== null && !alike?.some((title) => mentions(title, short))) {
    const meant = said.find(({ prompt }) => mentions(prompt, short))
    if (meant) return proof(meant)
  }
  const own = await taskOfCaller(ctx, caller)
  // In a chat about this very task only the quoted sentence can say that it means another one, and at
  // a stop of the task nothing else waits.
  const works = own !== null && own === about.task
  const words = works ? [quote] : said.map(({ prompt }) => prompt)
  const another = !(works && judged && !undoable) && words.some(meansAnother)
  return !another && (works || (own === null && !several))
    ? newest
    : notThisOne(about.names, others)
}

function notThisOne(own: readonly string[], others: readonly string[]): Result<never> {
  const names = ownNames(own, others).slice(0, 2).join(" or ")
  return refuse(
    `The person's words do not say that they mean this one. Ask them to name it in a message here: ${names}.`,
  )
}
