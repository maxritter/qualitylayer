import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { FactoriesIntro } = await import("../../src/ui/factory/FactoriesIntro.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

function mount() {
  const seen: string[] = []
  const view = rtl.render(
    <FactoriesIntro onSeen={() => seen.push("seen")} onLook={() => seen.push("look")} />,
  )
  return { view, seen }
}

test("it says first that nothing changes, then what the other factories are for", () => {
  const { view } = mount()
  const words = view.getByTestId("factories-intro").textContent ?? ""
  expect(words).toContain("Your work goes on as before, on Standard, with the settings you had.")
  for (const name of ["Bugfix", "Security hardening", "Pull request review", "Your own"])
    expect(words).toContain(name)
})

test("it links to the announcement of version 16", () => {
  const link = mount().view.getByRole("link", { name: "The story of version 16" })
  expect(link.getAttribute("href")).toBe("https://qualitylayer.dev/blog/software-factories-as-code")
})

test("Not now puts it away for good; See the factories also opens them", () => {
  const first = mount()
  rtl.fireEvent.click(first.view.getByRole("button", { name: "Not now" }))
  expect(first.seen).toEqual(["seen"])
  rtl.cleanup()
  const second = mount()
  rtl.fireEvent.click(second.view.getByRole("button", { name: "See the factories" }))
  expect(second.seen).toEqual(["seen", "look"])
})
