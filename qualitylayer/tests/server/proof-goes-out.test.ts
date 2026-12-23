// What leaves the App about a result says what the App says of it: the rows of proof come with the
// facts that qualify them (moved code, checks not run) in the exported page, the pull request and
// 03-verify.md, also when the person approves while the agents check the change again.

import { expect, test } from "bun:test"
import { join } from "node:path"
import { ensureFinalReview } from "../../src/core/gate/gate.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { refreshPages } from "../../src/core/pages/refresh.ts"
import { bodyFilePath, describeChange } from "../../src/core/ship/pr-body.ts"
import { stopViews } from "../../src/core/stop/views.ts"
import type { Task } from "../../src/core/task/store.ts"
import { postGate } from "../../src/server/api.ts"
import { documentExportInput } from "../../src/server/document-export.ts"
import { verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

const PAGE = `<!doctype html><html lang="en"><body><main><h1>Say the version</h1>
<p>The command line now says which build it is.</p><section data-ql-proof></section></main></body></html>`

type Fixture = Awaited<ReturnType<typeof verifyFixture>>

/** A review the person has open, with its result page. */
async function reviewed(page: string | null) {
  const f = await verifyFixture()
  await f.judge()
  await writeAgentVerify(f)
  const task = await f.reload()
  await f.ctx.fs.writeFile(
    join(f.ctx.home, "projects", task.repoId, "project.json"),
    JSON.stringify({ id: task.repoId, paths: [task.repoRoot], name: "fixture" }),
  )
  if (page !== null) await f.ctx.fs.writeFile(join(task.dir, "artifacts/page-verify.html"), page)
  const gate = await ensureFinalReview(f.ctx, task)
  if (!gate?.id) throw new Error("Missing Review")
  const approve = { decision: "approved", gateId: gate.id, revision: gate.revision }
  return { ...f, id: `${task.repoId}~${task.slug}`, approve }
}

async function recheck(f: Fixture) {
  f.commitCode()
  await f.recordChecks()
  expect((await verifyVerbCmd(f.ctx, "recheck")).ok).toBe(true)
}

const MOVED = /^2 of 2 proven.*, the code changed since commit head$/m
const wordsOf = async (f: Fixture, task: Task) =>
  (await stopViews(f.ctx, task)).verify?.facts?.words ?? ""

for (const [name, page] of [
  ["a drawn page", PAGE],
  ["no page", null],
] as const)
  test(`approving while the code is checked again never claims proof for it, with ${name}`, async () => {
    const f = await reviewed(page)
    await recheck(f)
    const open = await f.reload()
    const words = await wordsOf(f, open)
    expect(words).toMatch(MOVED)
    const body = await describeChange(f.ctx, open)
    expect(body).toContain(`## How it was proven\n\n${words}\n\n- `)

    expect((await postGate(f.ctx, f.id, f.approve)).ok).toBe(true)
    const shipped = await f.reload()
    expect(shipped.stage).toBe("shipped")
    // The closing wrote it before its own record was there to read, and it stands the same after.
    const written = await f.ctx.fs.readFile(bodyFilePath(shipped))
    expect(written).toMatch(MOVED)
    expect(await describeChange(f.ctx, shipped)).toBe(written)
    expect(await f.ctx.fs.readFile(join(shipped.dir, "03-verify.md"))).toContain(
      "passed on commit head; the code changed since",
    )
  })

test("an exported page carries the facts line with its rows, and a Plan's page has none", async () => {
  const f = await reviewed(PAGE)
  await recheck(f)
  const task = await f.reload()
  const words = await wordsOf(f, task)
  const input = await documentExportInput(f.ctx, task, "verify", "html")
  if (!input.ok) throw new Error(input.error.message)
  expect(input.data.pages[0]?.html).toContain(`<h2>How it was proven</h2><p>${words}</p><table`)
  await f.ctx.fs.writeFile(join(task.dir, "artifacts/page-plan.html"), PAGE)
  const plan = await documentExportInput(f.ctx, task, "plan", "html")
  if (!plan.ok) throw new Error(plan.error.message)
  expect(plan.data.pages[0]?.html).toContain("<table")
})

test("03-verify.md says which checks did not run, in the words of the facts line", async () => {
  const f = await reviewed(null)
  const task = await f.reload()
  const path = join(task.runtimeDir, "checks.json")
  const [ran] = JSON.parse(await f.ctx.fs.readFile(path))
  const missed = { ...ran, command: "npm audit", exit: null, ran: false, notRun: "npm is missing" }
  await f.ctx.fs.writeFile(path, JSON.stringify([ran, missed]))
  const notRun = "1 check not run"
  expect(await wordsOf(f, task)).toBe(`2 of 2 proven, ${notRun}`)
  await refreshPages(f.ctx, task)
  expect(await f.ctx.fs.readFile(join(task.dir, "03-verify.md"))).toContain(
    `<!-- ql:code -->\nAll 2 points pass · ${notRun}`,
  )
  expect(await describeChange(f.ctx, task)).toContain(notRun)
})
