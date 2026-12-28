// The reason on the page of a stopped build is read back from the sentence the App recorded, so both
// sides change together.

import { expect, test } from "bun:test"
import { type StopCause, stoppedSentence } from "../../src/core/run/contracts.ts"
import { stopWhy } from "../../src/core/run/stop-why.ts"

const why = (cause: StopCause, agent: string | null = "claude-code") =>
  stopWhy(stoppedSentence(agent, cause))

test("an error is said in the agent's own words", () => {
  const words = "API Error: Connection closed mid-response"
  expect(why({ kind: "error", words })).toBe(words)
  expect(why({ kind: "error", words }, null)).toBe(words)
  expect(why({ kind: "error", words: "" })).toBe("an error")
})

test("a stop the person caused says so", () => {
  expect(why({ kind: "asked" })).toBe("you stopped it")
  expect(why({ kind: "answered" }, "codex")).toBe("it answered your question")
})

test("a stop without a known reason gives none", () => {
  expect(why({ kind: "unfinished" })).toBeNull()
  expect(stopWhy("Auto-continue paused.")).toBeNull()
  expect(stopWhy(undefined)).toBeNull()
})
