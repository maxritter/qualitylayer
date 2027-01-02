// What the person's words say about starting a trigger that is off. A clear English request that names it is
// enough, whatever else they say with it. Anything else, in any language, only answers a question: the agent
// asks once and reads the yes.

/** Switching a trigger on, or one round of one that stays off. */
export type Purpose = "on" | "once"

/** "… turn on the weekly trigger of my-factory …", with @ for the trigger and # for the factory. */
const KIND = "(?:trigger|automation|schedule|factory)"
const VERBS = { on: "(?:switch on|turn on|enable|activate)", once: "(?:run|start)" } as const

/** What no yes holds, so a refusal passed on as the answer starts nothing. */
const DECLINES = ["no", "not", "never", "dont", "stop", "off", "disable", "show"]
/** One round is not the switch. */
const ONE_ROUND = ["once"]

const words = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()

/** The words with what each name stands for, so a trigger called "stop-stale" is no refusal. */
const named = (quote: string, names: readonly (readonly [string, string])[]): string =>
  names.reduce(
    (text, [name, mark]) => text.replaceAll(` ${words(name)} `, ` ${mark} `),
    ` ${words(quote)} `,
  )

export function readWords(
  quote: string,
  purpose: Purpose,
  { id, factoryId, alone }: { id: string; factoryId: string; alone: boolean },
): { isPlain: boolean; declines: boolean } {
  const factory = factoryId.split("/").at(-1) ?? factoryId
  const text = named(quote, [
    [id, "@"],
    [factoryId, "#"],
    [factory, "#"],
  ]).trim()
  // The factory's own name is enough where it has no other trigger.
  const trigger = `(?:the )?(?:${KIND} )?${alone ? "[@#]" : "@"}`
  const ofIt = `(?: ${KIND})? (?:of|in) (?:the )?(?:factory )?[@#]`
  const ofAnother = `(?! (?:${KIND} )?(?:of|in) )`
  const asks = new RegExp(`(?:^| )${VERBS[purpose]} ${trigger}(?:${ofIt}|${ofAnother})(?: |$)`)
  const refusing = purpose === "on" ? [...DECLINES, ...ONE_ROUND] : DECLINES
  const refused = text.split(" ").some((word) => refusing.includes(word))
  // A question is no yes either.
  const declines = refused || quote.trim().endsWith("?")
  return { isPlain: !declines && asks.test(text), declines }
}
