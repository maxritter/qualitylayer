// The Reader on records/pull-request-body.md (Files → Records, or Verify's "Read the pull
// request as GitHub gets it"): the body with an "On this page" outline in which the three sections
// QualityLayer generates (Code, Done means, Checks) are tagged "generated". A record with none
// of them reads as before.

import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { RecordReader } = await import("../../src/ui/docs/RecordReader.tsx")
const { loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()
const { generatedSections } = await import("../../src/ui/docs/RecordDocument.tsx")
const { api, interactionApi } = await import("../../src/ui/api.ts")
const { demoDescription } = await import("../../src/ui/demo/task/description.ts")
const { pullRequestBody } = await import("../../src/core/ship/pr-text.ts")
const { finalStages } = await import("../../src/ui/demo/task/verify.ts")
const { DONE_MEANS } = await import("../../src/ui/demo/task/story-data.ts")

/** A body as it was written before version 16: Verify's file above Ship, its markers included. */
const olderBody = () => {
  const text = demoDescription(finalStages())
  return `${text.slice(text.indexOf("## Why"), text.indexOf("## Ship")).trim()}\n`
}
const { setDocumentRecord } = await import("../../src/ui/docs/mode.ts")

afterEach(() => {
  rtl.cleanup()
  setDocumentRecord(null)
})
afterAll(() => unmountDom(rtl))

const PATH = "records/pull-request-body.md"
const GENERATED = ["Code", "Done means", "Checks"]

const surfaceWith = (readApi: unknown) =>
  ({
    task: detail(),
    version: 0,
    theme: "light",
    api: readApi,
    onSidebar: () => {},
  }) as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps

describe("which sections are generated", () => {
  test("the sections that hold QualityLayer's code, Done means and checks markers", () => {
    expect([...generatedSections(olderBody())]).toEqual(GENERATED)
  })

  test("a body without them has none, and the agent's own sections are never among them", () => {
    const body = pullRequestBody(demoDescription(finalStages()))
    expect(body).toContain("## How it was proven")
    expect(generatedSections(body).size).toBe(0)
    expect(generatedSections(olderBody()).has("Why")).toBe(false)
  })

  // Ship is QualityLayer's section of 03-verify.md (three-step contract, 3.4), so its marker tags it.
  test("the Ship marker QualityLayer fills makes its section generated", () => {
    expect([...generatedSections("## Ship\n\n<!-- ql:ship -->\nx\n<!-- /ql:ship -->\n")]).toEqual([
      "Ship",
    ])
  })
})

describe("the Reader shows the body with its outline", () => {
  test("every section is in the outline, and the three generated ones are tagged", async () => {
    const view = rtl.render(
      <RecordReader surface={surfaceWith({ record: async () => olderBody() })} path={PATH} />,
      { wrapper: TaskBars },
    )
    const outline = await view.findByTestId("doc-outline")
    const all = [...outline.querySelectorAll<HTMLElement>("li > button")]
    // Done means is one line per point as it ran (its steps are read from the Plan): sections only.
    const entries = all.filter((e) => !e.className.includes("pl-5"))
    expect(all.length - entries.length).toBe(DONE_MEANS.length)
    expect(entries.map((e) => e.getAttribute("title")?.split(" · ")[0])).toEqual([
      "Why",
      "Code",
      "Diagrams",
      "Interface",
      "Before you merge",
      "Done means",
      "Checks",
      "Changed from the Plan",
    ])
    const tagged = entries.filter((e) => e.querySelector("[data-testid=generated-tag]") !== null)
    expect(tagged.map((e) => e.getAttribute("title")?.split(" · ")[0])).toEqual(GENERATED)
    for (const entry of tagged) expect(entry.getAttribute("title")).toContain("generated")
    expect(outline.querySelectorAll("[data-testid=generated-tag]")).toHaveLength(3)
    // The task's first row names it, leads back and says that it is only read.
    expect(view.getByRole("button", { name: "Back to the step" }).textContent).toBe(PATH)
    expect(view.getByTestId("task-facts").textContent).toContain("Read only")
  })

  test("the body itself reads in the Reader, every section in file order", async () => {
    const view = rtl.render(
      <RecordReader surface={surfaceWith({ record: async () => olderBody() })} path={PATH} />,
    )
    await view.findByTestId("doc-outline")
    const page = view.getByTestId("doc-reader").textContent ?? ""
    // The agent's sections and QualityLayer's, in the order the pull request gets them.
    const at = [
      "API customers pay for what they use",
      `All ${DONE_MEANS.length} points pass`,
      "A request is counted once at the gateway",
      "Passed in a scripted run",
      `${DONE_MEANS.length} of ${DONE_MEANS.length} results proven`,
    ].map((words) => page.indexOf(words))
    expect(at.every((n) => n >= 0)).toBe(true)
    expect(at).toEqual([...at].sort((a, b) => a - b))
    // What QualityLayer wrote is in the body as the pull request gets it.
    expect(
      page.trimEnd().endsWith("No file outside the task cards, no amendment to the approved Plan."),
    ).toBe(true)
  })

  test("the App reads it through the task's docs route, as every record", async () => {
    const route = spyOn(interactionApi, "taskRoute").mockImplementation(
      async (_id, _lane, action) => {
        expect(action).toBe(`record?path=${encodeURIComponent(PATH)}`)
        return { text: olderBody() } as never
      },
    )
    try {
      const view = rtl.render(<RecordReader surface={surfaceWith(api)} path={PATH} />)
      const outline = await view.findByTestId("doc-outline")
      expect(outline.querySelectorAll("[data-testid=generated-tag]")).toHaveLength(3)
    } finally {
      route.mockRestore()
    }
  })

  test("a record with none of the generated sections has no outline, as before", async () => {
    const view = rtl.render(
      <RecordReader
        surface={surfaceWith({
          record: async () => "## One\n\na\n\n## Two\n\nb\n\n## Three\n\nc\n\n## Four\n\nd\n",
        })}
        path="records/notes.md"
      />,
    )
    expect(await view.findByText("Three")).toBeTruthy()
    expect(view.queryByTestId("doc-outline")).toBeNull()
  })

  test("a jump from the outline goes to the section", async () => {
    const view = rtl.render(
      <RecordReader surface={surfaceWith({ record: async () => olderBody() })} path={PATH} />,
    )
    const outline = await view.findByTestId("doc-outline")
    const entry = [...outline.querySelectorAll<HTMLElement>("li > button")].find(
      (e) => e.getAttribute("title")?.startsWith("Done means") === true,
    ) as HTMLElement
    rtl.fireEvent.click(entry)
    expect(entry.getAttribute("title")).toContain("generated")
  })
})
