// External needs remain unverified; the guarded note API accepts no secret and supplies no check evidence.
import { afterEach, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let cockpit: Cockpit | null = null
beforeAll(ensureBuilt)
afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  repo?.cleanup()
})

type NeedTask = {
  stage: string
  gate: { id: string; decision: string }
  live: { needs: { for: string; state: string; set: { note: string } | null }[] }
}

test("external needs stay read-only in the step pages while safe notes reach the CLI once without approving or verifying", async () => {
  const executable = findChrome()
  if (executable === null) {
    expect(process.env.QUALITYLAYER_REQUIRE_RENDER).not.toBe("1")
    return
  }
  repo = await tmpRepo()
  const trace = await runAgent(repo, "add a --version flag", {
    answers: "app",
    build: true,
    gate: (target) => (target === "final" ? "leave" : "approve"),
  })
  const recorded = await repo.run([
    "need",
    "A Stripe test key for slice 1. Slice 1 charges a test card; the agent has no Stripe account.",
    "--for",
    "T1",
    "--check",
    "STRIPE_TEST_SECRET_KEY",
    "--step",
    "Open the Stripe dashboard in test mode and copy the secret key",
  ])
  expect(recorded.json.ok).toBe(true)
  cockpit = await startCockpit(repo)
  const server = cockpit
  const task = ((await cockpit.json("/api/tasks")).tasks as { id: string; stage: string }[]).find(
    (entry) => entry.stage === "verify",
  )
  if (!task) throw new Error("The normal fixture did not reach its final approval")
  const route = `/api/tasks/${encodeURIComponent(task.id)}`
  const read = async () => (await server.json(route)).task as NeedTask
  const before = await read()
  expect(before.live.needs).toContainEqual(
    expect.objectContaining({ for: "T1", state: "open", set: null }),
  )
  const verifyPath = join(taskFolder(repo.repo, trace.taskSlug), "03-verify.md")
  const checksPath = join(
    repo.home,
    ".qualitylayer",
    "projects",
    task.id.split("~")[0] ?? "",
    "tasks",
    trace.taskSlug,
    "checks.json",
  )
  const checks = await Bun.file(checksPath).text()
  const browser = await launchChrome(executable, { window: { width: 1440, height: 900 } })
  try {
    const page = await browser.open(
      `${cockpit.base}/?token=${cockpit.token}#/task/${encodeURIComponent(task.id)}/checkpoint`,
    )
    await page.waitFor("document.querySelector('[data-testid=step-page][data-step=implement]')")
    expect((await read()).live.needs).toContainEqual(
      expect.objectContaining({ for: "T1", state: "open", set: null }),
    )
    expect(
      await page.evaluate<number>(
        "document.querySelectorAll('[data-testid=need-note], [data-testid=need-done], [data-testid=need-set-now]').length",
      ),
    ).toBe(0)
    await page.evaluate(
      `location.hash=${JSON.stringify(`#/task/${encodeURIComponent(task.id)}/verify`)}`,
    )
    await page.waitFor("document.querySelector('[data-testid=step-page][data-step=verify]')")
    // The review turns to the person with everything finished: no list of unverified work and no need controls.
    await page.waitFor("document.querySelector('[data-testid=review-approval-actions]')")
    expect(
      await page.evaluate<number>(
        "document.querySelectorAll('[aria-label=\"Unverified work\"]').length",
      ),
    ).toBe(0)
    expect(
      await page.evaluate<number>(
        "document.querySelectorAll('[data-testid=need-note], [data-testid=need-done], [data-testid=need-set-now]').length",
      ),
    ).toBe(0)
    // Capture the evidence independently from the generated overall Verify summary.
    const evidence = await Bun.file(verifyPath).text()
    const rejected = await cockpit.api(`${route}/needs/T1/set`, {
      method: "POST",
      body: JSON.stringify({ note: "here: 8f3Kq9ZpL2mXv7RtY4wB1nC6hJ0sD5aE" }),
    })
    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toMatchObject({ ok: false, error: { code: "bad_args" } })
    expect((await read()).live.needs).toContainEqual(
      expect.objectContaining({ for: "T1", state: "open", set: null }),
    )
    const accepted = await cockpit.api(`${route}/needs/T1/set`, {
      method: "POST",
      body: JSON.stringify({ note: "In .env.local, the test-mode key" }),
    })
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toMatchObject({
      ok: true,
      need: { for: "T1", state: "set", set: { note: "In .env.local, the test-mode key" } },
    })
    const after = await read()
    expect(after.stage).toBe("verify")
    expect(after.gate).toMatchObject({ id: before.gate.id, decision: "pending" })
    expect(after.live.needs).toContainEqual(
      expect.objectContaining({
        for: "T1",
        state: "set",
        set: expect.objectContaining({ note: "In .env.local, the test-mode key" }),
      }),
    )
    const afterEvidence = await Bun.file(verifyPath).text()
    const summary = /<!-- ql:code -->[\s\S]*?<!-- \/ql:code -->/g
    expect([...evidence.matchAll(summary)]).toHaveLength(1)
    expect([...afterEvidence.matchAll(summary)]).toHaveLength(1)
    expect(afterEvidence.replace(summary, "")).toBe(evidence.replace(summary, ""))
    expect(afterEvidence.match(summary)?.[0]).toContain("2 points pass")
    expect(await Bun.file(checksPath).text()).toBe(checks)
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
  }
  expect((await repo.run(["next", "--json"])).json.needs_set).toBeUndefined()
  const heard = await repo.run(["brief", "verify", "--json"])
  expect(heard.json.needs_set).toEqual([
    { for: "T1", note: "In .env.local, the test-mode key", check: "STRIPE_TEST_SECRET_KEY" },
  ])
  expect(String(heard.json.instructions)).toContain("The person set what T1 needs")
  expect((await repo.run(["brief", "verify", "--json"])).json.needs_set).toBeUndefined()
})
