// The + menu: the sidebar's + and the compact top bar's New open a small menu, Task (Feature or bug
// fix), Chat (Free-form, no steps) and Review (Current branch or pull request), each opening the New task
// card, and Open shared (Link or HTML file) with its dialog. No keyboard shortcut; the arrows, Enter and
// Esc work as in any menu and Esc returns focus to the +.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { NewPick } from "../../src/ui/sidebar/NewMenu.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { NewMenu } = await import("../../src/ui/sidebar/NewMenu.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const open = () => {
  const onPick = mock((_anchor: HTMLElement, _kind: NewPick) => {})
  const view = rtl.render(<NewMenu onPick={onPick} />)
  return { view, onPick, button: view.getByRole("button", { name: "New" }) }
}

test("the + labels the New menu, with the tooltip New and no shortcut", () => {
  const { button } = open()
  expect(button.textContent).toBe("New")
  expect(button.getAttribute("title")).toBe("New")
  expect(button.getAttribute("data-testid")).toBe("new-task-button")
  expect(button.hasAttribute("data-new-task-toggle")).toBe(true)
  expect(button.getAttribute("aria-haspopup")).toBe("menu")
  expect(button.getAttribute("aria-keyshortcuts")).toBeNull()
})

test("the menu names Task, Chat, Review and Open shared, each with its one-line subtitle", async () => {
  const { view, button } = open()
  expect(view.queryByRole("menu")).toBeNull()
  rtl.fireEvent.click(button)
  const items = await view.findAllByRole("menuitem")
  expect(items.map((item) => item.textContent)).toEqual([
    "TaskFeature or bug fix",
    "ChatFree-form, no steps",
    "ReviewCurrent branch or pull request",
    "Open sharedLink or HTML file",
  ])
  expect(items[3]?.getAttribute("data-kind")).toBe("shared")
  expect(items[0]?.getAttribute("data-kind")).toBe("task")
  expect(items[1]?.getAttribute("data-kind")).toBe("chat")
  expect(items[2]?.getAttribute("data-kind")).toBe("review")
  // Task is a list-checks mark on the accent tile; Chat a message-square mark on a neutral one.
  expect(items[0]?.querySelector(".ses-new-tile svg.lucide-list-checks")).not.toBeNull()
  expect(items[1]?.querySelector(".ses-new-tile svg.lucide-message-square")).not.toBeNull()
  expect(items[2]?.querySelector(".ses-new-tile svg.lucide-scan-eye")).not.toBeNull()
})

test("Review and Open shared hand the + on with their kind", async () => {
  const { view, onPick, button } = open()
  rtl.fireEvent.click(button)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: /Review/ }))
  expect(onPick).toHaveBeenLastCalledWith(button, "review")
  await rtl.waitFor(() => expect(view.queryByRole("menu")).toBeNull())
  rtl.fireEvent.click(button)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: /Open shared/ }))
  expect(onPick).toHaveBeenLastCalledWith(button, "shared")
})

test("Task and Chat each hand the + to the card with their kind, and close the menu", async () => {
  const { view, onPick, button } = open()
  rtl.fireEvent.click(button)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: /Task/ }))
  expect(onPick).toHaveBeenLastCalledWith(button, "task")
  await rtl.waitFor(() => expect(view.queryByRole("menu")).toBeNull())
  rtl.fireEvent.click(button)
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: /Chat/ }))
  expect(onPick).toHaveBeenLastCalledWith(button, "chat")
  expect(onPick).toHaveBeenCalledTimes(2)
})

test("the arrows move, Enter picks and Esc closes with focus back on the +", async () => {
  const { view, onPick, button } = open()
  button.focus()
  rtl.fireEvent.keyDown(button, { key: "ArrowDown" })
  const items = await view.findAllByRole("menuitem")
  await rtl.waitFor(() => expect(document.activeElement).toBe(items[0] as HTMLElement))
  rtl.fireEvent.keyDown(items[0] as HTMLElement, { key: "ArrowDown" })
  await rtl.waitFor(() => expect(document.activeElement).toBe(items[1] as HTMLElement))
  rtl.fireEvent.keyDown(items[1] as HTMLElement, { key: "Escape" })
  await rtl.waitFor(() => expect(view.queryByRole("menu")).toBeNull())
  await rtl.waitFor(() => expect(document.activeElement).toBe(button))
  expect(onPick).not.toHaveBeenCalled()
  rtl.fireEvent.keyDown(button, { key: "ArrowDown" })
  const again = await view.findAllByRole("menuitem")
  rtl.fireEvent.keyDown(again[0] as HTMLElement, { key: "Enter" })
  expect(onPick).toHaveBeenCalledWith(button, "task")
})

test("while the card is open the + is marked, and says expanded only with its menu open", async () => {
  const view = rtl.render(<NewMenu onPick={() => {}} cardOpen />)
  const button = view.getByRole("button", { name: "New" })
  expect(button.hasAttribute("data-card-open")).toBe(true)
  expect(button.getAttribute("aria-expanded")).toBe("false")
  rtl.fireEvent.click(button)
  await view.findByRole("menu")
  expect(button.getAttribute("aria-expanded")).toBe("true")
})
