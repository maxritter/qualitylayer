// The person's yes to a trigger that acts by itself: it is shown first what that does without asking,
// and only their words from after that count.

import {
  readLocalAutomationRecord,
  setLocalAutomationRecord,
} from "../../core/factory-runtime/local-state.ts"
import { type RoundTerms, roundTerms, termsLines } from "../../core/factory-runtime/round-terms.ts"
import { personAsked, whoDecides } from "../../core/run/person-asked.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"

/** What the yes is for: switching it on, or one round of a trigger that is off. */
type Purpose = "on" | "once"
const ASKS = {
  on: { what: "switches a trigger on", verb: "on", shown: "shown", ask: "whether to switch it on" },
  once: {
    what: "starts a trigger that is off",
    verb: "run",
    shown: "shownOnce",
    ask: "whether to start this one round",
  },
} as const

export type ShownTrigger = Parameters<typeof roundTerms>[1] & {
  automation: Parameters<typeof roundTerms>[2]
}
/** Null: the person said yes to exactly this. Otherwise what to answer instead. */
type Answer = Result<unknown> | null

function leadWords(id: string, purpose: Purpose, on: boolean): string {
  if (purpose === "once")
    return `${id} is ${on ? "on for an earlier state of the factory" : "off"}. One round now does this on this computer without asking, and switches nothing on:`
  return on
    ? `${id} is on. Switched on again, it takes its commands as they stand now and does this without asking:`
    : `${id} is off. Switched on, it does this on this computer without asking:`
}

/** What it would do, and how the person's yes to exactly that lets it. */
function shownReply(
  { ref, automation }: ShownTrigger,
  terms: RoundTerms,
  { byAgent, purpose }: { byAgent: boolean; purpose: Purpose },
): Answer {
  const { id } = automation
  const { verb, ask } = ASKS[purpose]
  const command = `qualitylayer factory triggers ${verb} ${ref.factoryId} ${id}`
  const next = byAgent
    ? `Show the person all of this and ask ${ask}. After their yes: ${command} --asked "<their words>"`
    : `To ${purpose === "on" ? "switch it on" : "start it"}, run it again: ${command}`
  const on = terms.frozen !== undefined
  return {
    ok: true,
    data: { ...(purpose === "on" ? { enabled: on } : { started: false }), terms, next },
    terminalText: [leadWords(id, purpose, on), ...termsLines(terms), "", next].join("\n"),
  }
}

export async function askForRound(
  ctx: Ctx,
  trigger: ShownTrigger,
  quote: string | undefined,
  purpose: Purpose = "on",
): Promise<Answer> {
  const caller = whoDecides(ctx, ASKS[purpose].what)
  if (!caller.ok) return caller
  const terms = await roundTerms(ctx, trigger, trigger.automation)
  return terms.refusal
    ? err({ code: "bad_args", message: terms.refusal })
    : yesTo(ctx, trigger, terms, { quote, byAgent: caller.data !== null, purpose })
}

async function yesTo(
  ctx: Ctx,
  trigger: ShownTrigger,
  terms: RoundTerms,
  { quote, byAgent, purpose }: { quote: string | undefined; byAgent: boolean; purpose: Purpose },
): Promise<Answer> {
  const { ref, treeDigest: digest, automation } = trigger
  const { what, shown: kept } = ASKS[purpose]
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id)
  const last = local?.[kept]
  const before = last?.digest === digest ? last : null
  // What only an agent was shown, the person at a terminal has not read yet.
  const unread = before === null || (before.byAgent && !byAgent)
  if (unread) {
    const shown = { digest, at: before?.at ?? ctx.clock.now(), byAgent }
    await setLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id, { [kept]: shown })
  }
  if (unread || (byAgent && quote === undefined))
    return shownReply(trigger, terms, { byAgent, purpose })
  const allowed = await personAsked(ctx, { quote, what, since: before.at, judged: true })
  return allowed.ok ? null : allowed
}
