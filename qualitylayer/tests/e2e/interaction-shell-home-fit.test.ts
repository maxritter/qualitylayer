import { expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("Home keeps compact destination rows inside both columns and opens the exact task", async () => {
  const repo = await tmpRepo()
  repo.env.CODEX_THREAD_ID = "home-name-fit"
  const title = "Check that a long task name stays inside its Home phase row"
  let server: Awaited<ReturnType<typeof startCockpit>> | undefined
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined
  try {
    expect(
      (await repo.run(["task", "start", "verify Home name fit", "--title", title])).json.ok,
    ).toBe(true)
    server = await startCockpit(repo)
    browser = await launchChrome(present(findChrome(), "a Chrome install"), {
      window: { width: 1280, height: 1000 },
      env: repo.env,
    })
    const page = await browser.open(`${server.base}/?token=${server.token}#/home`)
    await page.waitFor("document.querySelector('[data-testid=home] .hf-title')")
    for (const width of [1280, 390])
      for (const theme of ["light", "dark"]) {
        await page.viewport(width, 1000)
        await server.json("/api/config", { method: "PUT", body: JSON.stringify({ theme }) })
        await page.reload()
        await page.waitFor(`document.documentElement.dataset.theme === '${theme}'`)
        await page.waitFor("document.querySelector('[data-testid=home] .hf-title')")
        expect(
          await page.evaluate<boolean>(`(() => {
        const link = document.querySelector('[data-testid=home] .hf-title')
        const box = link.getBoundingClientRect()
        const container = link.closest(".hf-task").getBoundingClientRect()
        return box.left >= container.left && box.right <= container.right + 1 && link.scrollWidth <= link.clientWidth + 1
      })()`),
        ).toBe(true)
        expect(
          await page.evaluate<string>(
            "document.querySelector('[data-testid=home] .hf-title').textContent",
          ),
        ).toBe(title)
        if (process.env.QUALITYLAYER_SHELL_SHOTS)
          await Bun.write(
            join(process.env.QUALITYLAYER_SHELL_SHOTS, `home-name-${width}-${theme}.png`),
            await page.screenshot(),
          )
      }
    await page.click("[data-testid=home] .hf-task")
    await page.waitFor("document.querySelector('[data-testid=task-view]')")
    expect(
      await page.evaluate<string>("document.querySelector('[data-testid=task-head]').textContent"),
    ).toContain(title)
    expect(page.errors).toEqual([])
  } finally {
    await browser?.close()
    await server?.kill()
    repo.cleanup()
  }
})
