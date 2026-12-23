// About names the open factory catalogue, who built QualityLayer, how to open an issue and what leaves
// this computer, and never calls QualityLayer itself open source (App Model: settings-about).

import { afterAll, afterEach, expect, test } from "bun:test"
import type { UpdateInfo } from "../../src/ui/api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { About } = await import("../../src/ui/settings/About.tsx")

type Api = import("../../src/ui/api.ts").Api
type Updates = import("../../src/ui/Updates.tsx").Updates

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const settle = () => rtl.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

const info: UpdateInfo = {
  current: "16.0.0",
  available: null,
  notes: null,
  downloaded: false,
  checkedAt: Date.now(),
  state: "idle",
  later: false,
  managed: true,
}
const updates: Updates = {
  info,
  line: null,
  sheet: null,
  restart: () => {},
  check: () => {},
  checking: false,
  checkStalled: false,
  openSheet: () => {},
}

test("About names the open catalogue, who built QualityLayer, how to open an issue and what leaves", async () => {
  const view = rtl.render(
    <About
      advisories="online"
      api={
        {
          releases: async () => [],
          feedbackPreview: async () => ({
            app: "16.0.0",
            cli: "16.0.0",
            os: "macOS 27.0",
            arch: "arm64",
          }),
        } as unknown as Api
      }
      updates={updates}
      channel="stable"
      onChannel={() => {}}
    />,
  )
  await settle()
  const source = view.getByTestId("about-source")
  expect(source.textContent).toContain("Open factories")
  expect(source.textContent).toContain("Apache-2.0")
  expect(source.textContent).toContain("Built by Max Ritter")
  expect(view.container.textContent).not.toMatch(/free for everyone|fair source/i)
  expect(view.getByRole("link", { name: "About Max" }).getAttribute("href")).toBe(
    "https://maxritter.net",
  )
  expect(view.getByRole("link", { name: "Open catalogue" }).getAttribute("href")).toBe(
    "https://github.com/maxritter/qualitylayer/tree/main/factory",
  )

  const issue = new URL(view.getByTestId("about-open-issue").getAttribute("href") ?? "")
  expect(`${issue.origin}${issue.pathname}`).toBe(
    "https://github.com/maxritter/qualitylayer/issues/new",
  )
  expect(issue.searchParams.get("body")).toContain("QualityLayer 16.0.0 · macOS 27.0")
  expect(view.getByText("Something wrong or a wish?")).toBeTruthy()
  // The details travel in the address, so they reach GitHub when the link opens, not on submit.
  const help = view.getByTestId("about-help").textContent ?? ""
  expect(help).toContain(
    "opening it sends GitHub your App, OS and agent versions, the page and the error count",
  )

  const leaves = view.getByTestId("privacy-disclosure")
  for (const row of ["Licence check", "Update checks", "Issues you open", "Usage events"])
    expect(leaves.textContent).toContain(row)
  expect(leaves.textContent).toContain(
    "To GitHub, in the link: App, OS and agent versions, the page, the error count and what you write.",
  )
  expect(leaves.textContent).toContain("When you open the link")
  expect(leaves.textContent).not.toContain("Only what you write")
})
