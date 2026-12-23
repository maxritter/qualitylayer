// How a transcript's calls are read for the usage count (usage.ts): each parser takes a file one
// chunk of whole lines at a time. Lines that cannot carry usage are dropped before anything is
// parsed, so a multi-megabyte transcript costs a string scan, not a JSON parse of every line.

import { zeroTokens } from "./prices.ts"
import { type Call, claudeCalls, codexCalls, piCalls } from "./transcripts.ts"

export type ChunkParser = {
  chunk(text: string): void
  finish(): Call[]
}

/** The lines of `text` that hold any of `needles`. */
const linesWith = (text: string, needles: readonly string[]): string =>
  text
    .split("\n")
    .filter((line) => needles.some((needle) => line.includes(needle)))
    .join("\n")

export function claudeParser(): ChunkParser {
  const calls: Call[] = []
  let pending: Call | undefined
  return {
    chunk(text) {
      const got = claudeCalls(linesWith(text, ['"usage"'])).calls
      // A message's lines share its id and the last holds the final output count: one that
      // continues across a chunk's end replaces the held one.
      const continued = pending !== undefined && got[0]?.id === pending.id
      const merged = pending === undefined || continued ? got : [pending, ...got]
      if (merged.length === 0) return
      calls.push(...merged.slice(0, -1))
      pending = merged.at(-1)
    },
    finish() {
      if (pending !== undefined) calls.push(pending)
      return calls
    },
  }
}

export function codexParser(): ChunkParser {
  const calls: Call[] = []
  const state = { model: "unknown", before: zeroTokens(), turn: 0 }
  return {
    chunk(text) {
      const kept = linesWith(text, [
        '"session_meta"',
        '"token_usage_record"',
        '"token_count"',
        '"turn_context"',
        '"thread_settings_applied"',
      ])
      calls.push(...codexCalls(kept, state).calls)
    },
    finish: () => calls,
  }
}

export function piParser(): ChunkParser {
  const text: string[] = []
  return {
    chunk: (chunk) => text.push(linesWith(chunk, ['"usage"'])),
    finish: () => piCalls(text.join("\n")).calls,
  }
}
