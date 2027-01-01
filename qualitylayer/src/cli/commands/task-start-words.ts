// The raw words of `qualitylayer task start`, before the shared parser: options that repeat or go to
// the agent are taken out first.

import { err, ok, type Result } from "../../ctx.ts"
import { planningLaunch } from "./launch-options.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

/** The `--type` value among raw words, before the shared parser runs. */
function rawTypeFlag(words: readonly string[]): string | undefined {
  const at = words.findIndex((w) => w === "--type" || w.startsWith("--type="))
  if (at === -1) return undefined
  const word = words[at] ?? ""
  return word.includes("=") ? word.slice("--type=".length) : words[at + 1]
}

/** Takes every `--param <key>=<value>` out of the words; the rest go to the shared parser. */
export function splitParams(words: string[]): Result<{ params: string[]; rest: string[] }> {
  const params: string[] = []
  const rest: string[] = []
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? ""
    if (word === "--param") {
      const pair = words[i + 1]
      if (pair === undefined) return bad("--param needs <key>=<value>.")
      params.push(pair)
      i++
    } else if (word.startsWith("--param=")) params.push(word.slice("--param=".length))
    else rest.push(word)
  }
  if (params.length > 0 && ["chat", "review"].includes(rawTypeFlag(rest) ?? ""))
    return bad("--param sets a factory parameter of a feature or bug task.")
  return ok({ params, rest })
}

/** What the start says of the agent and the factory, and the words that are left. */
export function splitWords(words: string[], usage: string) {
  const taken = planningLaunch(words, usage)
  if (!taken.ok) return taken
  const split = splitParams(taken.data.rest)
  return split.ok ? ok({ launch: taken.data.options, ...split.data }) : split
}

/** `--why "<sentence>"` says why `--factory` was chosen. */
export function whyFlag(flags: Record<string, string | true>): Result<string | undefined> {
  const { why, factory } = flags
  if (why === undefined) return ok(undefined)
  if (factory === undefined) return bad("--why goes with --factory.")
  const line = typeof why === "string" ? why.replace(/\s+/g, " ").trim() : ""
  return line ? ok(line.slice(0, 300)) : bad("--why takes the sentence.")
}
