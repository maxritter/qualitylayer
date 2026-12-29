// `question ask "<question>" "<choice you recommend>" "<another>" [--and "<next question>" …]`: the
// plain form, for a question that needs no picture or evidence. It becomes the JSON form's input.

import { createHash } from "node:crypto"

const BETWEEN = "\0and"

/** The words with `--and` kept as a mark between two questions, which no flag parser reads. */
export const markNextQuestion = (words: string[]): string[] =>
  words.map((word) => (word === "--and" ? BETWEEN : word))

/** The questions given as words; null for the JSON form, and for no words at all. */
export function plainQuestions(words: string[]): { single: unknown } | { batch: unknown } | null {
  if (words.length === 0 || /^\s*[[{\uFEFF]/.test(words[0] ?? "")) return null
  const asked: string[][] = [[]]
  for (const word of words)
    if (word === BETWEEN) asked.push([])
    else asked.at(-1)?.push(word)
  const questions = asked.map(([question = "", ...choices]) => ({
    question,
    choices,
    recommended: 0,
  }))
  if (questions.length === 1) return { single: questions[0] }
  // The same words asked again are the same questions: their names come from what they say.
  const id = `q${createHash("sha256").update(JSON.stringify(asked)).digest("hex").slice(0, 7)}`
  return {
    batch: {
      id,
      questions: questions.map((each, at) => ({ id: `${id}-${at + 1}`, points: [], ...each })),
    },
  }
}
