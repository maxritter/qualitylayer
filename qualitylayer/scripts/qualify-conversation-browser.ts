import { join } from "node:path"
import { chromium, type Locator, type Page } from "@playwright/test"
import type { ConversationChecklist } from "../src/core/conversation/types.ts"
import type { RunSummary } from "../src/core/run/contracts.ts"
import { FIRST_MESSAGE, SECOND_MESSAGE, THIRD_MESSAGE } from "./qualify-conversation-checks.ts"

const TOOL_ROW =
  /^(Read|Ran|Wrote|Edited|Searched|Listed|Fetched|Called|Used|QualityLayer|Subagent|Updated)\b/

export function conversationViewControls(page: Page) {
  const picker = page.getByRole("radiogroup", { name: "Show the agent as" })
  // The panel's first tab is named after its agent: "Claude Code conversation".
  const control = (name: "Conversation" | "Terminal") =>
    page
      .getByRole("tab", { name: new RegExp(`${name}$`, "i") })
      .or(picker.getByRole("radio", { name, exact: true }))
  const selected = async (view: Locator) =>
    (await view.getAttribute(
      (await view.getAttribute("role")) === "tab" ? "aria-selected" : "aria-checked",
    )) === "true"
  return { conversation: control("Conversation"), terminal: control("Terminal"), selected }
}

export function validReturnReplay(
  sockets: readonly string[],
  before: number,
  whileHidden: number,
  run: string,
): boolean {
  return (
    before > 0 &&
    whileHidden === before &&
    sockets.length - whileHidden <= 1 &&
    sockets.every((url) => new URL(url).pathname === `/api/agent-runs/${run}/attach`)
  )
}

export type BrowserStage = {
  base: string
  cookie: string
  run: string
  task: string
  label: string
  out: string
  chrome: string
  headless: boolean
  taskProgress: boolean
  tasks: ConversationChecklist | undefined
  home: string
  mark(): void
  replied(): Promise<boolean>
  checks: Record<string, boolean>
  facts: Record<string, unknown>
}

async function verifyNativeTaskList(page: Page, stage: BrowserStage): Promise<void> {
  if (!stage.taskProgress) return
  const list = page.getByRole("region", { name: "The agent’s task list", exact: true })
  if (!stage.tasks) throw new Error("The native task-list witness is missing")
  const expected = stage.tasks.items.map((item) => ({ text: item.text, status: item.status }))
  stage.facts.expectedTaskCount = expected.length
  if (!expected.length) {
    stage.checks.nativeTaskListRendered = (await list.count()) === 0
    return
  }
  await list.waitFor({ state: "visible" })
  await list.getByRole("button").click()
  for (const item of expected)
    await list.locator("li").getByText(item.text, { exact: true }).waitFor()
  const actual = await list.locator("li").evaluateAll((rows) =>
    rows.map((row) => ({
      text: row.querySelector("span:nth-of-type(2)")?.textContent,
      status: row.getAttribute("data-status"),
    })),
  )
  const box = await list.boundingBox()
  const input = await page
    .getByRole("textbox", { name: `Message ${stage.label}`, exact: true })
    .boundingBox()
  const positionedAbove = box !== null && input !== null && box.y + box.height <= input.y
  stage.checks.nativeTaskListRendered =
    JSON.stringify(actual) === JSON.stringify(expected) && positionedAbove
}

