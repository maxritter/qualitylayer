import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
// The website's Cockpit demo, on its own in-memory world: the illustrative team and the flagship
// task. Apart from the other shell tests, in their own process: a document with diagrams leaves
// Mermaid's drawing boards in the page, and they slow down and balloon every role query after them.

import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const demo = await import("../../src/ui/demo/api.ts")
const { demoTourLocation, demoTourReturn, flagshipFrom } = await import(
  "../../src/ui/demo/route.ts"
)

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, "", "/")
  delete document.documentElement.dataset.theme
})

test("saved Team preferences and retired links open local Home", async () => {
  const { createDemoApi } = demo
  for (const hash of [
    "#/team/old-task",
    "#/ask/old-task/old-ask",
    // `#/step/<task>/<plan|implement|verify>` opens a local step now; a removed step is retired.
    "#/step/old-task/discuss",
    "#/team/artifact/old-artifact",
  ]) {
    const world = createDemoApi(() => {}, "plan")
    localStorage.setItem("qualitylayer-workspace", "team")
    window.history.replaceState(null, "", `/${hash}`)
    const view = rtl.render(<App api={world.api} events={false} />)
    await view.findByTestId("sidebar")
    await rtl.waitFor(() => expect(view.getByTestId("artifacts-place")).toBeTruthy())
    expect(view.queryByRole("button", { name: "Team" })).toBeNull()
    expect(
      view.getByRole("button", { name: "Report a bug or suggest an improvement" }),
    ).toBeTruthy()
    view.unmount()
  }
})

describe("the website demo keeps its local task journey", () => {
  const { createDemoApi } = demo

  test("the public tour stays in its demo and returns to the exact first-run screen", () => {
    const before = "https://qualitylayer.dev/demo/?screen=first-run#/"
    const tour = demoTourLocation(before)
    expect(new URL(tour).pathname).toBe("/demo/")
    expect(demoTourReturn(tour)).toBe("/demo/?screen=first-run#/")
    for (const target of [
      "https://outside.example/",
      "//outside.example/",
      "/pricing",
      "/\\outside.example/",
    ])
      expect(
        demoTourReturn(`https://qualitylayer.dev/demo/?tour&return=${encodeURIComponent(target)}`),
      ).toBe("/demo/#/")
  })

  test("Home holds no inline answer forms and opens the export task on its own page", async () => {
    const world = createDemoApi()
    const view = rtl.render(<App api={world.api} events={false} />)
    const home = await view.findByTestId("home")
    expect(rtl.within(home).queryByRole("button", { name: "I confirm" })).toBeNull()
    expect(rtl.within(home).queryByRole("button", { name: "Fix it" })).toBeNull()
    expect(rtl.within(home).queryByRole("textbox")).toBeNull()
    // A loaded runner took longer than the default second to draw the task's page.
    const summary = await rtl
      .within(home)
      .findByRole("button", { name: /Rate-limit the export API/ }, { timeout: 5000 })
    rtl.fireEvent.click(summary)
    await view.findByTestId("task-view", {}, { timeout: 5000 })
    expect(window.location.hash).toContain("/task/export")
  })

  test("a checkpoint's and the Review's evidence is a picture of the refused export, not a note", async () => {
    const world = createDemoApi()
    const picture = await world.api.evidence("export", "it2-scenario-1.txt")
    expect(picture.kind).toBe("image")
    const svg = picture.kind === "image" ? atob(picture.base64) : ""
    expect(svg).toContain("429")
    expect(svg).toContain("Retry-After")
    expect(svg).toContain("Illustrative")
    // btoa writes bytes: any character beyond ASCII would reach the browser as invalid UTF-8.
    expect([...svg].every((c) => c.charCodeAt(0) < 128)).toBe(true)
  })
})

