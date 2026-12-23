// A task folder that cannot be read is met by every Board computation, each often its own process:
// crash.log says it once, names the file to repair, and says it again when that file changed.
import { afterEach, expect, test } from "bun:test"
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const src = (file: string) => JSON.stringify(join(import.meta.dir, "../../src", file))

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-broken-task-")))
  roots.push(root)
  const home = join(root, "state")
  const checkout = join(root, "checkout")
  const plan = (slug: string) => join(checkout, "docs", "plans", slug, "01-plan.md")
  await mkdir(join(home, "projects", "p"), { recursive: true })
  await writeFile(
    join(home, "projects", "p", "project.json"),
    JSON.stringify({ id: "p", name: "P", paths: [checkout], lastSeen: 1 }),
  )
  const write = async (slug: string, text: string) => {
    await mkdir(join(checkout, "docs", "plans", slug), { recursive: true })
    await writeFile(plan(slug), text)
  }
  /** One process that reads every task `times` times. */
  const board = async (times = 1) => {
    const code = `import { realCtx } from ${src("ctx.ts")}
import { listAllTasks } from ${src("server/api.ts")}
const ctx = realCtx()
for (let i = 0; i < ${times}; i++) await listAllTasks(ctx)`
    const child = Bun.spawn([process.execPath, "-e", code], {
      cwd: root,
      env: { HOME: root, USERPROFILE: root, PATH: process.env.PATH, QUALITYLAYER_HOME: home },
      stderr: "pipe",
    })
    expect(await new Response(child.stderr).text()).toBe("")
    expect(await child.exited).toBe(0)
  }
  const log = async () =>
    (await readFile(join(home, "crash.log"), "utf8")).split("\n").filter((line) => line !== "")
  return { write, plan, board, log }
}

test("one line per broken folder over many reads and processes, naming the file", async () => {
  const f = await fixture()
  await f.write("2026-11-11-unclosed", "---\nstage: plan\n\n# Plan\n")
  await f.write("2026-11-12-plain", "# Only a heading\n")
  await f.board(3)
  await f.board()
  const lines = await f.log()
  expect(lines).toHaveLength(2)
  expect(lines[0]).toMatch(
    /task folder 2026-11-11-unclosed unreadable, repair 01-plan\.md \[[0-9a-f]{8}\] \(TaskUnreadable: the front matter has no closing fence\)/,
  )
  expect(lines[1]).toMatch(/2026-11-12-plain unreadable, repair 01-plan\.md .*no front matter/)
}, 60_000)

test("a changed file that is still broken is told once more", async () => {
  const f = await fixture()
  await f.write("2026-11-11-unclosed", "---\nstage: plan\n")
  await f.board()
  await appendFile(f.plan("2026-11-11-unclosed"), "branch: main\n")
  await f.board()
  await f.board()
  expect(await f.log()).toHaveLength(2)
}, 60_000)
