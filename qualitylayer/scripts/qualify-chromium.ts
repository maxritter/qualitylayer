import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { type Browser, type BrowserContext, chromium, type Page } from "@playwright/test"
import {
  NATIVE_OBSERVER,
  type NativeObservation,
  nativeInputChecks,
  observationFrames,
} from "./qualify-native-observer.ts"

type ChromiumOptions = {
  base: string
  url: string
  cookie: string
  watchingCookie: string
  run: string
  out: string
  nonce: string
  deadline: number
  executablePath?: string
  headless?: boolean
  trust?: boolean
  fake?: boolean
  env?: Record<string, string | undefined>
}

async function addAuthCookie(context: BrowserContext, cookie: string, base: string) {
  const [name, value] = cookie.split("=") as [string, string]
  await context.addCookies([{ name, value, url: base, httpOnly: true, sameSite: "Strict" }])
}

async function saveClipboard(context: BrowserContext, base: string) {
  const clipboard = await context.newPage()
  await clipboard.route("**/qualification-clipboard", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Clipboard fixture</title>",
    }),
  )
  await clipboard.goto(`${base}/qualification-clipboard`)
  await clipboard.evaluate(async () => {
    ;(window as unknown as { savedClipboard: ClipboardItems }).savedClipboard =
      await navigator.clipboard.read()
  })
  return () =>
    clipboard.evaluate(async () => {
      const saved = (window as unknown as { savedClipboard: ClipboardItems }).savedClipboard
      if (saved.length) await navigator.clipboard.write(saved)
      else await navigator.clipboard.writeText("")
    })
}

function observePage(page: Page) {
  return page.evaluate(() =>
    (window as unknown as { __qlQualificationState(): NativeObservation }).__qlQualificationState(),
  )
}

