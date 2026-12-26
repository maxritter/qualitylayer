// An HTML file on this computer is no link: it is written also where a link is refused, holds what the
// link would, and the reply says what it carries and what it leaves out.

import { afterAll, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { planCmd } from "../../src/cli/commands/plan.ts"
import { withTask } from "../../src/cli/commands/shared.ts"
import { verifyOrExportCmd } from "../../src/cli/commands/verify.ts"
import { addArtifactComment } from "../../src/core/gate/comments.ts"
import { readBundle } from "../../src/core/share/bundle-read.ts"
import { sharedPage } from "../../src/core/share/records.ts"
import { findChrome } from "../../src/server/render.ts"
import { page } from "../helpers/shareWorld.ts"
import { cleanWorlds, draw, planned, unwrap, type World, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

type Reply = { path: string; warning?: string; holds?: string }

async function drawn(w: World, html: string) {
  await mkdir(join(w.cwd, "docs/artifacts"), { recursive: true })
  await writeFile(join(w.cwd, "docs/artifacts/tide.html"), html)
}
const artifact = (w: World, ...more: string[]) =>
  artifactCmd(w.ctx, ["export", "tide", "--project", "--format", "html", ...more])

async function written({ path }: Reply) {
  const html = await readFile(path, "utf8")
  return { html, bundle: unwrap(await readBundle(html)).bundle }
}

test("a page that names its branch is written without its source, and the reply says why", async () => {
  const w = await world()
  await w.git("checkout", "-q", "-b", "feature/tide-dial")
  await drawn(w, page("Built on feature/tide-dial"))
  const reply = unwrap(await artifact(w)) as Reply
  const { html, bundle } = await written(reply)
  expect(html).toContain("Built on feature/tide-dial")
  expect(bundle).toBeNull()
  expect(reply.warning).toContain("still names a branch of this project")
  expect(reply.holds).toBeUndefined()
  // No version left with it.
  expect(await sharedPage(w.ctx, w.repo.id, "project:tide")).toBeUndefined()
})

test("a page too large for a link is written whole", async () => {
  const w = await world()
  await drawn(w, page(`Large <!--${"tide ".repeat(3_840_000)}-->`))
  const reply = unwrap(await artifact(w)) as Reply
  expect((await written(reply)).html.length).toBeGreaterThan(19_000_000)
  expect(reply.warning).toContain("too large to carry its source")
})

test("the reply says that folders of this computer are not in the file", async () => {
  const w = await world()
  await drawn(w, page(`Run it in ${w.cwd}/tools now`))
  const reply = unwrap(await artifact(w)) as Reply
  const { html, bundle } = await written(reply)
  expect(html).toContain("Run it in [path] now")
  expect(bundle).not.toBeNull()
  expect(reply.warning).toContain("[path]")
})

test("what looks like a key is told, never repeated", async () => {
  const w = await world()
  const key = `ghp_${"a1B2".repeat(8)}`
  await drawn(w, page(`Token ${key}`))
  const { warning } = unwrap(await artifact(w)) as Reply
  expect(warning).toContain("looks like a key")
  expect(warning).not.toContain(key)
})

test("a drawn Plan that names its task is written, and open comments go along only when asked", async () => {
  const w = await world()
  const { task } = await planned(w)
  const ctx = withTask(w.ctx, task.slug)
  await draw(task, "plan", page("A dial with the tide"))
  await addArtifactComment(ctx, task, "artifacts/page-plan.html", "They pay too much")
  const save = async (...more: string[]) =>
    unwrap(await planCmd(ctx, ["export", "--format", "html", ...more])) as Reply

  const quiet = await save("--out", join(w.root, "quiet.html"))
  expect((await written(quiet)).bundle?.comments).toEqual([])
  expect(quiet.holds).toBe("1 page")
  expect(quiet.warning).toBeUndefined()
  const along = await save("--comments", "--out", join(w.root, "along.html"))
  expect((await written(along)).bundle?.comments).toMatchObject([{ remark: "They pay too much" }])
  expect(along.holds).toBe("1 page, 1 open comment")

  await draw(task, "plan", page(`The folder ${task.slug}`))
  const named = await save("--out", join(w.root, "named.html"))
  expect((await written(named)).html).toContain(`The folder ${task.slug}`)
  expect(named.warning).toContain("still names the folder of this task")

  const pdf = await planCmd(ctx, ["export", "--format", "pdf", "--comments"])
  expect(pdf).toMatchObject({ ok: false, error: { message: expect.stringContaining("usage:") } })
})

test("a missing page is no word about sharing", async () => {
  const w = await world()
  const { task } = await planned(w)
  const refused = await verifyOrExportCmd(withTask(w.ctx, task.slug), [
    "export",
    "--format",
    "html",
  ])
  if (refused.ok) throw new Error("It was exported")
  expect(refused.error.message).not.toMatch(/shar/i)
})

test.skipIf(findChrome((name) => process.env[name]) === null)(
  "a Plan without a drawn page says that its records are in the other formats",
  async () => {
    const w = await world()
    const { task } = await planned(w)
    const args = ["export", "--format", "html", "--out", join(w.root, "plan.html")]
    const { warning } = unwrap(await planCmd(withTask(w.ctx, task.slug), args)) as Reply
    expect(warning).toContain("PDF and Markdown")
    expect(warning).toContain("evidence pictures")
  },
  60_000,
)
