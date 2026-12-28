// What it cost for a task whose session ran on Fable 5.1 (Done means 8, scenario 8 step 2): the
// App's cost reads the session's real transcript, prices every line at Fable 5.1's list price,
// and the dialog shows a dollar figure for the session with no unpriced tokens. A screenshot of the
// dialog goes to `QUALITYLAYER_EVIDENCE_DIR` when it is set.

import { expect, test } from "bun:test"
import { join } from "node:path"
import type { TaskCost } from "../../src/core/cost/labels.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { pickMore } from "../helpers/task-menu.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const FIXTURE = join(import.meta.dir, "../fixtures/transcripts/fable/fable-5-1.jsonl")

test("What it cost prices a Fable 5.1 session in dollars, with no unpriced tokens", async () => {
  const repo = await tmpRepo()
  const trace = await runAgent(repo, "add a flag", { gate: leaveAtPlan })
  const server = await startCockpit(repo)
  try {
    const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
    const id = tasks[0]?.id ?? ""
    const runtime = join(
      repo.home,
      ".qualitylayer/projects",
      id.split("~")[0] ?? "",
      "tasks",
      trace.taskSlug,
    )
    // The task's session is the Fable 5.1 transcript, written as Claude Code keeps it.
    await Bun.write(
      join(runtime, "cost-sessions.json"),
      JSON.stringify([{ agent: "claude-code", id: "fable-session", at: 1 }]),
    )
    const checkout = await repo.git(["rev-parse", "--show-toplevel"])
    const rows = (await Bun.file(FIXTURE).text()).trim().split("\n")
    const start = Date.now() - 60_000
    await Bun.write(
      join(repo.home, ".claude/projects/-repo/fable-session.jsonl"),
      rows
        .map((line, index) => {
          const row = JSON.parse(line)
          row.cwd = checkout
          row.timestamp = new Date(start + index * 2_000).toISOString()
          return JSON.stringify(row)
        })
        .join("\n"),
    )

    const cost = (await server.json(`/api/tasks/${encodeURIComponent(id)}/cost`)).cost as TaskCost
    const sessions = cost.steps.flatMap((s) => (s.session !== null ? [s.session] : []))
    const fable = sessions.filter((s) => s.model === "claude-fable-5-1")
    expect(fable.length).toBeGreaterThan(0)
    for (const session of fable) {
      expect(session.modelLabel).toContain("Fable 5.1")
      expect(session.usd).toBeGreaterThan(0)
    }
    expect(cost.total.usd).toBeGreaterThan(0)
    expect(cost.missing).toBe(0)

    const chrome = findChrome()
    if (chrome === null) throw new Error("Chrome is required")
    const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
    try {
      const page = await browser.open(
        `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}`,
      )
      await page.waitFor("document.querySelector('[data-testid=\"task-view\"]')")
      await pickMore(page, "What it cost")
      await page.waitFor("document.querySelector('[data-testid=\"cost-total\"]')")
      await page.evaluate(
        "document.querySelectorAll('[data-testid=cost-steps] button[aria-expanded=false]').forEach(button=>button.click())",
      )
      const panel = await page.evaluate<string>(
        "document.querySelector('[data-testid=\"cost-panel\"]').textContent",
      )
      expect(panel).toContain("Fable 5.1")
      expect(panel).toMatch(/\$\d+\.\d\d/)
      expect(panel.toLowerCase()).not.toContain("unpriced")
      expect(panel.toLowerCase()).not.toContain("price unknown")
      const evidence = process.env.QUALITYLAYER_EVIDENCE_DIR
      if (evidence !== undefined)
        await Bun.write(join(evidence, "fx-scenario-8-fable-cost.png"), await page.screenshot())
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
    }
  } finally {
    await server.kill()
    repo.cleanup()
  }
})
