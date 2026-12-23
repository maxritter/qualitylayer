import { expect, test } from "bun:test"
import { copyFile, mkdir, readdir } from "node:fs/promises"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("switching cached tasks does not load the previous task's record artifact under the new task", async () => {
  const repo = await tmpRepo()
  const trace = await runAgent(repo, "first task", { gate: leaveAtPlan })
  const first = join(repo.repo, "docs/plans", trace.taskSlug)
  const secondSlug = `${trace.taskSlug}-second`
  const second = join(repo.repo, "docs/plans", secondSlug)
  await mkdir(second, { recursive: true })
  for (const file of await readdir(first))
    if (file.endsWith(".md")) await copyFile(join(first, file), join(second, file))
  const discuss = await Bun.file(join(second, "01-plan.md")).text()
  await Bun.write(
    join(second, "01-plan.md"),
    discuss.replace("title: first task", "title: second task"),
  )
  await Bun.write(
    join(first, "01-discuss-research.md"),
    "# First research\n\n## Evidence\n\n```artifact\nartifacts/first-only.html\n```\n",
  )
  await Bun.write(join(first, "artifacts/first-only.html"), "<h1>First artifact</h1>")
  await Bun.write(
    join(second, "01-discuss-research.md"),
    "# Second research\n\n## Evidence\n\nNo artifact belongs to this record.\n",
  )
  const server = await startCockpit(repo)
  const tasks = (await server.json("/api/tasks")).tasks as { id: string; slug: string }[]
  const firstId = tasks.find((task) => task.slug === trace.taskSlug)?.id ?? ""
  const secondId = tasks.find((task) => task.slug === secondSlug)?.id ?? ""
  expect(firstId).not.toBe("")
  expect(secondId).not.toBe("")
  const chrome = findChrome()
  if (chrome === null) throw new Error("Chrome is required")
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(secondId)}/01-discuss-research.md`,
    )
    await page.waitFor("document.querySelector('.page h1')?.textContent==='Second research'")
    await page.evaluate(
      `location.hash=${JSON.stringify(`#/task/${encodeURIComponent(firstId)}/01-discuss-research.md`)}`,
    )
    await page.waitFor("document.querySelector('iframe')")
    await Bun.sleep(250)
    expect(page.errors).toEqual([])
    await page.evaluate(
      `(() => {const original=window.fetch;window.fetch=async (...args)=>{if(String(args[0]).includes(${JSON.stringify(encodeURIComponent(secondId))})&&String(args[0]).includes('/doc/'))await new Promise(resolve=>setTimeout(resolve,250));return original(...args)}})()`,
    )
    await page.evaluate(
      `location.hash=${JSON.stringify(`#/task/${encodeURIComponent(secondId)}/01-discuss-research.md`)}`,
    )
    await page.waitFor("document.querySelector('.page h1')?.textContent==='Second research'")
    await Bun.sleep(350)
    expect(
      page.requests.filter(
        (url) => url.includes(encodeURIComponent(secondId)) && url.includes("first-only"),
      ),
    ).toEqual([])
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
