// What the person's words say about starting a trigger that is off. A clear English request that names it is
// enough, whatever else they say with it. Anything else, in any language, only answers a question: the agent
// asks once and reads the yes.

/** Switching a trigger on, or one round of one that stays off. */
export type Purpose = "on" | "once"

/** "… turn on the weekly trigger of my-factory …": @ is the trigger, # its factory, % another trigger there. */
const KIND = "(?:trigger|automation|schedule|factory)"
const VERBS = { on: "(?:switch on|turn on|enable|activate)", once: "(?:run|start)" } as const

/** What no yes holds, so a refusal passed on as the answer starts nothing. */
const DECLINES = /\b(?:no|not|never|dont|stop|off|disable|show)\b/
/** One round is not the switch; "once a week" is no such round. */
const ONE_ROUND = /\bonce\b(?! (?:an?|per|every|each)\b)/

const words = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()

/** The words with what each name stands for, the longest first: "weekly-summary" is never "weekly". */
const named = (quote: string, names: readonly (readonly [string, string])[]): string =>
  [...names]
    .sort(([one], [other]) => other.length - one.length)
    .reduce(
      (text, [name, mark]) => text.replaceAll(` ${words(name)} `, ` ${mark} `),
      ` ${words(quote)} `,
    )

export function readWords(
  quote: string,
  purpose: Purpose,
  { id, factoryId, others }: { id: string; factoryId: string; others: readonly string[] },
): { isPlain: boolean; declines: boolean } {
  const factory = factoryId.split("/").at(-1) ?? factoryId
  const text = named(quote, [
    [id, "@"],
    [factoryId, "#"],
    [factory, "#"],
    ...others.map((other) => [other, "%"] as const),
  ]).trim()
  // The factory's own name is enough where it has no other trigger.
  const trigger = `(?:the )?(?:${KIND} )?${others.length === 0 ? "[@#]" : "@"}`
  const ofIt = `(?: ${KIND})? (?:of|in) (?:the )?(?:factory )?[@#]`
  const ofAnother = `(?! (?:${KIND} )?(?:of|in) )`
  const asks = new RegExp(`(?:^| )${VERBS[purpose]} ${trigger}(?:${ofIt}|${ofAnother})(?: |$)`)
  const oneRound = purpose === "on" && ONE_ROUND.test(text)
  // Words for another trigger are none for this one.
  const another = text.includes("%") && !text.includes("@")
  // A question is no yes either.
  const declines = DECLINES.test(text) || oneRound || another || quote.trim().endsWith("?")
  return { isPlain: !declines && asks.test(text), declines }
}
