import { expect, test } from "./fixtures.ts"

test("the native sidebar collapses during drag only after its larger soft stop", async ({
  page,
}) => {
  await page.goto("/app-demo/?moment=now&run=running#/task/demo")
  const handle = page.getByRole("separator", { name: "Resize sidebar width", exact: true })
  await expect(handle).toBeVisible()
  const initial = Number(await handle.getAttribute("aria-valuenow"))
  const viewport = page.viewportSize()?.width ?? 1440
  await expect
    .poll(async () => Math.round((await handle.boundingBox())?.x ?? -1))
    .toBe(viewport - initial - 8)
  const box = await handle.boundingBox()
  if (!box) throw new Error("Missing sidebar splitter geometry")
  const start = box.x + 8
  await page.mouse.move(start, 400)
  await page.mouse.down()
  await page.mouse.move(start + initial - 160, 400, { steps: 4 })
  await expect(handle).toHaveAttribute("aria-valuenow", "320")
  await page.mouse.move(start + initial - 81, 400, { steps: 4 })
  await expect(handle).toHaveAttribute("aria-valuenow", "320")
  await page.mouse.move(start + initial - 75, 400, { steps: 2 })
  await expect(handle).not.toBeVisible()
  await expect.poll(() => page.evaluate(() => document.body.style.cursor)).toBe("")
  await page.mouse.up()
  await page.getByTestId("sidebar-button").click()
  await expect(handle).toHaveAttribute("aria-valuenow", String(initial))
})

test("sidebar splitter catches both sides of its edge and releases across embedded content", async ({
  page,
}) => {
  await page.goto("/app-demo/?moment=now&run=running#/task/demo")
  const handle = page.getByRole("separator", { name: "Resize sidebar width", exact: true })
  await expect(handle).toBeVisible()
  const initial = Number(await handle.getAttribute("aria-valuenow"))
  await page.evaluate(() => {
    const frame = document.createElement("iframe")
    frame.title = "Resize crossing fixture"
    frame.srcdoc = "<body>Embedded artifact content</body>"
    frame.style.cssText = "position:fixed;left:20px;top:220px;width:300px;height:100px;z-index:25"
    document.body.append(frame)
  })
  const settled = async () => {
    await expect
      .poll(async () => {
        const box = await handle.boundingBox()
        const size = Number(await handle.getAttribute("aria-valuenow"))
        return box ? Math.abs(box.x - ((page.viewportSize()?.width ?? 1440) - size - 8)) < 1 : false
      })
      .toBe(true)
  }
  for (const offset of [-6, 6]) {
    await settled()
    const box = await handle.boundingBox()
    if (!box) throw new Error("Missing splitter geometry")
    expect(box.width).toBeGreaterThanOrEqual(16)
    const x = box.x + box.width / 2 + offset
    await page.mouse.move(x, 260)
    const hit = await page.evaluate(
      ({ x }) => ({
        role: document.elementFromPoint(x, 260)?.getAttribute("role"),
        html: document.elementFromPoint(x, 260)?.outerHTML?.slice(0, 150),
      }),
      { x },
    )
    expect(hit.role, JSON.stringify({ box, offset, hit })).toBe("separator")
    const width = Number(await handle.getAttribute("aria-valuenow"))
    await page.mouse.down()
    await expect(page.locator("[data-rail]")).toHaveCSS("transition-property", "none")
    await page.mouse.move(x + 40, 260, { steps: 4 })
    await expect(handle).toHaveAttribute("aria-valuenow", String(width - 40))
    await page.mouse.move(200, 260, { steps: 4 })
    await page.mouse.up()
    await expect.poll(() => page.evaluate(() => document.body.style.cursor)).toBe("")
    const released = await handle.getAttribute("aria-valuenow")
    await page.mouse.move(1000, 350)
    await expect(handle).toHaveAttribute("aria-valuenow", String(released))
    await handle.dblclick()
  }
  await settled()
  const box = await handle.boundingBox()
  if (!box) throw new Error("Missing splitter geometry")
  const width = await handle.getAttribute("aria-valuenow")
  await page.mouse.move(box.x + 8, 400)
  await page.mouse.down()
  await page.mouse.move(box.x - 40, 400)
  await page.keyboard.press("Escape")
  await page.mouse.up()
  await expect(handle).toHaveAttribute("aria-valuenow", String(width))
  expect(initial).toBeGreaterThanOrEqual(320)
  expect(await page.evaluate(() => document.body.style.userSelect)).toBe("")
})
