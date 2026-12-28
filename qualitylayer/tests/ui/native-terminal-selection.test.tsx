import { afterAll, afterEach, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ViewSwitch } = await import("../../src/ui/agent-window/conversation/ViewSwitch.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const driver = readFileSync(
  join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
  "utf8",
)
const selection = driver.match(/function Select-TerminalView \{[\s\S]*?\n}/)?.[0] ?? ""
const expression = selection.match(/\$controlExpression='([^\n]+)'/)?.[1] ?? ""

function selected() {
  return runInNewContext(expression, {
    document,
    getComputedStyle: (element: HTMLElement) => ({
      visibility: element.style.visibility || "visible",
      display: element.style.display || "inline-flex",
    }),
  })
}

function renderView(tabs: boolean, terminal = false, available = true) {
  const view = rtl.render(
    <ViewSwitch
      tabs={tabs}
      value={terminal ? "terminal" : "conversation"}
      onChange={() => {}}
      conversationAvailable
      terminalAvailable={available}
    />,
  )
  for (const button of view.container.querySelectorAll("button"))
    button.getBoundingClientRect = () => ({ width: 80, height: 28 }) as DOMRect
  return view
}

for (const tabs of [true, false]) {
  const name = tabs ? "task sidebar tabs" : "standalone header radios"
  test(`Windows native driver reads ${name} from the real ViewSwitch`, () => {
    renderView(tabs)
    expect(selected()).toMatchObject({ selected: false })
    rtl.cleanup()
    renderView(tabs, true)
    expect(selected()).toMatchObject({ selected: true })
  })
}

test("Windows native driver rejects disabled, hidden and ambiguous view controls", () => {
  renderView(true, true, false)
  expect(selected()).toBeNull()
  rtl.cleanup()
  const view = renderView(true, true)
  const terminal = view.getByRole("tab", { name: "Terminal" })
  terminal.style.visibility = "hidden"
  expect(selected()).toBeNull()
  terminal.style.visibility = "visible"
  renderView(false, true)
  expect(selected()).toBeNull()
})

test("Windows native splitter navigation starts from the unique Terminal tab", () => {
  const focus = driver.match(
    /\$readiness\.stage='sidebar-splitter-focus'\s+Click-Selector '([^'\n]+)'\s+Wait-JS '([^'\n]+)'/,
  )
  expect(focus).not.toBeNull()
  const view = renderView(true, true)
  const controls = document.querySelectorAll(focus?.[1] ?? "invalid-probe-selector")
  expect(controls.length).toBe(1)
  const terminal = view.getByRole("tab", { name: "Terminal" })
  expect(controls[0] === terminal).toBe(true)
  view.getByRole("tab", { name: CONVERSATION_TAB }).focus()
  expect(runInNewContext(focus?.[2] ?? "false", { document })).toBe(false)
  terminal.focus()
  expect(runInNewContext(focus?.[2] ?? "false", { document })).toBe(true)
})