async function verifyConversationLogAndComposer(
  dock: Locator,
  log: Locator,
  stage: BrowserStage,
): Promise<void> {
  const turns = log.getByRole("region", { name: /^Turn/ })
  await log.getByText(FIRST_MESSAGE.slice(0, 60)).first().waitFor()
  const completedDetails = log.getByRole("button", { name: /^Worked for / })
  stage.facts.completedDetails = await completedDetails.count()
  for (const details of await completedDetails.all()) {
    if ((await details.getAttribute("aria-expanded")) === "false") await details.click()
  }
  const toolRows = log.getByRole("button", { name: TOOL_ROW })
  await toolRows.first().waitFor()
  const pongTurn = turns.filter({ hasText: SECOND_MESSAGE.slice(0, 30) }).last()
  await pongTurn.waitFor()
  await pongTurn
    .getByText(/^\s*pong\W*$/i)
    .first()
    .waitFor()
  stage.facts.rows = {
    turns: await turns.count(),
    you: await log.getByText(/^You(?: · |$)/).count(),
    toolRows: await toolRows.count(),
  }
  stage.checks.browserEventsRendered = true

  stage.mark()
  const box = dock.getByRole("textbox", { name: `Message ${stage.label}` })
  const takeOver = dock.getByRole("button", { name: "Type here instead" })
  await box.or(takeOver).first().waitFor()
  if (!(await box.count())) {
    await takeOver.click()
    stage.facts.tookControl = true
  }
  await box.waitFor({ state: "visible" })
  await box.fill(THIRD_MESSAGE)
  await box.press("Enter")
  await log.getByText(THIRD_MESSAGE).first().waitFor({ timeout: 120_000 })
  stage.checks.composerDelivered = await stage.replied()
}

async function captureUsageAndThemes(
  page: Page,
  dock: Locator,
  stage: BrowserStage,
): Promise<void> {
  await dock.getByRole("button", { name: /^Context .*usage details/i }).click()
  const popover = page.getByRole("dialog", { name: "Usage and context" })
  await popover.waitFor({ state: "visible" })
  await page.waitForTimeout(500)
  const heading = await popover.getByRole("heading", { name: "Context window" }).isVisible()
  const counted = await popover
    .getByText(/tokens/i)
    .first()
    .isVisible()
  const input = await popover.getByText("Input", { exact: true }).isVisible()
  stage.checks.usagePopover = heading && counted && input
  await page.screenshot({ path: join(stage.out, "browser-usage.png") })
  await page.keyboard.press("Escape")
  await popover.waitFor({ state: "hidden" })

  const sidebar = page.getByTestId("right-sidebar")
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForFunction(
      (dark) => document.documentElement.classList.contains("dark") === dark,
      scheme === "dark",
    )
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(stage.out, `browser-${scheme}.png`) })
    await sidebar.screenshot({ path: join(stage.out, `browser-sidebar-${scheme}.png`) })
  }
}

