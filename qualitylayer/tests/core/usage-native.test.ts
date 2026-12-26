import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { antigravityUsageParser, grokUsageParser } from "../../src/core/cost/usage-native.ts"
import { present } from "../helpers/present.ts"

test("Grok uses native turn/model identities, exact timestamps and USD ticks", () => {
  const parser = grokUsageParser()
  const fixture = readFileSync(
    new URL("../fixtures/agents/grok/updates.jsonl", import.meta.url),
    "utf8",
  )
  parser.chunk(fixture)
  const first = parser.finish()
  expect(first.length).toBeGreaterThan(0)
  const call = present(first[0], "first[0]")
  expect(call.model).toBe("grok-4.7")
  expect(call.reportedUsd).toBeCloseTo(0.036598)
  expect(call.billing).toBe("unknown")
  expect(call.tokens.input).toBe(16836)
  expect(call.tokens.cacheRead).toBe(5504)
  expect(call.at).toBe(1792584680636)
  parser.chunk(fixture)
  expect(parser.finish()).toEqual(first)
})

test("Antigravity counts real steps without inventing a model or a price", () => {
  const parser = antigravityUsageParser()
  parser.chunk(
    readFileSync(
      new URL("../fixtures/agents/antigravity/transcript.jsonl", import.meta.url),
      "utf8",
    ),
  )
  const calls = parser.finish()
  expect(calls.length).toBeGreaterThan(0)
  expect(calls[0]?.model).toBe("unknown")
  expect(calls[0]?.tokens.input).toBe(7448)
  expect(calls[0]?.reportedUsd).toBeUndefined()
  expect(calls[0]?.at).toBe(Date.parse("2026-10-21T12:12:14Z"))
})
