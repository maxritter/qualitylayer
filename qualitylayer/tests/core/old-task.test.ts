// A task that 16.0 left in the build, with its headed points, its agents' files and its cards, goes on
// here; and a session that still knows only 16.0's commands is led on by each of them.

import { afterAll, expect, test } from "bun:test"
import { cp, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { buildCmd } from "../../src/cli/commands/build.ts"
import { oldCommand, verifyCmd } from "../../src/cli/commands/old-commands.ts"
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
})
