import { test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { realCtx } from "../../src/ctx.ts"
import { chooseProjectFolder } from "../../src/server/projects.ts"
import { commentHere, startEdit } from "../helpers/artifactView.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("the actual App keeps the standalone choice on sibling pages and the unsent draft through Files and terminal handoff", async () => {
  const fixture = await tmpRepo()
  let cockpit: Awaited<ReturnType<typeof startCockpit>> | undefined
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  try {
    const ctx = realCtx({ env: fixture.env, cwd: fixture.repo })
    const project = (await chooseProjectFolder(ctx, fixture.repo, false)).project
    await mkdir(join(fixture.repo, "docs/artifacts/schedule"), { recursive: true })
    await Bun.write(
      join(fixture.repo, "docs/artifacts/schedule/artifact.json"),
      JSON.stringify({ v: 1, title: "Schedule", purpose: "Recipient proof" }),
    )
    await Bun.write(
      join(fixture.repo, "docs/artifacts/schedule/index.html"),
      '<!doctype html><title>Schedule</title><style>body{padding:40px;font:24px system-ui}main{min-height:300px}button{padding:20px}</style><main><h1>Schedule</h1><p>Choose a time.</p><button>Continue</button><a href="confirmed.html">Confirmation</a></main>',
    )
    await Bun.write(
      join(fixture.repo, "docs/artifacts/schedule/confirmed.html"),
      '<!doctype html><title>Confirmed</title><style>body{padding:40px;font:24px system-ui}</style><h1>Confirmed</h1><p>Your visit is booked.</p><button id="recipient-target">Confirm</button>',
    )
    cockpit = await startCockpit(fixture)
    const chrome = findChrome()
    if (!chrome) throw new Error("Chrome is required for the App recipient proof")
    browser = await chromium.launch({ executablePath: chrome })
    const page = await browser.newPage({
      viewport: { width: 1440, height: 940 },
      deviceScaleFactor: 2,
    })
    page.on("pageerror", (error) => console.error("PAGE", error.message))
    page.setDefaultTimeout(45_000)
    const open = async (text: string) =>
      page.getByRole("button", { name: text, exact: true }).click()
    const { base, token } = cockpit
    const app = async (hash: string) => {
      await page.goto(await pairedUrl(`${base}/?token=${token}&in=app#/${hash}`))
      if (await page.getByText("QualityLayer in this browser", { exact: true }).isVisible())
        await page.locator("[data-testid=blocked] .foot button").click()
    }
    const artifact = (file: string) =>
      `artifact/${encodeURIComponent(project.id)}/${encodeURIComponent(file)}`
    const choose = async (label: string, option: string) => {
      const byName = page.getByRole("combobox", { name: label, exact: true })
      if (await byName.count()) await byName.click()
      else await page.getByRole("button", { name: label, exact: true }).click()
      await page.getByRole("option", { name: option, exact: true }).click()
    }
    await app("settings/models")
    await page.getByTestId("models-artifact").waitFor()
    await choose("Agent for new standalone artifacts", "Codex")
    await page.getByTestId("models-artifact").getByText("Codex", { exact: true }).waitFor()
    await app(artifact("docs/artifacts/schedule/index.html"))
    // The agent is chosen beside the page, in the panel the bar opens.
    const panel = page.getByTestId("sidebar-button")
    const showAgent = async () => {
      await panel.waitFor()
      if (/Show the agent and files$/.test((await panel.getAttribute("aria-label")) ?? ""))
        await panel.click()
      const conversation = page.getByRole("tab", { name: CONVERSATION_TAB })
      if (await conversation.count()) await conversation.last().click()
    }
    const agentIs = (name: string) =>
      page
        .getByRole("combobox", { name: "Artifact agent: agent", exact: true })
        .getByText(name, { exact: true })
        .waitFor()
    await showAgent()
    await agentIs("Codex")
    await choose("Artifact agent: agent", "Claude Code")
    await agentIs("Claude Code")
    await app(artifact("docs/artifacts/schedule/confirmed.html"))
    await showAgent()
    await agentIs("Claude Code")
    await page.reload()
    await showAgent()
    await agentIs("Claude Code")
    const draft = page
      .getByRole("textbox", { name: "What would you like to change?", exact: true })
      .first()
    await draft.fill("Keep the confirmation and update the booking wording.")
    await page.getByRole("tab", { name: "Files", exact: true }).click()
    await showAgent()
    if ((await draft.inputValue()) !== "Keep the confirmation and update the booking wording.")
      throw new Error("Switching Files dropped the draft")

    await open("Run it in my own agent")
    const outside = page.getByRole("dialog", { name: "Run it in my own agent" })
    const outsideDraft = outside.getByRole("textbox", { name: "What would you like to change?" })
    if (
      (await outsideDraft.inputValue()) !== "Keep the confirmation and update the booking wording."
    )
      throw new Error("Terminal handoff dropped the draft")
    await outsideDraft.fill("Keep this draft when I return.")
    await page.keyboard.press("Escape")
    if ((await draft.inputValue()) !== "Keep this draft when I return.")
      throw new Error("Outside handoff edits did not return")
    await page.getByRole("tab", { name: "Files", exact: true }).click()
    await startEdit(page)
    const content = page.frameLocator('iframe[data-testid="artifact-page-frame"]')
    await content.locator("#recipient-target").press("Enter")
    await commentHere(page)
    await page.getByTestId("quick-ask").getByRole("textbox").fill("Say when the visit starts.")
    await open("Comment")
    await page.getByTestId("edit-done").getByText("Done and send", { exact: true }).waitFor()
    await open("Cancel")
    await open("Discard")
    await page.setViewportSize({ width: 1024, height: 740 })
    const box = await panel.boundingBox()
    if (!box || box.x + box.width > 1024)
      throw new Error("Agent control overflows the narrow header")

    await app("artifacts")
    await open("New artifact")
    const dialog = page.getByTestId("new-artifact")
    await dialog.getByText("Codex", { exact: true }).waitFor()
  } finally {
    await browser?.close()
    await cockpit?.stop()
    fixture.cleanup()
  }
})
