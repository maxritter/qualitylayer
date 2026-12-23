import { afterEach, expect, test } from "bun:test"
import { type Item, openCount } from "../../src/core/items.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { type PlanControlTask, planControlsScript } from "../helpers/launch-options.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo | null = null
let server: Cockpit | null = null
afterEach(async () => {
  await server?.kill()
  repo?.cleanup()
})
const chrome = findChrome()

test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "answered free Plan feedback retains its thread without blocking the binary-backed reader approval",
  async () => {
    await ensureBuilt()
    repo = await tmpRepo()
    const trace = await runAgent(repo, "add a --version flag", {
      gate: leaveAtPlan,
    })
    server = await startCockpit(repo)
    const task = ((await server.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
      (entry) => entry.slug === trace.taskSlug,
    )
    if (!task) throw new Error("fixture task was not listed")
    const route = `/api/tasks/${encodeURIComponent(task.id)}`
    const browser = await launchChrome(chrome as string, { window: { width: 1440, height: 900 } })
    try {
      const page = await browser.open(
        `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}/01-plan.md`,
      )
      await page.waitFor("document.querySelector('[data-testid=plan-review-actions]')")
      // The Plan header's Give feedback is gone (marks go to the agent through QuickAsk); a free
      // remark still reaches the agent as a comment with the changes decision, as the App's route sends it.
      expect(
        await page.evaluate<boolean>(
          "![...document.querySelectorAll('[data-testid=plan-review-actions] button')].some(b => b.textContent.trim() === 'Give feedback')",
        ),
      ).toBe(true)
      const put = await server.api(`${route}/comments`, {
        method: "PUT",
        body: JSON.stringify({
          doc: "01-plan.md",
          comments: [{ quote: "", remark: "Looks good! Just testing the feedback button." }],
        }),
      })
      expect(put.status).toBe(200)
      const sent = await server.api(`${route}/gate`, {
        method: "POST",
        body: JSON.stringify({ decision: "changes" }),
      })
      expect(sent.status).toBe(200)
      const delivered = await repo.run(["comments", "take"])
      const feedback = (delivered.json.comments as { id: string; remark: string }[]).find(
        (comment) => comment.remark.includes("testing the feedback"),
      )
      if (!feedback) throw new Error("feedback was not delivered with the changes decision")
      const answer = "Feedback received. No change requested; the Plan is ready for your approval."
      const resolved = await repo.run(["comments", "resolve", feedback.id, "--answer", answer])
      expect(resolved.code).toBe(0)
      expect((await repo.run(["gate", "open", "plan"])).code).toBe(0)
      const interaction = (await server.json(`${route}/interaction`)).interaction as {
        turn: { items: Item[] }
      }
      expect(openCount(interaction.turn.items)).toBe(0)
      const thread = await server.json(`${route}/interaction/docs/threads`)
      expect(JSON.stringify(thread)).toContain(feedback.id)
      expect(JSON.stringify(thread)).toContain(answer)
      await page.reload()
      await page.waitFor("document.querySelector('[data-testid=plan-review-actions]')")
      const planTask = (await server.json(route)).task as PlanControlTask
      await page.waitFor(planControlsScript(planTask, true))
      expect(await page.evaluate<boolean>(planControlsScript(planTask, true))).toBe(true)
      expect(
        await page.evaluate<boolean>(
          "document.body.textContent.includes('choice still needs your answer')",
        ),
      ).toBe(false)
      expect(page.errors).toEqual([])
      expect((await repo.run(["status"])).json.task).toMatchObject({ stage: "plan" })
    } finally {
      await browser.close()
    }
  },
)
