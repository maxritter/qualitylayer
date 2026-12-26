import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { layOutScroll } from "../helpers/scroll-layout.ts"

const rtl: Rtl = await mountDom()
const { LaunchPrompt } = await import("../../src/ui/run/LaunchPrompt.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("the exact multiline prompt stays selectable in a named keyboard scroll region", () => {
  using _ = layOutScroll(".q-launch-prompt-body", { content: 400, shown: 200 })
  const prompt = "Read the approved Plan.\nKeep the quoted path: /project/my file.txt"
  const view = rtl.render(<LaunchPrompt prompt={prompt} />)
  const text = view.getByRole("region", { name: "Prompt for your agent" })
  expect(text.tabIndex).toBe(0)
  expect(text.textContent).toBe(prompt)
  text.focus()
  expect(document.activeElement).toBe(text)
})

test("an empty or preparing prompt cannot invoke Copy; the ready prompt can", () => {
  const copy = mock(() => {})
  const view = rtl.render(<LaunchPrompt prompt="Not ready" empty onCopy={copy} />)
  const button = () => view.getByRole("button", { name: "Copy this prompt" }) as HTMLButtonElement
  button().click()
  expect(copy).not.toHaveBeenCalled()
  view.rerender(<LaunchPrompt prompt="Ready" copying onCopy={copy} />)
  button().click()
  expect(copy).not.toHaveBeenCalled()
  view.rerender(<LaunchPrompt prompt="Ready" onCopy={copy} />)
  button().click()
  expect(copy).toHaveBeenCalledTimes(1)
})
