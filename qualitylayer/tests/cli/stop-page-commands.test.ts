// A stop's page by command: `artifact check`, `artifact export` and `plan export` see the page the
// person sees, with its proof rows and recorded pictures filled in, and never write the agent's file.

import { afterEach, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { planCmd } from "../../src/cli/commands/plan.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, registerProject } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { keepLasting } from "../../src/server/artifact-library-mutations.ts"
import { findChrome } from "../../src/server/render.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome((name) => process.env[name])
let repo: TmpRepo
afterEach(() => repo?.cleanup())

const page = (body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Say the version</title><meta name="description" content="A flag"></head>
<body><main><h1>Say the version</h1><p>The command line will say which build it is.</p>${body}<section data-ql-proof></section></main></body></html>`

async function fixture(body = "") {
  repo = await tmpRepo()
  const bare = realCtx({ env: { ...repo.env, QUALITYLAYER_NO_BROWSER: "1" }, cwd: repo.repo })
  const ref = await resolveRepo(bare)
  if (!ref.ok) throw new Error(ref.error.message)
  await registerProject(bare, ref.data)
  const task = await createTask(bare, ref.data, "Say the version", { type: "feature" })
  const plan = join(task.dir, "01-plan.md")
  await writeFile(
    plan,
    replaceBody(
      await readFile(plan, "utf8"),
      "# Plan\n\n## Summary\n\nA flag.\n\n## Done means\n\n### 1. The binary prints its version\n\nTest: the built binary.\n\n| Step | Do | Pass |\n| --- | --- | --- |\n| A1 | Run it | 1.4.0 |\n",
    ),
  )
  await mkdir(join(task.dir, "artifacts"), { recursive: true })
  const file = join(task.dir, "artifacts", "page-plan.html")
  await writeFile(file, page(body))
  const env = {
    ...repo.env,
    QUALITYLAYER_NO_BROWSER: "1",
    QUALITYLAYER_TASK: task.slug,
  }
  const ctx = realCtx({ env, cwd: repo.repo })
  return { ctx, task, file, body: page(body) }
}

test("check names a picture QualityLayer did not record", async () => {
  const wrong = "evidence/screen-0123456789abcdef01234567.png"
  const f = await fixture(`<img data-ql-evidence="${wrong}" alt="Built">`)
  const checked = await artifactCmd(f.ctx, ["check", "page-plan"])
  if (!checked.ok) throw new Error(checked.error.message)
  const { valid, findings } = checked.data as {
    valid: boolean
    findings: { rule: string; message: string }[]
  }
  expect(valid).toBe(false)
  expect(findings.map(({ rule }) => rule)).toEqual(["unrecorded-picture"])
  expect(findings[0]?.message).toContain(wrong)
})

test("artifact check names the files a page leads to that the change does not hold", async () => {
  const f = await fixture('<p data-ql-code="src/gone.ts">Old</p>')
  const checked = await artifactCmd(f.ctx, ["check", "page-plan"])
  if (!checked.ok) throw new Error(checked.error.message)
  const { findings } = checked.data as { findings: { rule: string; message: string }[] }
  expect(findings.map(({ rule }) => rule)).toEqual(["unknown-code"])
  expect(findings[0]?.message).toContain("src/gone.ts")
})

test.skipIf(chrome === null)(
  "check --render names icons and arrowheads that point at nothing, also when a script draws them",
  async () => {
    const f = await fixture(
      `<svg><defs><marker id="arrow"></marker></defs><symbol id="i-split"></symbol><use href="#i-split"/><use xlink:href="#i-columns"/><path marker-end="url(#arrow)" d="M0 0"/><path marker-end="url('#head')" d="M0 0"/><path style="fill:url(#shade)" d="M0 0"/></svg><p><a href="#later">Later</a></p><div id="late"></div>
      <script>document.getElementById("late").innerHTML='<svg><symbol id="i-late"></symbol><use href="#i-late"/><use href="#i-columns"/></svg>'</script>`,
    )
    const checked = await artifactCmd(f.ctx, ["check", "page-plan", "--render"])
    if (!checked.ok) throw new Error(checked.error.message)
    const { findings } = checked.data as { findings: { rule: string; message: string }[] }
    expect(findings.map(({ rule, message }) => [rule, message.split(",")[0]])).toEqual([
      ["missing-target", "#i-columns is used 2 times"],
      ["missing-target", "#head is used once"],
      ["missing-target", "#shade is used once"],
    ])
  },
)

test("artifact export and plan export write a Plan's page without rows; the agent's file stays", async () => {
  const f = await fixture()
  const out = (name: string) => join(repo.root, name)
  const html = await artifactCmd(f.ctx, [
    "export",
    "page-plan",
    "--format",
    "html",
    "--out",
    out("a.html"),
  ])
  if (!html.ok) throw new Error(html.error.message)
  const exported = await readFile(out("a.html"), "utf8")
  expect(exported).toContain("The command line will say which build it is.")
  expect(exported).not.toContain("The binary prints its version")
  expect((html.data as { warning?: string }).warning).toBeUndefined()

  for (const [name, run] of [
    [
      "b.zip",
      () =>
        artifactCmd(f.ctx, ["export", "page-plan", "--format", "markdown", "--out", out("b.zip")]),
    ],
    ["c.zip", () => planCmd(f.ctx, ["export", "--format", "markdown", "--out", out("c.zip")])],
  ] as const) {
    const made = await run()
    if (!made.ok) throw new Error(made.error.message)
    // The words are stored as they are in the archive.
    const zip = (await readFile(out(name))).toString()
    expect(zip).toContain("The command line will say which build it is.")
    expect(zip).not.toContain("How we prove it")
  }
  const folder = await planCmd(f.ctx, ["export", "--out", out("folder")])
  if (!folder.ok) throw new Error(folder.error.message)
  expect((folder.data as { files: { name: string }[] }).files.map(({ name }) => name)).toEqual([
    "01-plan.md",
    "page-plan.html",
  ])
  expect(await readFile(out("folder/page-plan.html"), "utf8")).not.toContain("How we prove it")
  // The agreement stays in its own file.
  expect(await readFile(out("folder/01-plan.md"), "utf8")).toContain(
    "The binary prints its version",
  )
  expect(await readFile(f.file, "utf8")).toBe(f.body)
})

test("the page is saved to the Library as it reads by itself, by command and by the App; the task keeps its own", async () => {
  const f = await fixture()
  const kept = await artifactCmd(f.ctx, ["keep", "page-plan", "--to", "say-the-version"])
  if (!kept.ok) throw new Error(kept.error.message)
  const saved = await keepLasting(f.ctx, f.task.repoId, {
    name: "from-the-app",
    title: "Say the version",
    purpose: "",
    where: "repository",
    from: { task: `${f.task.repoId}~${f.task.slug}`, draft: "page-plan" },
  } as Parameters<typeof keepLasting>[2])
  if (!saved.ok) throw new Error(saved.error.message)
  for (const { path } of [kept.data as { path: string }, saved.data]) {
    const html = await readFile(join(repo.repo, path, "index.html"), "utf8")
    expect(html).toContain("The command line will say which build it is.")
    // Nothing is proven before the build, so the copy has no list of what will be.
    expect(html).not.toContain("How we prove it")
  }
  // Only a copy went to the Library: the page is no draft of it, so Verify folds nothing back.
  expect((kept.data as { message: string }).message).toContain("stays as it is")
  expect(await readFile(f.file, "utf8")).toBe(f.body)
})
