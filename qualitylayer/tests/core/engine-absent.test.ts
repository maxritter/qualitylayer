// A copy built from the readable source: `#engine` is engine-client/absent.ts there. The runner
// gives every test the real engine where it has one, so this starts Bun without that condition.

import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { NO_ENGINE } from "../../src/core/engine-client/absent.ts"

const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-engine-absent-")))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const files = () => readdirSync(root, { recursive: true }).map(String).sort()

async function inCopy(body: string): Promise<unknown> {
  const { BUN_OPTIONS: _, ...env } = process.env
  const source = join(import.meta.dir, "../../src")
  const script = `
    import { createTask as create } from "${source}/core/task/store.ts"
    import { startTask as start } from "${source}/core/task/startup.ts"
    import { realCtx } from "${source}/ctx.ts"
    const cwd = ${JSON.stringify(root)}
    const ctx = realCtx({ cwd, env: { ...process.env, HOME: cwd, QUALITYLAYER_HOME: cwd + "/home" } })
    const repo = { id: "copy", root: cwd, commonDir: cwd + "/.git" }
    const said = await (async () => { ${body} })()
    console.log("SAID " + JSON.stringify(said))
  `
  const child = Bun.spawn([process.execPath, "-e", script], {
    cwd: join(source, ".."),
    env,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [out, error] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  const line = out.split("\n").find((each) => each.startsWith("SAID "))
  if (line === undefined) throw new Error(error)
  return JSON.parse(line.slice(5))
}

test("a task that cannot run is refused in one plain sentence before any file is written", async () => {
  const before = files()
  const said = await inCopy(`
    const started = []
    for (const type of ["feature", "bugfix"]) {
      started.push((await start(ctx, repo, "Add a page", { type, script: true })).error.message)
      started.push(await create(ctx, repo, "Add a page", { type }).catch((e) => e.message))
    }
    return started
  `)
  expect(said).toEqual([NO_ENGINE, NO_ENGINE, NO_ENGINE, NO_ENGINE])
  expect(NO_ENGINE).toContain("built from source without the workflow engine")
  expect(NO_ENGINE).toContain("released App has it")
  expect(files()).toEqual(before)
})
