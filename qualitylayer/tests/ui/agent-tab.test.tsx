import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { AgentTabLinks, ShellBar } = await import("../../src/ui/run/AgentTab.tsx")
const { AgentTabMenu } = await import("../../src/ui/run/AgentTabMenu.tsx")
const { ViewSwitch } = await import("../../src/ui/agent-window/conversation/ViewSwitch.tsx")
const { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } = await import(
  "../../src/ui/components/ui/dropdown-menu.tsx"
)
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("a ready outside workflow menu offers the terminal without takeover or a new setup prompt", async () => {
  const view = rtl.render(
    <DropdownMenu open>
      <DropdownMenuTrigger>Agent controls</DropdownMenuTrigger>
      <DropdownMenuContent>
        <AgentTabMenu
          mode="agent"
          live={false}
          shellLive={false}
          canClose
          onShell={mock()}
          onBack={mock()}
          onClose={mock()}
          onOutside={mock()}
          onContinueHere={mock()}
          approvalReady
        />
      </DropdownMenuContent>
    </DropdownMenu>,
  )
  expect(await view.findByRole("menuitem", { name: "Open a plain terminal" })).toBeTruthy()
  expect(view.queryByRole("menuitem", { name: "Continue it here" })).toBeNull()
  expect(view.queryByRole("menuitem", { name: /Run it in my own agent/ })).toBeNull()
})

test("the launch card's other ways to work are two quiet actions, never a mode switch", () => {
  const open = mock(() => {})
  const outside = mock(() => {})
  const view = rtl.render(<AgentTabLinks terminal={{ live: false, open }} onOutside={outside} />)
  const group = view.getByRole("group", { name: "Other ways to work" })
  expect([...group.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
    "Open a plain terminal",
    "Run it in my own agent",
  ])
  expect(group.querySelectorAll("svg")).toHaveLength(2)
  expect(view.queryByRole("button", { name: "Hand off" })).toBeNull()
  expect(view.queryByRole("button", { name: "Run here" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Open a plain terminal" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Run it in my own agent" }))
  expect(open).toHaveBeenCalledTimes(1)
  expect(outside).toHaveBeenCalledTimes(1)
})

test("a plain terminal still running is one click away from the launch card", () => {
  const open = mock(() => {})
  const view = rtl.render(<AgentTabLinks terminal={{ live: true, open }} onOutside={() => {}} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "Return to the plain terminal" }))
  expect(open).toHaveBeenCalledTimes(1)
})

test("without a terminal the card offers only running outside QualityLayer", () => {
  const view = rtl.render(<AgentTabLinks onOutside={() => {}} />)
  expect(view.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "Run it in my own agent",
  ])
})

test("the plain terminal's bar names its folder and leads back to the agent in one click", () => {
  const back = mock(() => {})
  const folder = "/Users/example/Projects/billing"
  const view = rtl.render(<ShellBar folder={folder} onBack={back} />)
  const bar = view.getByRole("toolbar", { name: "Plain terminal" })
  expect(bar.textContent).toContain("Plain terminal")
  expect(view.getByTitle(folder).textContent).toBe(folder)
  rtl.fireEvent.click(view.getByRole("button", { name: "Back to the agent" }))
  expect(back).toHaveBeenCalledTimes(1)
})

test("before the shell reports its folder the bar still leads back", () => {
  const view = rtl.render(<ShellBar onBack={() => {}} />)
  expect(view.getByRole("button", { name: "Back to the agent" })).toBeTruthy()
  expect(view.container.querySelector("code")).toBeNull()
})

test("a plain terminal keeps the tab row and turns Conversation and Terminal off only while it shows", () => {
  const onChange = mock()
  const row = (active: boolean) => (
    <div role="tablist">
      <ViewSwitch
        tabs
        value="terminal"
        onChange={onChange}
        conversationAvailable={false}
        plainShell
        active={active}
      />
    </div>
  )
  const view = rtl.render(row(true))
  const tab = (name: string | RegExp) => view.getByRole("tab", { name })
  expect(tab("Terminal").getAttribute("aria-disabled")).toBe("true")
  expect(tab("Terminal").getAttribute("aria-selected")).toBe("true")
  expect(tab(CONVERSATION_TAB).getAttribute("aria-disabled")).toBe("true")
  rtl.fireEvent.click(tab("Terminal"))
  expect(onChange).not.toHaveBeenCalled()
  // From Files or Feedback the Terminal tab leads back to the shell.
  view.rerender(row(false))
  expect(tab("Terminal").getAttribute("aria-disabled")).toBeNull()
  rtl.fireEvent.click(tab("Terminal"))
  expect(onChange).toHaveBeenCalledTimes(1)
})
