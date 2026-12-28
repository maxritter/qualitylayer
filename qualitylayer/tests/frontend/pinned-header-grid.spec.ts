import { expect, geometry, test } from "./fixtures.ts"

test("a focused sidebar hint does not intercept the Plan approval menu", async ({ page }) => {
  await page.goto("/app-demo/?moment=plan-approve&story&run=plan-ready#/task/demo")
  await expect(page.getByTestId("right-sidebar")).toBeVisible()
  await page.keyboard.press("Escape")
  const toggle = page.getByTestId("sidebar-button")
  await expect(toggle).toBeFocused()
  // Its hint is the browser's own title, which lies over nothing.
  await expect(toggle).toHaveAttribute("title", /Show the agent and files/)
  await expect(page.getByRole("tooltip")).toHaveCount(0)
  const options = page.getByRole("button", { name: "Other ways to build", exact: true })
  const box = await options.boundingBox()
  if (box === null) throw new Error("the approval menu has no bounds")
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.getByRole("menu")).toBeVisible()
  await expect(page.getByRole("menu")).toContainText("Choose where to build")
})

// The task's two rows stand still while a long document scrolls under them.
// The page grid places its parts in order, so a row that goes away once let the document slide into
// the sidebar's narrow column and the sidebar drop below it.
test("a scrolled page keeps its two rows, the document and the sidebar in their columns", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 0) < 900, "the sidebar is a sheet on a narrow window")
  await page.goto("/app-demo/?moment=plan-approve#/task/demo")
  await expect(page.getByTestId("task-view")).toBeVisible()
  const main = page.locator("[data-testid=task-view] > main")
  const side = page.getByTestId("right-sidebar")
  if (!(await side.isVisible())) await page.getByTestId("sidebar-button").click()
  await expect(side).toBeVisible()
  const rows = () =>
    Promise.all(["task-head", "task-steps"].map((id) => page.getByTestId(id).boundingBox()))
  const before = { main: await main.boundingBox(), side: await side.boundingBox() }
  const rowsBefore = await rows()

  // The page drawn for the Plan is a frame at its full length: the wheel over it scrolls the document.
  const frame = page.getByTestId("artifact-page-frame")
  await expect.poll(async () => (await frame.boundingBox())?.height ?? 0).toBeGreaterThan(1500)
  const box = await main.boundingBox()
  if (box === null) throw new Error("no page to scroll")
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 900)
  await expect
    .poll(() => page.getByTestId("task-scroll").evaluate((el) => el.scrollTop))
    .toBeGreaterThan(200)
  expect(await rows()).toEqual(rowsBefore)

  const after = { main: await main.boundingBox(), side: await side.boundingBox() }
  for (const at of [before, after]) {
    if (at.main === null || at.side === null) throw new Error("the page lost a column")
    expect(at.main.x + at.main.width).toBeLessThanOrEqual(at.side.x + 1)
    // The sidebar starts at the top of the document or beside the rows above it, so the document begins at
    // or below the sidebar's top; a sidebar that dropped under the document would start below it.
    expect(at.side.y).toBeLessThanOrEqual(at.main.y + 1)
    expect(at.side.y + at.side.height).toBeGreaterThanOrEqual(at.main.y + at.main.height - 1)
  }
  expect(after.main?.x).toBe(before.main?.x)
  expect(after.side?.x).toBe(before.side?.x)
  expect(after.main?.width).toBe(before.main?.width)
  expect(after.side?.width).toBe(before.side?.width)
  await geometry(page)
})
