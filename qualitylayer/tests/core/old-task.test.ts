// A task that 16.0 left in the build, with its headed points, its agents' files and its cards, goes on
// here, also from an open review; and a session that still knows only 16.0's commands is led on by each.

import { afterAll, expect, test } from "bun:test"
import { cp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { buildCmd } from "../../src/cli/commands/build.ts"
import { oldCommand, verifyCmd } from "../../src/cli/commands/old-commands.ts"
import { record } from "../../src/core/gate/gate.ts"
import { buildRevision, gateRevision } from "../../src/core/gate/revision.ts"
import { proofRows } from "../../src/core/stop/proof-rows.ts"
import { writeStepFiles } from "../../src/core/stop/step-files.ts"
import { passStanding, receiptPath, withoutJudgePath } from "../../src/core/verification.ts"
import { approve, cleanWorlds, planned, unwrap, world } from "../helpers/stopWorld.ts"

const OLD = join(import.meta.dir, "../fixtures/standard-16/task")
afterAll(cleanWorlds)

test("a task of 16.0 goes on, an old session's commands lead it on, and a check that ended is not run again", async () => {
  const w = await world()
  const { task } = await planned(w, await Bun.file(join(OLD, "01-plan.md")).text())
  await cp(join(OLD, "agents"), join(task.dir, "agents"), { recursive: true })
  // Its project checks stand in the agents' file: the first is green, the second red once.
  const checks = join(task.dir, "agents/01-plan.md")
  const own = (await Bun.file(checks).text()).replace(
    "`bun test`\n",
    "`echo ran >> ../first` · `test -f ../ready`\n",
  )
  await writeFile(checks, own)
  await approve(w, task.slug)
  await writeFile(join(w.cwd, "app.ts"), "export const version = '1.2.3'\n")
  type Said = { kind: string; missing: { id: string }[] }
  const say = async (given: ReturnType<typeof verifyCmd>) => unwrap(await given) as Said
  const old = (name: string, ...args: string[]) => say(oldCommand(name)(w.ctx, args))

  for (const [name, ...args] of [
    ["card", "T1"],
    ["brief", "--slice", "1"],
    ["check", "task", "T1"],
  ])
    expect(JSON.stringify(await old(name as string, ...args))).toContain("qualitylayer done")
  expect(JSON.stringify(await say(buildCmd(w.ctx, ["start"])))).toContain(task.slug)
  // The step proves the point it stood for.
  await old("check", "step", "A1", "--", "grep -q 1.2.3 app.ts")
  const first = await say(buildCmd(w.ctx, ["done"]))
  expect(first).toMatchObject({ kind: "missing" })
  expect(first.missing.map(({ id }) => id)).toEqual(["check:test -f ../ready", "point:2"])
  await old("check", "step", "A2", "--", "test -f app.ts")
  await writeFile(join(w.root, "ready"), "")
  expect(await say(verifyCmd(w.ctx, ["judge"]))).toMatchObject({ kind: "ready" })
  expect(await Bun.file(join(w.root, "first")).text()).toBe("ran\n")

  // The same review as 16.0 opened it: its reviewer's receipt instead of what `done` recorded.
  const load = () => w.load(task.slug)
  const receipt = async () => ({
    revision: await buildRevision(w.ctx, await load()),
    inputs: { plan: await gateRevision(w.ctx, await load(), "01-plan.md", { agents: true }) },
  })
  await writeFile(receiptPath(task), JSON.stringify(await receipt()))
  const page = join(task.dir, "03-verify.md")
  await cp(join(OLD, "../verify.md"), page)
  await writeFile(join(task.dir, "agents/03-verify.md"), "# Verify\n")
  for (const file of [withoutJudgePath(task), join(task.runtimeDir, "points.json")]) await rm(file)
  expect(await passStanding(w.ctx, await load())).toEqual({ stands: true })
  // The person asks for a change: what is shown then is what was proven here, not 16.0's records.
  unwrap(await record(w.ctx, await load(), "changes", { by: "cockpit", remark: "Name it better" }))
  await writeFile(join(w.cwd, "app.ts"), "export const appVersion = '1.2.3'\n")
  expect((await passStanding(w.ctx, await load())).stands).toBe(false)
  for (const step of ["A1", "A2"])
    await old("check", "step", step, "--", "grep -q appVersion app.ts")
  expect(await say(buildCmd(w.ctx, ["done"]))).toMatchObject({ kind: "ready" })
  // Its text is of this round too; what 16.0 wrote is kept beside the records.
  expect(await Bun.file(page).text()).toContain("`test -f ../ready`: passed")
  expect(await Bun.file(join(task.dir, "records/verify-16.0.md")).text()).toBe(
    await Bun.file(join(OLD, "../verify.md")).text(),
  )
  // What a person puts in its place afterwards stays, and so does the kept text.
  await writeFile(page, "My own words\n")
  await writeStepFiles(w.ctx, await load())
  expect(await Bun.file(page).text()).toBe("My own words\n")
  expect((await proofRows(w.ctx, await load())).map(({ state }) => state)).toEqual([
    "proven",
    "proven",
  ])
})
