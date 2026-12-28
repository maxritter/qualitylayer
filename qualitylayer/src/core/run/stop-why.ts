// Why a build stopped, in a few words for a line that already says that it did. Read from the sentence
// `stoppedSentence` recorded; a sentence it does not know gives no reason, and the line leaves it out.

import { stoppedSentence } from "./contracts.ts"

const [BEFORE = "", AFTER = ""] = stoppedSentence(null, { kind: "error", words: "|" })
  .replace(/^The agent /, "")
  .split("|")

/** What the agent's own error said; "an error" when it said nothing. */
function errorWords(said: string): string | null {
  const from = said.indexOf(BEFORE)
  if (from >= 0 && said.endsWith(AFTER)) return said.slice(from + BEFORE.length, -AFTER.length)
  const silent = stoppedSentence(null, { kind: "error", words: "" }).replace(/^The agent /, "")
  return said.endsWith(silent) ? "an error" : null
}

const KNOWN = [
  ["asked", "you stopped it"],
  ["answered", "it answered your question"],
] as const

export function stopWhy(sentence: string | undefined): string | null {
  if (sentence === undefined) return null
  const known = KNOWN.find(([kind]) =>
    sentence.endsWith(stoppedSentence(null, { kind }).replace(/^The agent /, "")),
  )
  return known?.[1] ?? errorWords(sentence)
}
