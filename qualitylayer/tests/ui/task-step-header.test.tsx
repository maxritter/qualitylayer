import { afterAll, afterEach, expect, test } from "bun:test"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
  window.history.replaceState(null, "", "/")
})
afterAll(() => unmountDom(rtl))

function open(branch: string | null) {
  const world = createDemoApi(() => {}, "verify")
  window.history.replaceState(null, "", `/#/task/${DEMO_TASK_ID}/01-plan.md`)
  const view = rtl.render(
    <App
      api={{ ...world.api, task: async (id) => ({ ...(await world.api.task(id)), branch }) }}
      look={world.look}
      runAdapter={world.runs}
      events={false}
    />,
  )
  return view
}

async function openFiles(view: ReturnType<typeof open>) {
  const tab = await view.findByRole("tab", { name: /^Files/ })
  rtl.fireEvent.click(tab)
  return view.findByTestId("files-tab")
}

test("all three viewed steps retain Changes through Files without duplicating it in the header", async () => {
  const view = open("main")
  await openFiles(view)
  const nav = view.getByRole("navigation", { name: "The task’s steps" })
  for (const step of ["Plan", "Implement", "Verify"]) {
    rtl.fireEvent.click(rtl.within(nav).getByRole("button", { name: new RegExp(`^${step}`) }))
    await rtl.waitFor(() => {
      expect(nav.querySelector('[aria-current="step"]')?.textContent).toContain(step)
      expect(view.queryByTestId("task-branch")).toBeNull()
      expect(view.getByTestId("card-branch").textContent).toBe("main")
      expect(view.getByTestId("changes-line").tagName).toBe("BUTTON")
      expect(view.queryByRole("combobox", { name: "Level" })).toBeNull()
      expect(view.getByTestId("interaction-agent-chip")).not.toBeNull()
      expect(view.queryByTestId("step-page")).not.toBeNull()
    })
  }
})

test("an unknown branch is not replaced with a guessed default", async () => {
  const view = open(null)
  await openFiles(view)
  expect(view.queryByTestId("task-branch")).toBeNull()
  expect(view.queryByTestId("card-branch")).toBeNull()
  expect(view.getByText("No branch yet")).not.toBeNull()
})

test("the task's rare actions stand in More, each once, and none of them in the row", async () => {
  const view = open("main")
  const head = rtl.within(await view.findByTestId("task-head"))
  for (const name of [/^Copy branch name/, "Show task folder", "Archive", "Delete…"])
    expect(head.queryByRole("button", { name })).toBeNull()
  rtl.fireEvent.click(head.getByRole("button", { name: "More" }))
  const menu = rtl.within(await rtl.screen.findByRole("menu"))
  for (const name of [
    /^Copy branch name/,
    "Show task folder",
    /^What it cost/,
    "Archive",
    "Delete…",
  ])
    expect(menu.getAllByRole("menuitem", { name })).toHaveLength(1)
  expect(menu.queryByRole("menuitem", { name: "Change task role" })).toBeNull()
})