describe("the demo's flagship task: usage-based billing, the three-step task", () => {
  const { createDemoApi } = demo
  const open = (hash: string) => {
    window.history.replaceState(null, "", `/${hash}`)
  }

  test("each demo task reads its own documents, and the others fall back to the shared ones", async () => {
    const world = createDemoApi(undefined, "plan")
    const own = await world.api.doc(DEMO_TASK_ID, "01-plan.md")
    expect(own.markdown).toContain("The same request sent five times is billed once")
    const shared = await world.api.doc("queue", "01-plan.md")
    expect(shared.markdown).not.toContain("Kafka")
  })

  test("the Plan opens with its own page and document", async () => {
    const world = createDemoApi(undefined, "plan")
    open("#/task/platform~demo/01-plan.md")
    const view = rtl.render(<App api={world.api} events={false} />)
    const files = await view.findByTestId("files-tab")
    expect(await rtl.within(files).findByText("page-plan.html")).toBeTruthy()
    // The results stand in the agreement; the Plan's page does not list them.
    expect(view.queryByText(/The same request sent five times is billed once/)).toBeNull()
    expect(view.queryByText(/Move job producers to the new queue client/)).toBeNull()
  })

  test("Files names the three documents and holds their file actions, and Open says the demo has no files", async () => {
    const world = createDemoApi(undefined, "plan")
    open("#/task/platform~demo/01-plan.md")
    const view = rtl.render(<App api={world.api} events={false} />)
    const files = await view.findByTestId("files-tab")
    expect(files.textContent).toContain("01-plan.md")
    expect(view.getByTestId("task-head").querySelector('[data-testid="doc-file-chip"]')).toBeNull()
    const selected = rtl.within(files).getByTestId("selected-file-path")
    const actions = rtl.within(selected)
    expect(
      actions.getByRole("button", { name: "Plan 01-plan.md" }).getAttribute("aria-current"),
    ).toBe("page")
    expect(actions.getByRole("button", { name: "Copy path" })).toBeTruthy()
    const opened = spyOn(world.api, "openFile")
    try {
      rtl.fireEvent.click(actions.getByRole("button", { name: "Open file" }))
      await rtl.waitFor(() =>
        expect(opened).toHaveBeenCalledWith(DEMO_TASK_ID, "01-plan.md", "open"),
      )
      expect(await view.findByText("The demo has no files on your computer.")).toBeTruthy()
      rtl.fireEvent.click(
        actions.getByRole("button", { name: /^Show in (Finder|File Explorer|folder)$/ }),
      )
      await rtl.waitFor(() =>
        expect(opened).toHaveBeenCalledWith(DEMO_TASK_ID, "01-plan.md", "reveal"),
      )
    } finally {
      opened.mockRestore()
    }
    // The demo's task folders hold one file per step.
    const task = await world.api.task(DEMO_TASK_ID)
    expect(task.files.find((f) => f.role === "plan")?.name).toBe("01-plan.md")
    expect(task.files.find((f) => f.role === "implement")?.name).toBe("02-implement.md")
    expect(task.files.find((f) => f.role === "verify")?.name).toBe("03-verify.md")
    // Open and Reveal answer in one sentence that the demo has no files.
    await expect(world.api.openFile(DEMO_TASK_ID, "01-plan.md", "open")).rejects.toThrow(
      "The demo has no files on your computer.",
    )
  })

  test("a reset restores the flagship", async () => {
    const world = createDemoApi(undefined, "implement")
    await world.api.archive(DEMO_TASK_ID, true)
    world.reset()
    expect((await world.api.task(DEMO_TASK_ID)).archived).toBe(false)
  })

  test("the stage comes from the address: ?flagship=<step>, and anything else is ignored", () => {
    expect(flagshipFrom("?flagship=implement")).toBe("implement")
    expect(flagshipFrom("?flagship=verify-checking")).toBe("verify-checking")
    expect(flagshipFrom("?flagship=build")).toBeUndefined()
    expect(flagshipFrom("?x=1&flagship=verify")).toBe("verify")
    expect(flagshipFrom("?flagship=discuss")).toBeUndefined()
    expect(flagshipFrom("?flagship=review")).toBeUndefined()
    expect(flagshipFrom("?flagship=ship-it")).toBeUndefined()
    expect(flagshipFrom("")).toBeUndefined()
  })
})
