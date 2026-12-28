import { expect, geometry, skipTour, test } from "./fixtures.ts"

/** Each page and the rows of its header: the Board has views, so its tabs stand in a second row. */
const PAGES = { Board: { route: "board", rows: 2 }, Artifacts: { route: "artifacts", rows: 1 } }

test("the top-level pages share one header: title and controls stand in the same places, tabs only under a page with views", async ({
  page,
}) => {
  await skipTour(page)
  for (const width of [1280, 1728]) {
    await page.setViewportSize({ width, height: 900 })
    const heads: unknown[] = []
    for (const [title, { route, rows }] of Object.entries(PAGES)) {
      await page.goto(`/app-demo/#/${route}`)
      const head = page.locator(".pg-head")
      await expect(head.getByRole("heading", { level: 1, name: title })).toBeVisible()
      await expect(head.getByRole("combobox", { name: "Project" })).toHaveText("All projects")
      await expect(head.locator(".pg-row")).toHaveCount(rows)
      await expect(head.locator(".pg-tabs")).toHaveCount(rows - 1)
      heads.push(
        await head.evaluate((node) => {
          const box = (selector: string) => {
            const found = node.querySelector(selector)
            if (!found) throw new Error(`no ${selector} in the page header`)
            return found.getBoundingClientRect()
          }
          const [row, title, find, main] = [
            box(".pg-row"),
            box("h1"),
            box(".pg-find"),
            box(".q-btn.primary"),
          ]
          return {
            row: [row.top, row.height],
            title: [title.left, title.top, title.height],
            search: [find.top, find.height],
            main: [main.right, main.top, main.height],
          }
        }),
      )
      await geometry(page)
    }
    expect(heads[1], `${width} px`).toEqual(heads[0])
  }
})
