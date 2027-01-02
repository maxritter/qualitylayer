// What the person's words say about starting a trigger that is off. One plain English sentence that names it
// is enough. Anything else, in any language, only answers a question: the agent asks once and reads the yes.

/** Switching a trigger on, or one round of one that stays off. */
export type Purpose = "on" | "once"

/** "Please turn on the weekly trigger of my-factory.", with @ for the trigger and # for the factory. */
const LEAD = "(?:(?:please|now|then|and|yes|ok|okay) )*"
const KIND = "(?:trigger|automation|schedule|factory)"
const PLAIN = {
  on: ["(?:switch on|turn on|enable|activate)", "(?:now|please|again)"],
  once: ["(?:run|start)", "(?:once|now|please|again)"],
} as const

/** What no yes holds, so a refusal passed on as the answer starts nothing. */
const DECLINES = ["no", "not", "never", "dont", "stop", "off", "disable", "show"]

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
  const [verb, tail] = PLAIN[purpose]
  // The factory's own name is enough where it has no other trigger.
  const trigger = `(?:the )?(?:${KIND} )?${alone ? "[@#]" : "@"}(?: ${KIND})?`
  const plain = `^${LEAD}${verb} ${trigger}(?: (?:of|in) (?:the )?(?:factory )?[@#])?(?: ${tail})*$`
  return {
    isPlain: new RegExp(plain).test(text),
    declines: text.split(" ").some((word) => DECLINES.includes(word)),
  }
}