export async function browserStage(stage: BrowserStage): Promise<void> {
  const { base, checks, facts } = stage
  const browser = await chromium.launch({
    executablePath: stage.chrome,
    headless: stage.headless,
    env: { ...process.env, HOME: stage.home } as Record<string, string>,
    args: ["--use-mock-keychain", "--password-store=basic"],
  })
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: "light",
    })
    const split = stage.cookie.indexOf("=")
    await context.addCookies([
      {
        name: stage.cookie.slice(0, split),
        value: stage.cookie.slice(split + 1),
        url: base,
        httpOnly: true,
        sameSite: "Strict",
      },
    ])
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const external: string[] = []
    page.on("request", (request) => {
      const url = request.url()
      if (/^(data|blob|about):/.test(url)) return
      if (new URL(url).origin !== base) external.push(new URL(url).origin)
    })
    const attaches: string[] = []
    page.on("websocket", (socket) => {
      if (socket.url().includes("/attach")) attaches.push(socket.url())
    })
    const listed = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/agent-runs" &&
        response.request().method() === "GET",
    )
    await page.goto(`${base}/?in=app#/task/${encodeURIComponent(stage.task)}`)
    await listed
    await page.getByRole("button", { name: "Return to the plain terminal", exact: true }).click()
    const dock = page.getByTestId("agent-window")
    await dock.waitFor({ state: "visible" })
    const surface = dock.locator("[data-terminal-surface]")
    const canvas = surface.locator("canvas").first()
    await canvas.waitFor({ state: "visible" })
    const { conversation, terminal, selected } = conversationViewControls(page)
    await terminal.waitFor()
    facts.startedInTerminal = await selected(terminal)
    const attachment = await surface.getAttribute("data-attachment")
    await surface.evaluate((node) => node.setAttribute("data-qualification-mark", "mounted"))
    const xterm = surface.locator(".xterm").first()
    await xterm.evaluate((node) => node.setAttribute("data-qualification-mark", "mounted"))
    const attachesBefore = attaches.length
    facts.attachSocketsBeforeSwitch = attachesBefore
    facts.attachPathsBeforeSwitch = attaches.map((url) => new URL(url).pathname)

    await conversation.click()
    const log = dock.getByRole("log")
    await log.waitFor({ state: "visible" })
    const hidden = await surface.isHidden()
    const surfaces = await surface.count()
    const screens = await xterm.count()
    facts.surfacesInConversation = surfaces
    facts.xtermInConversation = screens
    facts.canvasesInConversation = await surface.locator("canvas").count()
    const attached = surfaces === 1 && screens === 1
    checks.browserConversationShown =
      hidden && attached && (await selected(conversation)) && (await log.isVisible())
    await verifyNativeTaskList(page, stage)
    facts.surfaceHiddenInConversation = hidden
    facts.surfaceAttachedInConversation = attached
    facts.attachSocketsInConversation = attaches.length

    await verifyConversationLogAndComposer(dock, log, stage)
    facts.attachSocketsAfterMessage = attaches.length
    await captureUsageAndThemes(page, dock, stage)

    const socketsWhileHidden = attaches.length
    await terminal.click()
    await surface.waitFor({ state: "visible" })
    await canvas.waitFor({ state: "visible" })
    const marks =
      (await surface.getAttribute("data-qualification-mark")) === "mounted" &&
      (await xterm.getAttribute("data-qualification-mark")) === "mounted"
    const sameAttachment = (await surface.getAttribute("data-attachment")) === attachment
    const terminalKept = attached && hidden && marks && sameAttachment
    checks.terminalStayedMounted =
      terminalKept && validReturnReplay(attaches, attachesBefore, socketsWhileHidden, stage.run)
    checks.backToTerminal =
      (await surface.isVisible()) &&
      (await canvas.isVisible()) &&
      (await log.count()) === 0 &&
      (await selected(terminal))
    facts.terminalMarksKept = marks
    facts.attachmentUnchanged = sameAttachment
    facts.attachSockets = attaches.length
    facts.returnResyncs = attaches.length - socketsWhileHidden
    facts.attachPaths = attaches.map((url) => new URL(url).pathname)
    await page.screenshot({ path: join(stage.out, "browser-terminal.png") })
    checks.browserSelfRequests = external.length === 0
    facts.externalRequests = external.length
  } catch (error) {
    let index = 0
    for (const context of browser.contexts())
      for (const page of context.pages())
        await page
          .screenshot({ path: join(stage.out, `browser-failure-${index++}.png`) })
          .catch(() => {})
    facts.failedAt = String(error).split("\n")[0]?.slice(0, 300)
    throw error
  } finally {
    await browser.close()
  }
}

export async function stopStrayBrowserRuns(
  base: string,
  cookie: string,
  runId: string,
  facts: Record<string, unknown>,
  checks: Record<string, boolean>,
): Promise<void> {
  const listing = await fetch(`${base}/api/agent-runs`, {
    headers: { origin: base, cookie },
    signal: AbortSignal.timeout(10_000),
  })
    .then((response) => response.json() as Promise<{ runs?: RunSummary[] }>)
    .catch(() => ({ runs: [] as RunSummary[] }))
  const strays = (listing.runs ?? []).filter(
    (run) => run.id !== runId && !["stopped", "failed"].includes(run.status),
  )
  facts.strayRuns = strays.length
  for (const stray of strays)
    await fetch(`${base}/api/agent-runs/${stray.id}/control`, {
      method: "POST",
      headers: { origin: base, cookie, "content-type": "application/json" },
      body: JSON.stringify({ action: "stop", generation: stray.generation }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {})
  checks.browserSelfRequests = checks.browserSelfRequests === true && strays.length === 0
}
