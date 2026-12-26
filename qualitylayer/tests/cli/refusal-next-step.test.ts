// A command that is refused says what to do next: the name that was meant, or the command that lists them.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { memoryCmd } from "../../src/cli/commands/memory.ts"
import { openSharedCmd } from "../../src/cli/commands/open-shared.ts"
import { projectsCmd } from "../../src/cli/commands/projects.ts"
import { settingsCmd } from "../../src/cli/commands/settings.ts"
import { taskCmd } from "../../src/cli/commands/task.ts"
import { renderText } from "../../src/cli/output.ts"
import type { Result } from "../../src/ctx.ts"
import { cleanWorlds, type World, world } from "../helpers/stopWorld.ts"

let w: World
beforeAll(async () => {
  w = await world()
})
afterAll(cleanWorlds)

const refused = (result: Result<unknown>) => {
  expect(result.ok).toBe(false)
  return renderText(result)
}

test("a name that is nowhere comes with the command that lists them", async () => {
  expect(refused(await settingsCmd(w.ctx, ["get", "nosuch.key"]))).toContain(
    "`qualitylayer settings get`",
  )
  expect(refused(await taskCmd(w.ctx, ["rename", "nope", "Better"]))).toContain(
    "`qualitylayer tasks`",
  )
  expect(refused(await memoryCmd(w.ctx, ["read", "nope"]))).toContain("`qualitylayer memory list`")
})

test("a folder or a file that is not there is said in words", async () => {
  const folder = refused(await projectsCmd(w.ctx, ["add", "nowhere"]))
  expect(folder).toContain(`There is no folder at ${join(w.cwd, "nowhere")}.`)
  const file = refused(await openSharedCmd(w.ctx, ["nothere.html"]))
  expect(file).toContain(`There is no file at ${join(w.cwd, "nothere.html")}.`)
  expect(folder + file).not.toContain("ENOENT")
})

test("a folder without a repository comes with the command that makes one", async () => {
  await mkdir(join(w.root, "my fresh"))
  expect(refused(await projectsCmd(w.ctx, ["add", "../my fresh"]))).toContain(
    "qualitylayer projects add '../my fresh' --init",
  )
})

test("a building block that is not there comes with the name that was meant", async () => {
  const pages = join(w.cwd, ".qualitylayer/pages")
  await mkdir(pages, { recursive: true })
  const validate = async (block: string) => {
    await writeFile(join(pages, "plan.md"), `# Plan\n\n## Threats (block: ${block})\n`)
    return refused(await factoryCmd(w.ctx, ["validate"]))
  }
  const list = "`qualitylayer component list --kind plan-block` shows every name."
  expect(await validate("ql/plan/threat-matrx")).toContain(
    `fix: Did you mean ql/plan/threat-matrix? ${list}`,
  )
  expect(await validate("ql/plan/nothing-like-it")).toContain(`fix: ${list}`)
})

test("a built-in factory named without ql/ is told by its name", async () => {
  for (const command of ["show", "copy"])
    expect(refused(await factoryCmd(w.ctx, [command, "bugfix"]))).toContain(
      "The built-in one is ql/bugfix",
    )
  expect(refused(await factoryCmd(w.ctx, ["show", "nope"]))).not.toContain("built-in")
})

test("a new factory says how the team gets it", async () => {
  const made = async (name: string) => renderText(await factoryCmd(w.ctx, ["init", name]))
  expect(await made("ours")).toContain("Commit .qualitylayer/factories/ours/ to share it.")
  await writeFile(join(w.cwd, ".gitignore"), ".qualitylayer/\n")
  expect(await made("theirs")).toContain("`qualitylayer factory check-ignore theirs --apply`")
})
