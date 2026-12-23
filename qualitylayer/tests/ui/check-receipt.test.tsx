// Which code the project's checks ran on, beside the code that is here now and the code of the result.

import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { CheckReceipt } = await import("../../src/ui/steps/progress/CheckReceipt.tsx")
afterEach(rtl.cleanup)
afterAll(() => unmountDom(rtl))

const checked = { head: "a41c9e2f00", branch: "feat/usage" }
const receipt = (patch: object = {}) => ({
  at: 1,
  commands: [{ command: "npm test", outcome: "passed" as const, exit: 0 }],
  checked,
  checkout: { ...checked, head: "a41c9e2" },
  candidate: { head: "a41c9e2f00" },
  ...patch,
})
const read = (patch?: object) => {
  const shown = rtl.render(<CheckReceipt receipt={receipt(patch)} />)
  const rows = [...shown.container.querySelectorAll("dl > div")].map((row) => row.textContent)
  return { rows, elsewhere: shown.container.textContent?.includes("ran on another version") }
}

test("the receipt names the checked commit, the checkout and the result's own", () => {
  expect(read()).toEqual({
    rows: ["Checkeda41c9e2feat/usage", "Checked out nowa41c9e2feat/usage", "In the resulta41c9e2"],
    elsewhere: false,
  })
})

test("another checkout, branch or result says that the checks ran on another version", () => {
  for (const patch of [
    { checkout: { head: "b721ed9" } },
    { checkout: { ...checked, branch: "main" } },
    { candidate: { head: "8bf37e4" } },
  ]) {
    expect(read(patch).elsewhere).toBe(true)
    rtl.cleanup()
  }
  expect(read({ checked: undefined }).elsewhere).toBe(false)
})
