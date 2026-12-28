// The topics a person settles on a page's outline: read from it, written back into it, and told to the agent.

import { expect, test } from "bun:test"
import { parsePageOutline } from "../../src/core/factory/page-outline.ts"
import { leftOut, pageText } from "../../src/core/factory/page-schema.ts"
import { PAGE_TOPICS, topicChoice, withTopic } from "../../src/core/factory/page-topics.ts"
import { drawPage } from "../../src/core/factory-runtime/stage-text.ts"
import type { FactoryStageDef } from "../../src/factory-contracts.ts"

const [screens, parts] = PAGE_TOPICS.plan
if (screens === undefined || parts === undefined) throw new Error("no topics")
const OWN = "# Plan\n\nShort.\n\n## Costs\n\nIn euros.\n\n# Operations\n\n## Rollback\n"

test("a settled topic stands before the factory's own sections and leaves them as written", () => {
  const always = withTopic(OWN, "plan", screens, "always")
  expect(always).toBe(OWN.replace("## Costs", `## ${screens.title}\n\n${screens.hint}\n\n## Costs`))
  expect(parsePageOutline(always, "plan").problems).toEqual([])
  expect(topicChoice(always, "plan", screens)).toBe("always")
  expect(topicChoice(always, "plan", parts)).toBe("auto")
  expect(withTopic(always, "plan", screens, "auto")).toBe(OWN)
})

test("a topic left out keeps the person's own words about it for later", () => {
  const own = `# Plan\n\n## ${screens.title}\n\nAlways in German.\n`
  const never = withTopic(own, "plan", screens, "never")
  expect(topicChoice(never, "plan", screens)).toBe("never")
  expect(withTopic(never, "plan", screens, "always")).toBe(own)
})

test("no built-in topic takes the title of a part QualityLayer writes or reads", () => {
  for (const surface of ["plan", "verify"] as const) {
    const all = PAGE_TOPICS[surface].reduce(
      (text, topic) => withTopic(text, surface, topic, "always"),
      "# Page\n",
    )
    const { sections, problems } = parsePageOutline(all, surface)
    expect(problems).toEqual([])
    expect(sections.map(({ title, part }) => [title, part])).toEqual(
      PAGE_TOPICS[surface].map(({ title }) => [title, null]),
    )
  }
})

test("the agent hears what is always there and what is left out, each once", () => {
  const text = withTopic(withTopic("# Plan\n", "plan", screens, "always"), "plan", parts, "never")
  const stage = {
    id: "plan",
    surface: "plan",
    page: { text },
    gates: {},
    gateOrder: [],
  } as unknown as FactoryStageDef
  expect(pageText({}, stage)).toBe(`- **${screens.title}**: ${screens.hint}`)
  expect(leftOut({}, stage)).toEqual([parts.title])
  const told = drawPage("plan", "Review it.", { never: leftOut({}, stage) })
  expect(told).toContain(`leaves these off the page:** ${parts.title}.`)
  expect(told).not.toContain("their own template")
})

test("a part the page always has cannot be left out", () => {
  const { problems } = parsePageOutline("## Done means (leave out)\n", "plan")
  expect(problems[0]?.message).toContain('Take "leave out" away')
})
