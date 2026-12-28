// What a stop's page offers in the task's ⋯ menu, also while it is edited: what opens something beside the
// page ends Edit first, and opens nothing where Edit could not end.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { PageEditor } from "../../src/ui/artifact/edit/use-page-editor.ts"
import type { DrawnPageHandle } from "../../src/ui/steps/stop/DrawnPage.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { BarTools } = await import("../../src/ui/shell/bar-slots.tsx")
const { PageActions } = await import("../../src/ui/steps/stop/PageActions.tsx")
const { loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const nothing = () => {}
type Given = { on: boolean; rest?: () => Promise<boolean>; back?: () => void }
function shown({ on, rest = async () => true, back }: Given) {
  const editor = {
    ...{ on, rest, changes: 0, canUndo: false, canRedo: false, finishing: false },
    ...{ undo: nothing, redo: nothing, cancel: nothing, start: nothing, done: rest },
  } as unknown as PageEditor
  const opened = { compare: mock(nothing), variations: mock(nothing), source: mock(nothing) }
  const page = (variations: number) => (
    <TaskBars>
      <BarTools>
        <PageActions
          file="artifacts/page-plan.html"
          drawn={{ editor } as unknown as DrawnPageHandle}
          outline={[]}
          tools={{ copy: null, share: null }}
          beside={{ ...opened, back }}
          variations={variations}
          comments={0}
          kept={0}
          sends="now"
        />
      </BarTools>
    </TaskBars>
  )
  const view = rtl.render(page(0))
  return { view, opened, vary: (count: number) => view.rerender(page(count)) }
}
type Shown = ReturnType<typeof shown>

async function rows({ view }: Shown) {
  rtl.fireEvent.click(view.getByRole("button", { name: "More" }))
  return rtl.screen.findByRole("menu")
}
async function pick(at: Shown, row: string) {
  await rows(at)
  await rtl.act(async () => void rtl.fireEvent.click(rtl.screen.getByTestId(row)))
}

test("the menu holds the same rows while the page is edited as before", async () => {
  for (const on of [false, true]) {
    const menu = await rows(shown({ on }))
    for (const row of ["stop-compare-open", "stop-variations-open", "stop-source-open"])
      expect(menu.querySelector(`[data-testid=${row}]`), `${row}, editing: ${on}`).not.toBeNull()
    rtl.cleanup()
  }
})

test("the variations a page has stay reachable while it is edited, where their button is not", async () => {
  const at = shown({ on: true })
  at.vary(2)
  await rows(at)
  expect(rtl.screen.getByTestId("stop-variations-open").textContent).toBe("Variations2")
})

test("while the variations stand in the page's place, the way back stands in the row", async () => {
  const back = mock(nothing)
  const { view } = shown({ on: false, back })
  expect(view.queryByTestId("stop-edit")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Back to the page" }))
  expect(back).toHaveBeenCalledTimes(1)
})

test("what opens beside the page ends Edit first, and stays shut where Edit could not end", async () => {
  const rest = mock(async () => true)
  const ends = shown({ on: true, rest })
  await pick(ends, "stop-source-open")
  expect(rest).toHaveBeenCalledTimes(1)
  expect(ends.opened.source).toHaveBeenCalledTimes(1)
  rtl.cleanup()

  const stays = shown({ on: true, rest: async () => false })
  await pick(stays, "stop-variations-open")
  expect(stays.opened.variations).not.toHaveBeenCalled()
  rtl.cleanup()

  const still = shown({ on: false, rest })
  await pick(still, "stop-source-open")
  expect(rest).toHaveBeenCalledTimes(1)
  expect(still.opened.source).toHaveBeenCalledTimes(1)
})
