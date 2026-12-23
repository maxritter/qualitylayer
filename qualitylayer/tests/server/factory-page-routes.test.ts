// The Studio's shared pages over the App's route: read, written, refused and removed on real files.

import { afterEach, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import type { SharedPageView, SharedPageWrite } from "../../src/factory-contracts.ts"
import { factoryRoute } from "../../src/server/factory-routes.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true })
})

async function shop(mayChange = true) {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "page-routes-")))
  roots.push(root)
  const cwd = join(root, "shop")
  const home = join(root, "home")
  await mkdir(cwd)
  const ctx = realCtx({ cwd, env: { HOME: root, QUALITYLAYER_HOME: home, PATH: "/usr/bin:/bin" } })
  await ctx.git.run(cwd, ["init", "-q"])
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  await registerProject(ctx, repo.data)
  const scope = { projectId: repo.data.id, checkoutId: "" }
  const ask = async (query: string, init?: RequestInit) => {
    const url = new URL(`http://app.test/api/factories/pages${query}`)
    const response = await factoryRoute(
      { ctx, mayChange, humanSessionId: null },
      new Request(url, init),
      url,
    )
    if (response === null) throw new Error("no route")
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }
  return {
    cwd,
    home,
    read: async (from = scope) =>
      (await ask(`?${new URLSearchParams(from)}`)).body.pages as SharedPageView[],
    write: (page: SharedPageWrite, from = scope) =>
      ask("", { method: "PUT", body: JSON.stringify({ ...from, ...page }) }),
  }
}
const PLAN = "# Plan\n\n## Goal (summary)\n"
const page = (more: Partial<SharedPageWrite> = {}): SharedPageWrite => ({
  surface: "plan",
  place: "repository",
  text: PLAN,
  expectedDigest: null,
  ...more,
})

test("a page is written for the repository or the person, read back and removed", async () => {
  const { cwd, home, read, write } = await shop()
  expect((await read()).map(({ file, text }) => [file, text])).toEqual([
    [".qualitylayer/pages/plan.md", null],
    ["~/.qualitylayer/pages/plan.md", null],
    [".qualitylayer/pages/implement.md", null],
    ["~/.qualitylayer/pages/implement.md", null],
    [".qualitylayer/pages/verify.md", null],
    ["~/.qualitylayer/pages/verify.md", null],
  ])
  expect((await write(page())).status).toBe(200)
  expect(
    (await write(page({ place: "person", surface: "build", text: "## Slices\n" }))).status,
  ).toBe(200)
  expect(await readFile(join(cwd, ".qualitylayer/pages/plan.md"), "utf8")).toBe(PLAN)
  expect(await readFile(join(home, "pages/implement.md"), "utf8")).toBe("## Slices\n")
  const digest = (await read())[0]?.digest ?? null
  expect((await write(page({ text: null, expectedDigest: digest }))).status).toBe(200)
  expect((await read())[0]?.text).toBeNull()
})

test("only one concurrent creation can save a personal page", async () => {
  const { write, read } = await shop()
  const results = await Promise.all(
    ["One", "Two"].map((title) =>
      write(page({ place: "person", text: "# Plan\n\n## " + title + "\n" }), {
        projectId: "",
        checkoutId: "",
      }),
    ),
  )
  expect(results.map(({ status }) => status).sort()).toEqual([200, 409])
  expect(results.find(({ status }) => status === 409)?.body.page).toEqual((await read())[1])
})

test("a page that changed on disk is not written over", async () => {
  const { cwd, read, write } = await shop()
  await write(page())
  const digest = (await read())[0]?.digest ?? null
  const file = join(cwd, ".qualitylayer/pages/plan.md")
  await writeFile(file, "# Plan\n\n## Theirs\n")
  const refused = await write(page({ text: "# Plan\n\n## Mine\n", expectedDigest: digest }))
  expect(refused.status).toBe(409)
  expect(refused.body.page).toMatchObject({ text: "# Plan\n\n## Theirs\n" })
  expect(await readFile(file, "utf8")).toContain("Theirs")
})

test("an error names its line and nothing is written", async () => {
  const { read, write } = await shop()
  const refused = await write(page({ text: "# Plan\n\n## Scope (only when needed)\n" }))
  expect(refused.status).toBe(422)
  expect((refused.body.error as { message: string }).message).toStartWith("Line 3: ")
  const block = await write(page({ text: "# Plan\n\n## Levels (block: local/none)\n" }))
  expect(block.status).toBe(422)
  expect((await read())[0]?.text).toBeNull()
})

test("a link out of the folder and a browser that only watches write nothing", async () => {
  const { cwd, home, write } = await shop()
  await mkdir(home, { recursive: true })
  await mkdir(join(cwd, ".qualitylayer"), { recursive: true })
  await symlink(home, join(cwd, ".qualitylayer/pages"))
  expect((await write(page())).body.ok).toBe(false)
  expect(await Bun.file(join(home, "plan.md")).exists()).toBe(false)
  const watching = await shop(false)
  expect((await watching.write(page())).status).toBe(403)
})

test("a page that is a link hides none of the others", async () => {
  const { cwd, home, read, write } = await shop()
  await write(page({ place: "person", surface: "build", text: "## Slices\n" }))
  await mkdir(join(cwd, ".qualitylayer/pages"), { recursive: true })
  await symlink(join(home, "pages/implement.md"), join(cwd, ".qualitylayer/pages/plan.md"))
  expect((await read()).map(({ text }) => text)).toEqual([
    null,
    null,
    null,
    "## Slices\n",
    null,
    null,
  ])
})

test("without a repository only the person's pages are there", async () => {
  const { read, write } = await shop()
  const alone = { projectId: "", checkoutId: "" }
  expect((await read(alone)).map(({ place }) => place)).toEqual(["person", "person", "person"])
  expect((await write(page(), alone)).status).toBe(400)
})
