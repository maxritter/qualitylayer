import { expect, test } from "bun:test"
import type { DesignFlow } from "../../src/core/design/schema.ts"
import type { PrdStory } from "../../src/core/product/schema.ts"
import { groupStoriesByEpic, isStory, matchingGroups } from "../../src/ui/product/prd-groups.ts"

const story = (id: string, epicId: string, rest: Partial<PrdStory> = {}): PrdStory => ({
  id,
  epicId,
  title: `Title ${id}`,
  summary: "",
  acceptanceCriteria: [],
  screenIds: [],
  ruleRefs: [],
  ...rest,
})
const stories = [
  story("S1", "pay", { screenIds: ["home"], flowId: "f" }),
  story("S2", "pay"),
  story("S3", "ship"),
  story("S4", "gone", { aliases: ["OLD"] }),
]
const epics = [
  { id: "pay", name: "Pay", summary: "", storyIds: ["S2", "missing", "S3"] },
  { id: "ship", name: "Ship", summary: "", storyIds: ["S3"] },
]
const flow: DesignFlow = {
  id: "f",
  name: "Flow",
  type: "alternative",
  steps: [{ id: "s", screenId: "home", label: "Tap" }],
}
const ids = (groups: ReturnType<typeof groupStoriesByEpic>) =>
  groups.map((group) => [group.id, group.stories.map(({ id }) => id)])

test("each story shows once: listed ones first, then those naming the epic, the rest last", () => {
  expect(ids(groupStoriesByEpic(epics, stories))).toEqual([
    ["pay", ["S2", "S3", "S1"]],
    ["__other", ["S4"]],
  ])
})

test("a search keeps a matching epic whole, else its stories by title, screen and flow step", () => {
  const groups = groupStoriesByEpic(epics, stories)
  const names = {
    screenNames: { home: "Welcome" },
    flows: { f: flow },
  }
  expect(matchingGroups(groups, "", names)).toBe(groups)
  expect(ids(matchingGroups(groups, "pay", names))).toEqual([["pay", ["S2", "S3", "S1"]]])
  for (const query of ["welcome", "tap", "title s1"])
    expect(ids(matchingGroups(groups, query, names))).toEqual([["pay", ["S1"]]])
})

test("a link finds a story by the ID it had before", () => {
  expect(stories.filter((item) => isStory(item, "OLD")).map(({ id }) => id)).toEqual(["S4"])
  expect(stories.some((item) => isStory(item, undefined))).toBe(false)
})
