import { accessible, expect, geometry, test } from "./fixtures.ts"

test("structured replies stay readable and safe inside narrow and wide Conversation panes", async ({
  page,
}, info) => {
  const outside: string[] = []
  page.on("request", (request) => {
    if (new URL(request.url()).hostname !== "127.0.0.1") outside.push(request.url())
  })
  await page.goto("/app-demo/?moment=now&run=plan-ready&gallery=formatting#/task/demo")
  const log = page.getByRole("log", { name: "Claude Code conversation" })
  await expect(log.getByRole("heading", { name: "Service timeouts" })).toBeVisible()
  const resize = page.getByRole("separator", { name: "Resize sidebar width", exact: true })
  for (const width of [320, 520]) {
    await resize.focus()
    for (let n = 0; n < 60 && Number(await resize.getAttribute("aria-valuenow")) !== width; n++) {
      await page.keyboard.press(
        Number(await resize.getAttribute("aria-valuenow")) < width ? "ArrowLeft" : "ArrowRight",
      )
    }
    expect(Number(await resize.getAttribute("aria-valuenow"))).toBe(width)
    const tables = log.getByRole("table")
    await expect(tables).toHaveCount(2)
    await expect(tables.first().getByRole("columnheader")).toHaveCount(3)
    await expect(tables.first().getByRole("row")).toHaveCount(4)
    await expect(log.locator("blockquote")).toHaveText(
      "Changing the retry budget also changes the time a person waits.",
    )
    await expect(log.getByRole("checkbox", { name: "Read the limits" })).toBeChecked()
    await expect(log.getByRole("checkbox", { name: /^Run the regression/ })).not.toBeChecked()
    await expect(log.getByRole("checkbox").first()).toBeDisabled()
    const checklist = log.locator(".cv-task-list")
    expect(await checklist.innerText()).not.toMatch(/\[[ xX]\]/)
    const longFile = checklist.getByRole("button", { name: /provider-client-with-a-long-name/ })
    await longFile.scrollIntoViewIfNeeded()
    await longFile.focus()
    await expect(longFile).toHaveAttribute(
      "title",
      "services/gateway/src/provider-client-with-a-long-name.ts",
    )
    const fits = await checklist
      .locator(".cv-task-item > div")
      .last()
      .evaluate((text) => {
        const row = text.parentElement
        const chip = text.querySelector<HTMLElement>(".q-fchip")
        const log = text.closest(".cv-log")
        if (!row || !chip || !log) throw new Error("Expected the row, file chip and log")
        const parent = row.getBoundingClientRect()
        const box = text.getBoundingClientRect()
        const file = chip.getBoundingClientRect()
        const viewport = log.getBoundingClientRect()
        const outline = Number.parseFloat(getComputedStyle(chip).outlineWidth)
        return {
          text: box.right <= parent.right + 1 && text.scrollWidth <= text.clientWidth + 1,
          focus:
            outline > 0 &&
            file.left - outline >= viewport.left &&
            file.right + outline <= viewport.right,
        }
      })
    expect(fits, "the task text and file focus outline stay inside the checklist").toEqual({
      text: true,
      focus: true,
    })
    await expect(log.getByRole("link", { name: "Image: Architecture diagram" })).toHaveAttribute(
      "href",
      "https://example.com/diagram.png",
    )
    await expect(log.locator("img,script,iframe")).toHaveCount(0)
    await expect(
      log.getByText('<button onclick="run()">Run</button>', { exact: true }),
    ).toBeVisible()
    const tracks = log.getByRole("region", { name: "Message table" })
    const wide = tracks.last()
    await wide.scrollIntoViewIfNeeded()
    await wide.focus()
    expect(await wide.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true)
    await page.keyboard.press("ArrowRight")
    await expect.poll(() => wide.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0)
    expect(await log.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
    await tracks.first().scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`conversation-markdown-${width}.png`) })
    await geometry(page)
    await accessible(page)
  }
  expect(outside, "reply links and image references do not request external content").toEqual([])
})

test("a temporary screenshot stays in Conversation on copy and on clipboard refusal", async ({
  page,
  context,
  browserName,
}, info) => {
  const path = "/private/tmp/agent/session/scratchpad/screenshots/status-dark.png"
  // WebKit permits writes on a keypress and only exposes a read permission.
  await context.grantPermissions(
    browserName === "webkit" ? ["clipboard-read"] : ["clipboard-read", "clipboard-write"],
  )
  await page.goto("/app-demo/?moment=now&run=plan-ready&gallery=formatting#/task/demo")
  const log = page.getByRole("log", { name: "Claude Code conversation" })
  const copy = log.getByRole("button", { name: "Copy path to status-dark.png" })
  await expect(copy).toHaveAttribute("title", path)
  await copy.scrollIntoViewIfNeeded()
  await copy.focus()
  await page.keyboard.press("Enter")
  await expect(copy).toContainText("Copied")
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(path)
  await page.screenshot({ path: info.outputPath("copy-path.png") })
  await expect(copy).toContainText("Copy path")
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true })
  })
  await copy.click()
  const field = log.getByRole("textbox", { name: "Select and copy the path" })
  await expect(field).toHaveValue(path)
  expect(
    await field.evaluate((el: HTMLInputElement) =>
      el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0),
    ),
  ).toBe(path)
  await page.screenshot({ path: info.outputPath("select-path.png") })
  await expect(log).toBeVisible()
  expect(await log.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true)
})
