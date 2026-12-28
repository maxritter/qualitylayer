// What an agent's own dialog says under a choice.

import type { Question } from "./question.ts"

/** A choice's parts as sentences: a dialog shows them in one run of text, where the App has lines. */
const sentences = (parts: readonly string[]): string =>
  parts.map((part) => (/[.!?:;]$/.test(part) ? part : `${part}.`)).join(" ")

export function choiceDescription(
  q: Question,
  choice: Question["choices"][number],
  format: "current" | "v7",
): string {
  const said = [choice.detail, ...(choice.facts ?? [])].filter((part) => part !== undefined)
  if (format === "v7") return [...said, q.why].filter(Boolean).join(" ")
  // One part alone stands as it was written.
  return said.length > 1 ? sentences(said) : said.join("")
}
