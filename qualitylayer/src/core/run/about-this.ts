// Whether the person's words mean what the command acts on, or another thing that stands beside it.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { UserMessageProof } from "../task/session-proof-types.ts"
import { taskOfCaller } from "./asked-about.ts"
import { mentions, namesIt, ownNames, shortName } from "./names-in-words.ts"
import type { Said, Wish } from "./person-asked.ts"
import { type CallerSession, refuse } from "./session-caller.ts"

/** The newest of these messages, when it is clear that the person means what the command acts on. */
export async function aboutThis(
  ctx: Ctx,
  caller: CallerSession,
  { about, quote = "", undoable, judged }: Wish,
  said: readonly UserMessageProof[],
): Promise<Result<Said>> {
  const proof = (message: UserMessageProof | undefined) =>
    ok({ at: message?.recordedAt ?? 0, message: message?.prompt ?? "" })
  const newest = proof(said[0])
  if (about === undefined || (caller.run !== null && about.names.includes(caller.run)))
    return newest
  const { names: others, several, alike } = await about.others()
  const meansAnother = (words: string) => namesIt(words, others, about.names)
  // The command names it: a quote that names another one alone is not about it.
  if (about.named && !namesIt(quote, about.names, others))
    return meansAnother(quote) ? notThisOne(about.names, others) : newest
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
