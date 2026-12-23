import { expect, geometry, skipTour, test } from "./fixtures.ts"

const PAGES = { Board: "board", Artifacts: "artifacts" }

test("the top-level pages share one header: title, controls and tabs stand in the same places", async ({
  page,
}) => {
  await skipTour(page)
  for (const width of [1280, 1728]) {
    await page.setViewportSize({ width, height: 900 })
    const heads: unknown[] = []
    for (const [title, route] of Object.entries(PAGES)) {
      await page.goto(`/app-demo/#/${route}`)
      const head = page.locator(".pg-head")
      await expect(head.getByRole("heading", { level: 1, name: title })).toBeVisible()
      await expect(head.getByRole("combobox", { name: "Project" })).toHaveText("All projects")
      heads.push(
        await head.evaluate((node) => {
          const box = (selector: string) => {
            const found = node.querySelector(selector)
            if (!found) throw new Error(`no ${selector} in the page header`)
            return found.getBoundingClientRect()
          }
          const [title, find, main, tab] = [
            box("h1"),
            box(".pg-find"),
            box(".q-btn.primary"),
            box(".pg-tab"),
          ]
          return {
            height: node.getBoundingClientRect().height,
            title: [title.left, title.top, title.height],
            search: [find.top, find.height],
            main: [main.right, main.top, main.height],
            tabs: [tab.left, tab.top, tab.height],
          }
        }),
      )
      await geometry(page)
    }
    expect(heads[1], `${width} px`).toEqual(heads[0])
  }
})
