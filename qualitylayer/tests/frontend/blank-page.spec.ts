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

test("in Light only the page whose script stopped is reported", async ({ page }) => {
  await frames(page, "light", ["scriptGivesUp", "hiddenInDark", "ordinary", "drawsLate"])
  await expect(said(page, "scriptGivesUp")).toHaveText("This page shows nothing")
  for (const name of ["hiddenInDark", "ordinary", "drawsLate"]) {
    await expect(heading(page, name)).toBeVisible()
    await expect(said(page, name)).toHaveCount(0)
  }
})
