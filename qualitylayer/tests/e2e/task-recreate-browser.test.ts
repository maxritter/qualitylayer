import { beforeAll, expect, test } from "bun:test"
import { writeConfig } from "../../src/core/config.ts"
import { acquireRunLeases } from "../../src/core/run/lease.ts"
import { createRun, readRun } from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome, launchChrome, skipAppTour } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { pickMore } from "../helpers/task-menu.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(ensureBuilt)

test("archiving a running workflow task confirms Stop and archive, stops the run, and releases its lease", async () => {
  const fixture = await tmpRepo()
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required for the archive-running-task regression")
  const server = await startCockpit(fixture)
  const browser = await launchChrome(chrome, {
    window: { width: 1600, height: 1000 },
    env: fixture.env,
  })
  try {
    const started = await fixture.run(["task", "start", "fix pinch-zoom bounds", "--app"])
    expect(started.code).toBe(0)
    const tasks = (await server.json("/api/tasks")).tasks as { id: string; slug: string }[]
    const task = tasks.find((entry) => entry.slug === started.json.task)
    if (!task) throw new Error("The fixture task must be registered")
    const ctx = realCtx({ env: fixture.env, cwd: fixture.repo })
    await writeConfig(ctx, {
      otherAgent: { program: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"] },
    })

    const page = await browser.open(`${server.base}/?token=${server.token}`)
    await skipAppTour(page)
    const run = await page.evaluate<{ id: string }>(
      `fetch('/api/agent-runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agent: 'other',
          cwd: ${JSON.stringify(fixture.repo)},
          purpose: { kind: 'task', task: ${JSON.stringify(task.id)}, phase: 'planning' },
          idempotencyKey: 'browser-277-live',
          works: 'checkout',
          settings: { perm: 'own' },
        }),
      }).then(async (r) => {
        if (!r.ok) throw new Error('start failed: ' + r.status + ' ' + await r.text())
        const data = await r.json()
        return data.run ?? data
      })`,
    )
    await page.evaluate(
      `location.href = ${JSON.stringify(`${server.base}/#/task/${encodeURIComponent(task.id)}`)}`,
    )
    await page.evaluate("location.reload()")
    const triggerArchive = () => pickMore(page, "Archive")
    await page.waitFor("!!document.querySelector('[data-testid=task-more]')")
    // Wait until the live run is reflected in the UI (RunProvider loaded /api/agent-runs).
    await page.waitFor(
      "!!document.querySelector('[data-testid=usage-foot]') || document.body.textContent.includes('Running')",
    )
    await triggerArchive()
    await page.waitFor(
      "[...document.querySelectorAll('[role=dialog] h2')].some(h => h.textContent.trim() === 'Stop and archive?')",
    )
    // Keep working leaves the task open and its live session still running.
    await page.evaluate(
      "[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Keep working').setAttribute('data-test-keep-working','true')",
    )
    await page.click("[data-test-keep-working]")
    await page.waitFor("!document.querySelector('[role=dialog]')")
    expect(readRun(ctx.home, run.id)?.status).toBe("running")

    // Confirming Stop and archive stops the real agent-host, releases the lease, and returns to Home.
    await triggerArchive()
    await page.waitFor(
      "[...document.querySelectorAll('[role=dialog] button')].some(b => b.textContent.trim() === 'Stop and archive')",
    )
    await page.evaluate(
      "[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Stop and archive').setAttribute('data-test-stop-archive','true')",
    )
    await page.click("[data-test-stop-archive]")
    await page.waitFor(
      "!location.hash.includes('/task/') && !document.querySelector('[role=dialog]')",
    )
    expect(readRun(ctx.home, run.id)).toBeNull()
    const afterRuns = (await server.json("/api/agent-runs")).runs as { status: string }[]
    expect(afterRuns.filter((r) => !["stopped", "failed"].includes(r.status))).toHaveLength(0)

    // A new task in the same checkout can now acquire the checkout lease cleanly.
    const nextRun = createRun(ctx.home, {
      agent: "opencode",
      cwd: fixture.repo,
      purpose: { kind: "new-task", request: "Fresh task after archive" },
      idempotencyKey: "browser-277-after",
    })
    await expect(
      acquireRunLeases(ctx, nextRun, { checkout: fixture.repo }),
    ).resolves.toBeUndefined()
  } finally {
    await browser.close()
    await server.kill()
    fixture.cleanup()
  }
})
