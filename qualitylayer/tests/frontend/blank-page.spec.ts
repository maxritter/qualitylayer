import { resolve } from "node:path"
import type { Page } from "@playwright/test"
import { withBridge } from "../../src/server/artifact-bridge.ts"
import { FERRY } from "../fixtures/ferry-pages.ts"
import { expect, test } from "./fixtures.ts"

/** The pages in the App's own frames, side by side, in one theme. */
async function frames(page: Page, theme: "light" | "dark", names: (keyof typeof FERRY)[]) {
  await page.goto("/app-demo/")
  await expect(page.getByTestId("home")).toBeVisible()
  const entry = await (await page.request.get("/qualitylayer-cockpit-demo.tsx")).text()
  const react = entry.match(/from\s*["']([^"']*\/react\.js[^"']*)["']/)?.[1]
  const dom = entry.match(/from\s*["']([^"']*react-dom_client[^"']*)["']/)?.[1]
  if (!react || !dom) throw new Error("Source React modules unavailable")
  const source = `/@fs/${resolve(import.meta.dirname, "../../src/ui/artifact/ArtifactPageFrame.tsx")}`
  const pages = names.map((name) => ({ name, html: withBridge(FERRY[name]) }))
  await page.evaluate(
    async ({ react, dom, source, theme, pages }) => {
      const React = (await import(/* @vite-ignore */ react)).default
      const domModule = await import(/* @vite-ignore */ dom)
      const createRoot = domModule.createRoot ?? domModule.default.createRoot
      const { ArtifactPageFrame } = await import(/* @vite-ignore */ source)
      const host = document.createElement("main")
      document.body.replaceChildren(host)
      const at = { position: "relative", width: 480, height: 320 }
      createRoot(host).render(
        pages.map(({ name, html }) =>
          React.createElement(
            "section",
            { key: name, "aria-label": name, style: at },
            React.createElement(ArtifactPageFrame, {
              html,
              theme,
              title: name,
              width: 480,
              height: 320,
              scale: 1,
              blank: "card",
            }),
          ),
        ),
      )
    },
    { react, dom, source, theme, pages },
  )
}

const said = (page: Page, name: string) =>
  page.getByRole("region", { name }).getByRole("alert").getByRole("heading")
const heading = (page: Page, name: string) =>
  page.frameLocator(`iframe[title="${name}"]`).getByRole("heading", { name: "Ferry timetable" })

test("a page that shows nothing says so in the App, and shows again where it can", async ({
  page,
}) => {
  await frames(page, "dark", ["hiddenInDark", "scriptGivesUp", "darkPictures", "drawsLate"])
  await expect(said(page, "hiddenInDark")).toHaveText("This page shows nothing in Dark")
  await expect(said(page, "scriptGivesUp")).toHaveText("This page shows nothing")
  // Judged after the same wait, these two show: the root keeps its box, and a late page is given time.
  for (const name of ["darkPictures", "drawsLate"]) {
    await expect(heading(page, name)).toBeVisible()
    await expect(said(page, name)).toHaveCount(0)
  }
  await page.getByRole("button", { name: "Show it in Light" }).click()
  await expect(said(page, "hiddenInDark")).toHaveCount(0)
  await expect(heading(page, "hiddenInDark")).toBeVisible()
})

test("a page sized by its window ends in the App, however long a tall one takes to draw", async ({
  page,
}) => {
  const steps = (css: string, script = "") =>
    withBridge(
      `<!doctype html><html lang="en"><head><title>Story</title><style>body{margin:0}${css}</style></head><body>${"<p>Step</p>".repeat(6)}<script>${script}</script></body></html>`,
    )
  const size =
    "document.querySelectorAll('p').forEach((p) => { p.style.height = innerHeight * 0.78 + 'px' })"
  const pages = [
    steps("p{min-height:78vh}"),
    steps("", `const size = () => ${size}; size(); addEventListener("resize", size)`),
  ]
  await page.goto("/app-demo/")
  await expect(page.getByTestId("home")).toBeVisible()
  // As the viewer does it: the frame gets the height the page tells, here later than a page settles.
  await page.evaluate((pages) => {
    document.body.replaceChildren(
      ...pages.map((html) => {
        const frame = document.createElement("iframe")
        frame.sandbox.add("allow-scripts")
        frame.style.cssText = "display:block;width:900px;height:800px"
        frame.srcdoc = html
        addEventListener("message", ({ source, data }) => {
          if (source !== frame.contentWindow || data?.kind !== "layout") return
          frame.dataset.told = `${frame.dataset.told ?? ""} ${data.size.height}`.trim()
          const height = Math.min(200_000, data.size.height)
          setTimeout(() => {
            frame.style.height = `${height}px`
          }, 1_600)
        })
        return frame
      }),
    )
  }, pages)
  const told = (at: number) => page.locator("iframe").nth(at)
  // The page in heights of an ordinary window; one its script sizes keeps that window and scrolls in it.
  await expect(told(0)).toHaveAttribute("data-told", / 3\d{3}$/, { timeout: 30_000 })
  await expect(told(1)).toHaveAttribute("data-told", / 800$/, { timeout: 30_000 })
})
