// About's issue row keeps both sentences: what opening the link sends to GitHub, and that every issue is read with no promise when or whether it ships.
import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { About } = await import("../../src/ui/settings/About.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("About's issue row says every issue is read, with no promise when or whether it ships", async () => {
  const updates = {
    info: {
      current: "16.0.0",
      available: null,
      notes: null,
      downloaded: false,
      checkedAt: Date.now(),
      state: "idle",
      later: false,
      managed: true,
    },
    line: null,
    sheet: null,
    restart: () => {},
    check: () => {},
    checking: false,
    checkStalled: false,
    openSheet: () => {},
  }
  const api = {
    releases: async () => [],
    feedbackPreview: async () => ({
      app: "16.0.0",
      cli: "16.0.0",
      os: "macOS 27.0",
      arch: "arm64",
    }),
  }
  const view = rtl.render(
    <About
      api={api as never}
      advisories="online"
      updates={updates as never}
      channel="stable"
      onChannel={() => {}}
    />,
  )
  await rtl.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
  const help = view.getByTestId("about-help").textContent ?? ""
  expect(help).toContain("Something wrong or a wish?")
  expect(help).toMatch(/no promise when or whether it ships/)
})
