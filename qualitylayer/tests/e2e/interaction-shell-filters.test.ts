import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("the project filter scopes Home, navigation and the bell together", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const other = join(repo.root, "second-project")
  await mkdir(other)
  await repo.git(["init", "-b", "main"], other)
  await repo.git(["config", "user.name", "Fixture"], other)
  await repo.git(["config", "user.email", "fixture@example.test"], other)
  await Bun.write(join(other, "README.md"), "# Filter fixture\n")
  await repo.git(["add", "README.md"], other)
  await repo.git(["commit", "-m", "Initial fixture"], other)
  await repo.run(["task", "start", "shell alpha"], { env: { CODEX_THREAD_ID: "alpha" } })
  await repo.run(["task", "start", "shell beta"], {
    cwd: other,
    env: { CODEX_THREAD_ID: "", CLAUDE_CODE_SESSION_ID: "beta" },
  })
  const server = await startCockpit(repo)
  const browser = await launchChrome(present(findChrome(), "a Chrome install"), {
    window: { width: 1440, height: 1000 },
  })
  try {
    const tasks = (await server.json("/api/tasks")).tasks as {
      id: string
      title: string
      session: { agent: string } | null
      live?: { signals?: { agent?: string } }
    }[]
    const beta = tasks.find((task) => task.title.toLowerCase() === "shell beta")
    if (!beta) throw new Error("No actual beta task in the fixture API")
    expect(beta.live?.signals?.agent ?? beta.session?.agent).toBe("claude-code")
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(present(tasks[0], "tasks[0]").id)}`,
    )
    await page.waitFor("document.querySelector('[data-testid=task-view]')")
    await page.evaluate("location.hash='#/';true")
    await page.waitFor("document.querySelector('[data-testid=home]')")
    const betaRow = `[data-testid=home] .hf-task[data-task-id=${JSON.stringify(beta.id)}]`
    await page.waitFor(`document.querySelector(${JSON.stringify(betaRow)})`)
    expect(
      await page.evaluate<string>(
        `document.querySelector(${JSON.stringify(betaRow)}).querySelector('.hf-title').textContent`,
      ),
    ).toBe(beta.title)
    // The project filter is ⌘K's: choosing a project shows its tasks only; "Show every task" clears it.
    const box = "[data-testid=command-box]"
    const pick = async (query: string, label: string, shot?: string) => {
      await page.waitFor(`!document.querySelector('${box}')`)
      await page.evaluate(
        "window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:/Mac/.test(navigator.platform),ctrlKey:!/Mac/.test(navigator.platform),bubbles:true}));true",
      )
      await page.waitFor(`document.querySelector('${box} [role=combobox]')`)
      await page.type(`${box} [role=combobox]`, query)
      const option = `[...document.querySelectorAll('${box} [role=option]')].find(o=>o.querySelector('.q-cmd-label')?.textContent.startsWith(${JSON.stringify(label)}))`
      await page.waitFor(`!!${option}`)
      if (shot !== undefined && process.env.QUALITYLAYER_SHELL_SHOTS)
        await Bun.write(join(process.env.QUALITYLAYER_SHELL_SHOTS, shot), await page.screenshot())
      await page.evaluate(`${option}.setAttribute('data-pick','true');true`)
      await page.click("[data-pick]")
      await page.waitFor(`!document.querySelector('${box}')`)
    }
    await pick("second-project", "second-project", "shell-project-filter-1440-light.png")
    await page.waitFor(
      "document.querySelector('[data-testid=home]')?.textContent.includes('shell beta') && !document.querySelector('[data-testid=home]')?.textContent.includes('shell alpha')",
    )
    expect(
      await page.evaluate<string>("document.querySelector('[data-testid=sidebar]').textContent"),
    ).not.toContain("shell alpha")
    await page.waitFor("!document.querySelector('[role=menu]')")
    await page.evaluate(
      "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
    )
    await pick("Show every", "Show every task")
    await page.waitFor(
      "document.querySelector('[data-testid=home]')?.textContent.includes('shell beta') && document.querySelector('[data-testid=home]')?.textContent.includes('shell alpha')",
    )
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
