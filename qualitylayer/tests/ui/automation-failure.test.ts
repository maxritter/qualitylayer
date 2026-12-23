import { expect, test } from "bun:test"
import type { LocalAutomationRuntimeState } from "../../src/factory-contracts.ts"
import { automationStatusText, automationTone } from "../../src/ui/factory/factory-helpers.ts"

const state = (lastError?: string, lastOutcome = "failed") =>
  ({
    enabledLocally: true,
    hostRunning: true,
    lastOutcome,
    lastError,
  }) as LocalAutomationRuntimeState

test.each([
  [
    "Error: To get started with GitHub CLI, please run:  gh auth login",
    "Last check failed · not signed in to GitHub",
  ],
  ["Error: no git remotes found", "Last check failed · no Git remote here"],
  [
    "Error: GraphQL: Could not resolve to a Repository with the name 'a/b'. (repository)",
    "Last check failed · repository not found or no access",
  ],
  [
    "Error: error connecting to api.github.com\ncheck your internet connection",
    "Last check failed · no connection",
  ],
  [
    "Error: dial tcp: lookup api.github.com: could not resolve host",
    "Last check failed · no connection",
  ],
  ["Error: No local checkout for shop/web", "Last check failed · No local checkout for shop/web"],
  [undefined, "Last check failed"],
])("a failed check says why: %s", (error, words) => {
  expect(automationStatusText(state(error))).toBe(words)
})

test("a paused one says why", () => {
  const paused = state("Below the plan reserve", "paused")
  expect(automationStatusText(paused)).toBe("Paused here · Below the plan reserve")
  expect(automationTone(paused)).toBeUndefined()
})

test("only a check that went well is green", () => {
  expect(automationTone(state("Error: x"))).toBe("warn")
  expect(automationTone(state(undefined, "no-op"))).toBe("ok")
})
