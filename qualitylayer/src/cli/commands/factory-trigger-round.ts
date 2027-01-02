// The person's yes to a trigger that is off. For one that acts by itself they are shown first what that does
// without asking, and only their words from after that count. For any other a plain sentence is enough, and
// what is not plain is asked once.

import {
  readLocalAutomationRecord,
  setLocalAutomationRecord,
} from "../../core/factory-runtime/local-state.ts"
import { type RoundTerms, roundTerms, termsLines } from "../../core/factory-runtime/round-terms.ts"
import { personAsked, whoDecides } from "../../core/run/person-asked.ts"
import { refuse } from "../../core/run/session-caller.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import { type Purpose, readWords } from "./factory-trigger-words.ts"

const WORDS_HOLD_MS = 12 * 3_600_000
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
    return `${id} is ${on ? "on, but the last yes no longer covers it" : "off"}. One round now does this on this computer without asking, and switches nothing on:`
  return on
    ? `${id} is on. Switched on again, it takes its commands as they stand now and does this without asking:`
    : `${id} is off. Switched on, it does this on this computer without asking:`
}

const commandFor = ({ ref, automation }: ShownTrigger, purpose: Purpose): string =>
  `qualitylayer factory triggers ${ASKS[purpose].verb} ${ref.factoryId} ${automation.id}`

/** What it would do, and how the person's yes to exactly that lets it. */
function shownReply(
  trigger: ShownTrigger,
  terms: RoundTerms,
  { byAgent, purpose }: { byAgent: boolean; purpose: Purpose },
): Answer {
  const { id } = trigger.automation
  const { ask } = ASKS[purpose]
  const command = commandFor(trigger, purpose)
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

const read = ({ ref, spec, automation }: ShownTrigger, quote: string, purpose: Purpose) =>
  readWords(quote, purpose, {
    id: automation.id,
    factoryId: ref.factoryId,
    others: Object.keys(spec.automations).filter((id) => id !== automation.id),
  })

/** Whether the person said yes to this; null when they did. */
export async function askPerson(
  ctx: Ctx,
  trigger: ShownTrigger,
  quote: string | undefined,
  purpose: Purpose,
): Promise<Answer> {
  const caller = whoDecides(ctx, ASKS[purpose].what)
  if (!caller.ok) return caller
  if (!trigger.spec.background)
    return caller.data === null ? null : askForStart(ctx, trigger, quote?.trim() ?? "", purpose)
  const terms = await roundTerms(ctx, trigger, trigger.automation)
  return terms.refusal
    ? err({ code: "bad_args", message: terms.refusal })
    : yesTo(ctx, trigger, terms, { quote, byAgent: caller.data !== null, purpose })
}

/** A plain sentence counts at once. Otherwise the person is asked, and only what they say then counts. */
async function askForStart(
  ctx: Ctx,
  trigger: ShownTrigger,
  quote: string,
  purpose: Purpose,
): Promise<Answer> {
  const { ref, treeDigest: digest, automation } = trigger
  const { what, shown: kept, ask } = ASKS[purpose]
  const { isPlain, declines } = read(trigger, quote, purpose)
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id)
  const last = local?.[kept]
  const asked = last?.digest === digest ? last.at : null
  if (isPlain || (asked !== null && quote !== "" && !declines)) {
    // The words that started one round start no second.
    const lately = Math.max(local?.askedAt ?? 0, ctx.clock.now() - WORDS_HOLD_MS)
    const since = isPlain ? lately : (asked ?? lately)
    const allowed = await personAsked(ctx, { quote, what, since, judged: !isPlain })
    return allowed.ok ? null : allowed
  }
  if (asked === null) {
    const shown = { digest, at: ctx.clock.now(), byAgent: true }
    await setLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id, { [kept]: shown })
  }
  const lead = quote === "" ? "" : "These words do not plainly ask for it. "
  return refuse(
    `${lead}Only the person ${what}. Unless they said no, ask them once ${ask}. After their yes, in any language: ${commandFor(trigger, purpose)} --asked "<their words>"`,
  )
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
  const declines = quote !== undefined && read(trigger, quote, purpose).declines
  if (unread || (byAgent && (quote === undefined || declines)))
    return shownReply(trigger, terms, { byAgent, purpose })
  const allowed = await personAsked(ctx, { quote, what, since: before.at, judged: true })
  return allowed.ok ? null : allowed
}
