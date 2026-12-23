// Which page on disk a stop shows. One that would show nothing, or that the App could not serve,
// leaves the plain document in its place, and the reply says what is wrong with it.

import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { templateText } from "#workflow"
import { fillArtifact } from "../../src/core/artifact/format.ts"
import { stopPageName } from "../../src/core/stop/names.ts"
import { readStopPage } from "../../src/core/stop/page.ts"
import { notedPage } from "../../src/core/stop/reply.ts"
import { planStop } from "../../src/core/stop/stops.ts"
import type { Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true })
})

async function world() {
  const dir = await mkdtemp(join(tmpdir(), "ql-page-shown-"))
  roots.push(dir)
  await mkdir(join(dir, "artifacts"))
  const ctx = realCtx({ cwd: dir, env: { HOME: dir, QUALITYLAYER_HOME: join(dir, "home") } })
  const task = { dir, runtimeDir: join(dir, "runtime"), type: "feature" } as Task
  const said = async () => {
    const reply = await notedPage(ctx, task, await planStop(ctx, task))
    if (reply === null) throw new Error("no stop")
    return reply
  }
  return { dir, ctx, task, said }
}

const page = (body: string) =>
  `<!doctype html><html><head><title>Page</title><style>p{color:red}</style></head><body><main>${body}<section data-ql-proof>typed rows</section></main></body></html>`

test("the untouched start of a page is no page yet; its first words, picture or script make it one", async () => {
  const { dir, ctx, task, said } = await world()
  const file = join(dir, "artifacts/page-plan.html")
  await writeFile(file, fillArtifact(templateText("page") ?? "", "Page plan", "A flag"))
  expect(await readStopPage(ctx, task, "plan")).toBeNull()
  expect((await said()).words).toContain("is not drawn yet")
  for (const body of ["<h1>Say it</h1>", '<img src="data:,">', "<script>draw()</script>"]) {
    await writeFile(file, page(body))
    expect((await readStopPage(ctx, task, "plan"))?.name, body).toBe("page-plan")
  }
  await writeFile(file, page("<h1> </h1><!-- later -->"))
  expect(await readStopPage(ctx, task, "plan")).toBeNull()
})

test("a folder page too large to serve is not shown, and the reply says why until it is trimmed", async () => {
  const { dir, ctx, task, said } = await world()
  const folder = join(dir, "artifacts/page-plan")
  await mkdir(folder)
  await writeFile(join(folder, "index.html"), page('<img src="a.png"><img src="b.png">'))
  for (const name of ["a.png", "b.png"])
    await writeFile(join(folder, name), Buffer.alloc(7 * 1024 * 1024, 1))
  expect(await readStopPage(ctx, task, "plan")).toBeNull()
  const { file, state, words } = await said()
  expect({ file, state }).toEqual({ file: "artifacts/page-plan/index.html", state: "broken" })
  expect(words).toContain("more than 16 MiB")
  expect(words).not.toContain("not drawn yet")
  await writeFile(join(folder, "b.png"), Buffer.alloc(1024, 1))
  expect((await readStopPage(ctx, task, "plan"))?.folder).toBe(true)
})

test("stages a factory may tell apart keep pages of their own", () => {
  const names = ["root--cause", "root-cause", "root-cause-", "verify"].map(stopPageName)
  expect(names).toEqual(["page-root--cause", "page-root-cause", "page-root-cause-", "page-verify"])
})
