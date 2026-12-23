// The Project checks row names a checked commit that is not the checkout's only on the person's
// review. While the agents work, Verify runs the checks again on the finished tree before it turns to
// the person (v16 task, 21 Dec: "Checked dev (e7beb56). Current checkout dev (2f22f4a)" sat on the
// agents' status page). The fold keeps both revisions either way.
import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { CheckEvidence } = await import("../../src/ui/steps/verify/CheckEvidence.tsx")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

const receipt = {
  at: 1,
  commands: [{ command: "bun test", outcome: "passed" as const, exit: 0 }],
  checked: { head: "e7beb569c619", branch: "dev" },
  checkout: { head: "2f22f4a8f4f4", branch: "dev" },
}

test("the agents' page keeps an older checked commit in the fold", () => {
  const view = rtl.render(<CheckEvidence receipt={receipt} drift={false} />)
  expect(view.container.querySelector(".vb-revision")).toBeNull()
  expect(view.container.querySelector("dl")?.textContent).toContain("Current checkout")
  expect(view.container.querySelector("dl")?.textContent).toContain("e7beb56")
})

test("the person's review names it on the row", () => {
  const view = rtl.render(<CheckEvidence receipt={receipt} drift />)
  expect(view.container.querySelector(".vb-revision")?.textContent).toBe(
    "Checked dev (e7beb56). Current checkout dev (2f22f4a).",
  )
})
