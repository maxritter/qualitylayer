import { expect, test } from "bun:test"
import { imageEchoed } from "../../src/ui/agent-window/terminal-images.ts"
import { DEMO_NEXT_VERSION, DEMO_VERSION } from "../../src/ui/demo/version.ts"
import { terminalText } from "../../src/ui/reader/terminal-text.ts"
import {
  commandEnd,
  controlEnd,
  shortEnd,
  withoutSequences,
} from "../../src/ui/terminal-escapes.ts"
import { everyText } from "../helpers/everyText.ts"

// The expressions these replaced, as the reference for what each removes. They read a text whose
// escape and bell characters are written as their visible symbols.
const EVERY = /␛(?:\[[0-?]*[ -/]*[@-~]|\][^␇␛]*(?:␇|␛\\)|[@-_])/g
const COMMANDS = /␛\][^␇␛]*(?:␇|␛\\)/g
const CONTROLS = /␛\[[0-?]*[ -/]*[@-~]/g
const visible = (text: string) => text.replaceAll("\x1b", "␛").replaceAll("\x07", "␇")

test("the words of a terminal's output are the same as before, for every short mix of sequences", () => {
  const differing: string[] = []
  for (const text of everyText(["\x1b", "[", "]", "\x07", "\\", "3", " ", "m"], 6)) {
    const shown = visible(text)
    const every = withoutSequences(text, [controlEnd, commandEnd, shortEnd])
    if (visible(every) !== shown.replace(EVERY, "")) differing.push(shown)
    if (visible(terminalText(text)) !== shown.replace(COMMANDS, "").replace(CONTROLS, ""))
      differing.push(shown)
  }
  expect(differing.slice(0, 5)).toEqual([])
})

test("colours and links go, words and an unfinished sequence stay", () => {
  expect(terminalText("\x1b[1;32mok\x1b[0m \x1b]8;;https://a.test\x1b\\link\x1b]8;;\x07")).toBe(
    "ok link",
  )
  expect(terminalText("cut \x1b[3")).toBe("cut \x1b[3")
  expect(imageEchoed("\x1b[2m[Image\x1b[0m #2]", new Set(["[Image #1]"]))).toBe("[Image #2]")
})

test("long output with sequences that never end is read once", () => {
  const open = `${"\x1b]title ".repeat(100_000)}${"\x1b[1".repeat(100_000)}`
  expect(terminalText(open)).toBe(open)
})

test("the demo's versions", () => {
  expect(DEMO_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
  const patch = Number(DEMO_VERSION.split(".")[2])
  expect(DEMO_NEXT_VERSION).toBe(DEMO_VERSION.replace(/\d+$/, String(patch + 1)))
})
