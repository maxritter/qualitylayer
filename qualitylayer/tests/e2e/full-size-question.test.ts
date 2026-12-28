import { expect, test } from "bun:test"
import { openReader } from "../helpers/app-by-selector.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { writePlanBody } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("a pending question keeps its choice label, badge and own-answer field usable in full-size reading", async () => {
  const repo = await tmpRepo()
  const start = await repo.run(["task", "start", "compact question"])
  const slug = String(start.json.task)
  await writePlanBody(repo.repo, slug)
  expect(
    (
      await repo.run([
        "question",
        "show",
        JSON.stringify({
          question: "Are the Problem and Done means right?",
          choices: ["Yes, write the Plan", "Not quite, change it"],
          recommended: 0,
        }),
      ])
    ).json.ok,
  ).toBe(true)
  const server = await startCockpit(repo)
  const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
  const chrome = findChrome()
  if (chrome === null) throw new Error("Chrome is required")
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 1000 } })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(tasks[0]?.id ?? "")}/01-plan.md`,
    )
    await page.waitFor("document.querySelector('[data-testid=focus-card]')")
    await openReader(page, "01-plan.md")
    await page.evaluate(
      "(() => {const button=[...document.querySelectorAll('[data-testid=task-steps] nav .tb-step')].find(button=>button.textContent.trim()==='Plan');button.setAttribute('data-return-question','true');button.scrollIntoView({block:'nearest',behavior:'instant'})})()",
    )
    await page.click("[data-return-question]")
    await page.waitFor(
      "document.querySelector('[data-testid=focus-card]')?.getBoundingClientRect().width > 0",
    )
    await page.evaluate(
      "document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))",
    )
    if (process.env.QUALITYLAYER_SHOT)
      await Bun.write(process.env.QUALITYLAYER_SHOT, await page.screenshot())
    const geometry = await page.evaluate<{
      label: number
      input: number
      badgeInside: boolean
      overlap: boolean
      unsureInside: boolean
    }>(`(() => {
      const choice=document.querySelector('[data-testid="focus-choice"][data-recommended="true"]');
      const label=choice.querySelector('.cl-label').getBoundingClientRect();
      const badge=choice.querySelector('.cl-rec').getBoundingClientRect();
      const input=document.querySelector('[data-testid="focus-own"]').getBoundingClientRect();
      const unsure=document.querySelector('[data-testid="focus-more"]').getBoundingClientRect();
      const card=document.querySelector('[data-testid=focus-card]').getBoundingClientRect();
        return {label:label.width,input:input.width,badgeInside:badge.right<=choice.getBoundingClientRect().right,overlap:label.left<badge.right && badge.left<label.right && label.top<badge.bottom && badge.top<label.bottom,unsureInside:unsure.right<=card.right};
    })()`)
    expect(geometry.label).toBeGreaterThanOrEqual(80)
    expect(geometry.input).toBeGreaterThanOrEqual(100)
    expect(geometry.badgeInside).toBe(true)
    expect(geometry.overlap).toBe(false)
    expect(geometry.unsureInside).toBe(true)
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