async function waitForReplayEnd(page: Page, deadline: number) {
  while (
    !observationFrames(await observePage(page)).hosts.some((frame) => frame.type === "replay-end")
  ) {
    if (Date.now() >= deadline) throw new Error("Production dock replay timed out")
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

async function exerciseTerminalInput(
  context: BrowserContext,
  page: Page,
  options: ChromiumOptions,
) {
  if (options.trust) await page.keyboard.press("Enter")
  if (options.fake)
    await page.waitForFunction(
      () =>
        (window as unknown as { __qlQualification: { fakeReady: boolean } }).__qlQualification
          .fakeReady,
    )
  await page.keyboard.type(options.nonce)
  const cdp = await context.newCDPSession(page)
  await cdp.send("Input.imeSetComposition", { text: "日本語", selectionStart: 3, selectionEnd: 3 })
  await cdp.send("Input.insertText", { text: "日本語" })
  await page.evaluate(() => {
    ;(
      window as unknown as { __qlQualification: { imeDriver: string } }
    ).__qlQualification.imeDriver = "chromium-cdp"
  })
  await page.evaluate(() => navigator.clipboard.writeText("line one\nline two"))
  await page.keyboard.press(process.platform === "darwin" ? "Meta+V" : "Control+Shift+V")
  await page.keyboard.press("Escape")
  await page.waitForFunction(() => {
    const q = (window as unknown as { __qlQualification: { sent: string[] } }).__qlQualification
    return q.sent.length > 3
  })
  await waitForReplayEnd(page, options.deadline)
  if (!options.fake) return
  await page.keyboard.press("Enter")
  await page.keyboard.type("!glyphs")
  await page.keyboard.press("Enter")
  await page.waitForFunction(
    () =>
      (
        window as unknown as { __qlQualificationState(): NativeObservation }
      ).__qlQualificationState().ink > 1000,
  )
}

async function qualifyWatcher(browser: Browser, options: ChromiumOptions) {
  const watch = await browser.newContext({ viewport: { width: 1000, height: 700 } })
  await watch.addInitScript(NATIVE_OBSERVER)
  await addAuthCookie(watch, options.watchingCookie, options.base)
  const phone = await watch.newPage()
  await phone.goto(options.url)
  const phoneDock = phone.getByTestId("agent-window")
  await phoneDock.waitFor({ state: "visible" })
  await phoneDock.locator("canvas").first().waitFor({ state: "visible" })
  await phone.waitForFunction(
    () =>
      (
        window as unknown as { __qlQualificationState(): NativeObservation }
      ).__qlQualificationState().ink > 1000,
  )
  const watching = await observePage(phone)
  await phone.screenshot({ path: join(options.out, "chromium-watcher.png") })
  return watching
}

async function recordChromiumFailure(browser: Browser, out: string, error: unknown) {
  const diagnostics: unknown[] = []
  let index = 0
  for (const context of browser.contexts())
    for (const page of context.pages()) {
      const name = `chromium-failure-${index++}`
      await page.screenshot({ path: join(out, `${name}.png`) }).catch(() => {})
      const observation = await page
        .evaluate(() =>
          (
            window as unknown as { __qlQualificationState?(): NativeObservation }
          ).__qlQualificationState?.(),
        )
        .catch(() => undefined)
      diagnostics.push({ name, url: page.url(), observation })
    }
  writeFileSync(
    join(out, "chromium-first-failure.json"),
    JSON.stringify({ error: String(error), diagnostics }),
    { mode: 0o600 },
  )
}

function didResize(before: NativeObservation, controller: NativeObservation): boolean {
  const previous = observationFrames(before)
    .requests.filter((frame) => frame.type === "resize")
    .at(-1)
  const current = observationFrames(controller)
    .requests.filter((frame) => frame.type === "resize")
    .at(-1)
  return (
    previous?.type === "resize" &&
    current?.type === "resize" &&
    (previous.cols !== current.cols || previous.rows !== current.rows)
  )
}

export async function qualifyChromium(options: ChromiumOptions) {
  const browser = await chromium.launch({
    executablePath: options.executablePath,
    headless: options.headless ?? false,
    env: options.env,
    args: ["--use-mock-keychain", "--password-store=basic"],
  })
  let restoreClipboard: (() => Promise<void>) | undefined
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: ["clipboard-read", "clipboard-write"],
    })
    await context.addInitScript(NATIVE_OBSERVER)
    await addAuthCookie(context, options.cookie, options.base)
    restoreClipboard = await saveClipboard(context, options.base)
    const page = await context.newPage()
    page.setDefaultTimeout(Math.max(1, options.deadline - Date.now()))
    const external: string[] = []
    page.on("request", (request) => {
      if (new URL(request.url()).origin !== options.base) external.push(request.url())
    })
    await page.goto(options.url)
    const dock = page.getByTestId("agent-window")
    await dock.waitFor({ state: "visible" })
    const select = dock.getByRole("combobox", { name: "Agent window" })
    if (await select.count()) await select.selectOption(options.run)
    const view = page
      .getByRole("tab", { name: "Terminal", exact: true })
      .or(
        page
          .getByRole("radiogroup", { name: "Show the agent as" })
          .getByRole("radio", { name: "Terminal", exact: true }),
      )
    await view.click()
    const terminal = dock.locator(".q-run-terminal")
    await terminal.locator("canvas").first().waitFor({ state: "visible" })
    await terminal.click()
    await exerciseTerminalInput(context, page, options)
    const before = await observePage(page)
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.waitForFunction(
      (count) =>
        (window as unknown as { __qlQualification: { sent: string[] } }).__qlQualification.sent
          .length > count,
      before.sent.length,
    )
    const controller = await observePage(page)
    await page.screenshot({ path: join(options.out, "chromium-controller.png") })
    await page.reload()
    await terminal.locator("canvas").first().waitFor({ state: "visible" })
    await waitForReplayEnd(page, options.deadline)
    const reconnected = await observePage(page)
    await page.screenshot({ path: join(options.out, "chromium-reconnected.png") })
    const watching = await qualifyWatcher(browser, options)
    const watchFrames = observationFrames(watching)
    const allChecks = {
      ...nativeInputChecks(controller, options.nonce),
      resize: didResize(before, controller),
      reconnect: observationFrames(reconnected).hosts.some((frame) => frame.type === "replay-end"),
      watching: !watching.activeTerminal && watchFrames.viewers.at(-1)?.canType === false,
      watcherNoResize: !watchFrames.requests.some((frame) => frame.type === "resize"),
      selfRequests: external.length === 0,
    }
    return {
      status: Object.values(allChecks).every(Boolean) ? "passed" : "failed",
      checks: allChecks,
      controller,
      reconnected,
      watching,
      external,
    }
  } catch (error) {
    await recordChromiumFailure(browser, options.out, error)
    throw error
  } finally {
    try {
      await restoreClipboard?.()
    } finally {
      await browser.close()
    }
  }
}
