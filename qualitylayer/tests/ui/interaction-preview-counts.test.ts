import { expect, test } from "bun:test"
import type { Item, ItemAnswer } from "../../src/core/items.ts"
import { itemPreview } from "../../src/ui/question-preview.ts"
import { present } from "../helpers/present"
import { detail } from "../helpers/uiFixtures.ts"

const leaf = (id: string): Item => ({
  id,
  step: "plan",
  kind: "done",
  kindLabel: "Done means",
  family: "decide",
  what: id,
  answers: { options: ["agree", "change"] },
  blocking: false,
  state: "chosen",
  answer: { kind: "agree", at: 100 },
})
const children = [leaf("version"), leaf("help")]
const group: Item = { ...leaf("points"), state: "open", answer: undefined, children }
const task = detail({
  stage: "plan",
  action: "review",
  openItems: 0,
  items: [group],
})
const saved = Object.fromEntries(children.map((c) => [c.id, present(c.answer, "c.answer")]))

test("native counts use unresolved leaves rather than an open parent of agreed points", () => {
  expect(itemPreview(task, saved, true).openItems).toBe(0)
  expect(itemPreview(task, {}, true).openItems).toBe(2)
})
test("Undo reopens only its leaf, and legacy grouped counts stay grouped", () => {
  const undo: Record<string, ItemAnswer> = { help: present(saved.help, "saved.help") }
  expect(itemPreview(task, undo, true).openItems).toBe(1)
  expect(itemPreview(task, {}).openItems).toBe(1)
})
