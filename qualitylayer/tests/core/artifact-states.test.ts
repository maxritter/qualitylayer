import { expect, test } from "bun:test"
import { defaultState, stateLabel, stateName } from "../../src/core/artifact/states.ts"

test("with no state asked for, a section's own wins, else the first the page declares", () => {
  expect(defaultState([undefined, "Ready", "Failed"])).toBe("Ready")
  expect(defaultState(["Ready", "Failed"], "Failed")).toBe("Failed")
  expect(defaultState([undefined])).toBeUndefined()
})

test("a long state name is known by its first 40 characters and shown cut at a word", () => {
  const long = "A very long state name that nobody should write but somebody will"
  const name = stateName(`  ${long} `) ?? ""
  expect(name).toHaveLength(40)
  expect(stateLabel(name)).toBe("A very long state name that nobody…")
  expect(stateLabel("Failed")).toBe("Failed")
  expect(stateName("  ")).toBeUndefined()
})
