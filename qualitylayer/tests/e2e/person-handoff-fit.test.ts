import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { openOptionsScript } from "../helpers/launch-options.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("a long natural-language build request remains readable in Start the build with the sidebar open", async () => {
  await ensureBuilt()
  const fixture = await tmpRepo()
  await mkdir(join(fixture.home, ".claude"))
  await Bun.write(join(fixture.home, ".claude", "settings.json"), "{}\n")
  fixture.env.CLAUDE_CODE_SESSION_ID = "handoff-layout-fixture"
  const trace = await runAgent(
    fixture,
    "add Microsoft Teams beside Slack with durable unanswered questions after reconnect",
  )
  // The read-only compass names the handoff; the step brief carries the App's link.
  expect(trace.final.json.stop).toBe("implement")
  const server = await startCockpit(fixture)
  const stop = await fixture.run(["next", "--task", trace.taskSlug])
  expect(stop.json.step).toBe("implement")
  expect(stop.json.app).toBeUndefined()
  const handoff = await fixture.run(["brief", "implement", "--task", trace.taskSlug])
  expect(handoff.json.app).toContain(server.base)
  expect(String(handoff.json.message)).not.toContain(server.base)
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome required")
  const browser = await launchChrome(chrome, {
    env: fixture.env,
    window: { width: 1440, height: 1100 },
  })
  try {
    const tasks = (await server.json("/api/tasks")).tasks as { id: string; slug: string }[]
    const id = tasks.find((task) => task.slug === trace.taskSlug)?.id ?? ""
    const page = await browser.open(
      `${server.base}/?token=${server.token}&in=app#/task/${encodeURIComponent(id)}/implement`,
    )
    const where =
      '[data-testid=implement-start] [role=radiogroup][aria-label="Build: where the agent runs"]'
    const terminalChoice = `${where} input[value="terminal"]`
    await page.waitFor(
      "document.querySelector('[data-testid=sidebar-button]') && document.body.textContent.includes('Implementation hasn')",
    )
    if (
      await page.evaluate<boolean>(
        "Boolean(document.querySelector('[data-testid=sidebar-button][aria-label$=\"Show the agent and files\"]'))",
      )
    )
      await page.click('[data-testid="sidebar-button"]')
    await page.waitFor(
      "Boolean(document.querySelector('[data-testid=sidebar-button][aria-label=\"Hide the agent and files\"]'))",
    )
    if (
      await page.evaluate<boolean>(
        "[...document.querySelectorAll('[data-testid=right-sidebar] [role=tab]')].some(el=>/^(Agent|Conversation)$/.test(el.textContent?.trim()??''))",
      )
    ) {
      await page.evaluate(
        "[...document.querySelectorAll('[data-testid=right-sidebar] [role=tab]')].find(el=>/^(Agent|Conversation)$/.test(el.textContent?.trim()??''))?.setAttribute('data-test-conv','true');true",
      )
      await page.click('[data-test-conv="true"]')
    }
    const start = "[data-testid=task-agent-build-ready] .q-agent-ready-actions > button.primary"
    await page.waitFor(`document.querySelector(${JSON.stringify(start)})`)
    await page.click(start)
    await page.waitFor("document.querySelector('.q-build-launch-dialog')")
    await page.waitFor("document.querySelector('[data-testid=implement-start]')")
    await page.evaluate(openOptionsScript("[data-testid=implement-start]"))
    await page.waitFor(`document.querySelector(${JSON.stringify(terminalChoice)})`)
    expect(
      await page.evaluate<string>(
        `document.querySelector(${JSON.stringify(terminalChoice)}).closest('label').querySelector('b').textContent.replace('Default', '')`,
      ),
    ).toBe("In my own agent")
    // In QualityLayer the card has the model and effort; in the terminal it is the prompt alone.
    await page.click(`${where} label:has(input[value="app"])`)
    await page.waitFor(
      "document.querySelector('[data-testid=implement-start] [role=combobox][aria-label^=\"Build: build model\"]')",
    )
    await page.evaluate(openOptionsScript("[data-testid=implement-start]"))
    const picks = await page.evaluate<{ model: string; effort: string }>(
      `({model:document.querySelector('[data-testid=implement-start] [role=combobox][aria-label^="Build: build model"]')?.textContent,effort:document.querySelector('[data-testid=implement-start] [role=combobox][aria-label^="Build: effort"]')?.textContent})`,
    )
    // The button names the model; "Default" is a note inside the menu only.
    expect(picks.model).toBe("Opus 5.6")
    expect(picks.effort).toBe("Medium")
    await page.click(`${where} label:has(input[value="terminal"])`)
    expect(
      await page.evaluate<boolean>(
        `document.querySelector(${JSON.stringify(terminalChoice)}).checked`,
      ),
    ).toBe(true)
    await page.waitFor(
      "document.querySelector('[data-testid=implement-start] [data-testid=\"start-command\"]')",
    )
    // The prepared request folds under the plain-words lead (12.9); open it to measure its fit.
    await page.evaluate(
      "document.querySelectorAll('[data-testid=implement-start] details.q-outside-copy').forEach(d => { d.open = true })",
    )
    if (
      !(await page.evaluate<boolean>(
        "Boolean(document.querySelector('[data-testid=\"right-sidebar\"]')?.getBoundingClientRect().width)",
      ))
    )
      await page.click('[data-testid="sidebar-button"]')
    await page.evaluate(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    )
    if (process.env.QUALITYLAYER_PERSON_SHOTS)
      await Bun.write(
        `${process.env.QUALITYLAYER_PERSON_SHOTS}-handoff.png`,
        await page.screenshot(),
      )
    const rows = await page.evaluate<{
      commands: string[]
      setup: string[]
      request: string[]
      fields: number
    }>(
      `({commands:[...document.querySelectorAll('[data-testid=implement-start] [data-testid=start-command]')].map(code => code.textContent),setup:[...document.querySelectorAll('[data-testid=implement-start] [data-testid=start-first-line] code')].map(code => code.textContent),request:[...document.querySelectorAll('[data-testid=implement-start] .q-terminal-handoff-meta > span')].map(note=>note.textContent),fields:document.querySelectorAll('[data-testid=implement-start] [role=combobox], [data-testid=implement-start] [data-testid=launch-branch]').length})`,
    )
    expect(rows.commands).toHaveLength(1)
    for (const command of rows.commands) {
      expect(command).toBe(
        `Using QualityLayer in the terminal, implement the approved task ${trace.taskSlug}.`,
      )
      expect(command).not.toMatch(/--(?:dangerously-skip-permissions|permission-mode|resume)/)
    }
    expect(rows.setup).toEqual([])
    expect(rows.fields).toBe(0)
    expect(
      rows.request.some(
        (note) =>
          note.trim().replace(/\s+/g, " ") === "Paste into any agent, or ask in your own words.",
      ),
    ).toBe(true)
    expect(
      await page.evaluate<number>(
        "document.querySelector('[data-testid=right-sidebar]').getBoundingClientRect().width",
      ),
    ).toBeGreaterThan(0)
    const commands = await page.evaluate<{ width: number; height: number; box: number }[]>(
      "[...document.querySelectorAll('[data-testid=implement-start] [data-testid=start-command]')].map(code => ({width:code.getBoundingClientRect().width,height:code.getBoundingClientRect().height,box:code.parentElement.getBoundingClientRect().width}))",
    )
    expect(commands.length).toBeGreaterThan(0)
    for (const command of commands) {
      expect(command.width).toBeGreaterThan(80)
      expect(command.width).toBeLessThanOrEqual(command.box)
      expect(command.height).toBeLessThan(300)
    }
    expect(await page.evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth")).toBe(
      true,
    )
    await page.press("Escape")
    await page.waitFor("!document.querySelector('.q-build-launch-dialog')")
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    fixture.cleanup()
  }
})
