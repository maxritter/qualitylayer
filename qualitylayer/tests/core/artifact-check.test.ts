// The fresh check of each design the Plan shows: `gate open plan` hands out one `artifact-check`
// helper per artifact, and names a finding of its report that has no answer yet.
import { expect, test } from "bun:test"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { designChecks } from "../../src/cli/commands/gate-open-plan.ts"
import { helperCmd } from "../../src/cli/commands/helper.ts"
import { checkArtifactSource } from "../../src/core/artifact/check.ts"
import { createFolderArtifact } from "../../src/core/artifact/folder-new.ts"
import { artifactFolder, createArtifact } from "../../src/core/artifact/store.ts"
import { pendingArtifactChecks, unansweredArtifactFindings } from "../../src/core/artifact-check.ts"
import { shotsOf } from "../../src/core/artifact-check-handout.ts"
import { writeConfig } from "../../src/core/config.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, loadTask, readmePath, type Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { findChrome, NO_CHROME } from "../../src/server/render.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { TASK_PLAN } from "../helpers/taskDocs.ts"

test("artifact source uniqueness counts actual HTML anchors, not alternative script templates", () => {
  const source = `<!doctype html><html lang="en"><head><title>Launch</title><meta name="description" content="Choose a session"></head><body><h1 id="launch">Launch</h1><script>const template = '<h1 id="launch">Launch</h1>'</script></body></html>`
  expect(checkArtifactSource(source).findings).toEqual([])
  expect(
    checkArtifactSource(source.replace("</body>", '<p id="launch">Again</p></body>')).findings.map(
      (f) => f.rule,
    ),
  ).toContain("unique-id")
})

/** The task's Plan with two artifacts to look at. */
const SHOWN =
  "<!-- ql:artifact list -->\n<!-- /ql:artifact -->\n\n<!-- ql:artifact detail -->\n<!-- /ql:artifact -->\n"
const PLAN = `${TASK_PLAN}\n## Interface\n\n${SHOWN}`

type Handed = {
  helpers?: { id: string; role: string; when: string; brief_file: string }[]
  artifact_checks?: unknown[]
}
const handedOut = async ({ ctx, task }: { ctx: Ctx; task: Task }) =>
  (await designChecks(ctx, task)) as Handed

async function world() {
  const mem = memCtx({ env: { CLAUDE_CODE_SESSION_ID: "s" } })
  await writeConfig(mem.ctx, { designReview: "designs" })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const created = await createTask(mem.ctx, repo.data, "Orders")
  await mem.ctx.fs.writeFile(readmePath(created), PLAN)
  const task = await loadTask(mem.ctx, repo.data, created.slug)
  if (task === null) throw new Error("missing fixture task")
  const home = { scope: "task" as const, dir: task.dir, runtimeDir: task.runtimeDir }
  for (const name of ["list", "detail"]) {
    const made = await createArtifact(
      mem.ctx,
      home,
      name,
      "<html><body>{{TITLE}}</body></html>",
      "",
    )
    if (!made.ok) throw new Error(made.error.message)
  }
  return { ...mem, task, artifact: (name: string) => join(artifactFolder(home), `${name}.html`) }
}

test("saving each returned artifact report through helper result settles its existing missing-report warning", async () => {
  const w = await world()
  const { helpers = [] } = await handedOut(w)
  expect(helpers).toHaveLength(2)
  const report = "Result: done\n\nNot checked: keyboard focus.\n"
  for (const [index, helper] of helpers.entries()) {
    const saved = await helperCmd(w.ctx, ["result", helper.id], async () => report)
    expect(saved.ok).toBe(true)
    if (!saved.ok) throw new Error(saved.error.message)
    const file = (saved.data as { file: string }).file
    expect(file).toMatch(/^reviews\/artifact-.*\.md$/)
    expect(await w.ctx.fs.readFile(join(w.task.dir, file))).toBe(report)
    expect(await artifactRules(w)).toHaveLength(helpers.length - index - 1)
  }
})

test("opening the Plan hands out an artifact-check helper per artifact, with the four pictures and the Done means, and once", async () => {
  const w = await world()
  const reply = await handedOut(w)
  const helpers = reply.helpers ?? []
  expect(helpers.map((h) => [h.role, h.when])).toEqual([
    ["artifact-check", "after-draft"],
    ["artifact-check", "after-draft"],
  ])
  const briefs = await Promise.all(helpers.map((h) => w.ctx.fs.readFile(h.brief_file)))
  for (const [index, name] of ["list", "detail"].entries()) {
    const brief = briefs[index] ?? ""
    expect(brief).toContain(`named \`${name}\``)
    for (const picture of [
      "1440 --theme light",
      "1440 --theme dark",
      "390 --theme light",
      "390 --theme dark",
    ])
      expect(brief).toContain(`artifact shot ${name} --width ${picture} --out `)
    expect(brief).toContain("prints the version from package.json")
  }
  expect(reply.artifact_checks).toEqual([
    expect.objectContaining({ artifact: "list", report: "reviews/artifact-list.md" }),
    expect.objectContaining({ artifact: "detail", report: "reviews/artifact-detail.md" }),
  ])

  const again = await handedOut(w)
  expect(again.helpers).toBeUndefined()
  // Each artifact is checked once: a page fixed after its check is not handed out again.
  await w.ctx.fs.writeFile(w.artifact("detail"), "<html><body>changed</body></html>")
  const changed = await handedOut(w)
  expect(changed.helpers).toBeUndefined()
})

test("the check of a page of a folder draft takes its pictures with artifact shot <artifact> --page <page>", async () => {
  const mem = memCtx({
    env: { CLAUDE_CODE_SESSION_ID: "s", QUALITYLAYER_CHROME: "none" },
  })
  await writeConfig(mem.ctx, { designReview: "designs" })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const created = await createTask(mem.ctx, repo.data, "Orders")
  const task = await loadTask(mem.ctx, repo.data, created.slug)
  if (task === null) throw new Error("missing fixture task")
  const home = { scope: "task" as const, dir: task.dir, runtimeDir: task.runtimeDir }
  const made = await createFolderArtifact(
    mem.ctx,
    home,
    "gallery",
    "<html><body>{{TITLE}}</body></html>",
    "",
  )
  if (!made.ok) throw new Error(made.error.message)
  await mem.ctx.fs.writeFile(
    join(task.dir, "artifacts/gallery/artifacts-gallery.html"),
    "<html><body>Gallery</body></html>",
  )
  await mem.ctx.fs.writeFile(
    readmePath(created),
    PLAN.replace(
      SHOWN,
      "<!-- ql:artifact artifacts/gallery/artifacts-gallery.html -->\n<!-- /ql:artifact -->\n",
    ),
  )

  const reply = await handedOut({ ctx: mem.ctx, task })
  const [helper] = reply.helpers ?? []
  expect(helper?.role).toBe("artifact-check")
  const brief = await mem.ctx.fs.readFile(helper?.brief_file ?? "")
  expect(brief).toContain("page `artifacts-gallery` of the artifact `gallery`")
  expect(brief).not.toContain("artifact shot artifacts-gallery ")
  const commands = brief
    .split("\n")
    .filter((line) => line.startsWith("- `qualitylayer artifact shot"))
  expect(commands).toHaveLength(4)
  const pictures = join(task.runtimeDir, "artifact-checks")
  expect(commands[0]).toBe(
    `- \`qualitylayer artifact shot gallery --page artifacts-gallery --width 1440 --theme light --out '${join(pictures, "gallery--artifacts-gallery-1440-light.png")}' --task ${task.slug}\``,
  )
  expect(commands[3]).toContain(
    `artifact shot gallery --page artifacts-gallery --width 390 --theme dark --out `,
  )
  expect(reply.artifact_checks).toEqual([
    expect.objectContaining({ artifact: "gallery", report: "reviews/artifact-gallery.md" }),
  ])

  // The command resolves: it reaches the drawing step (no Chrome is forced here) instead of failing
  // to find the artifact or its page, which the page name alone did.
  const argsOf = (line: string) =>
    line
      .slice("- `qualitylayer ".length, -1)
      .replace(` --task ${task.slug}`, "")
      .replaceAll("'", "")
      .split(" ")
      .slice(1)
  // main.ts turns `--task <slug>` into QUALITYLAYER_TASK before the command runs.
  const asTask: Ctx = {
    ...mem.ctx,
    env: {
      get: (name) => (name === "QUALITYLAYER_TASK" ? task.slug : mem.ctx.env.get(name)),
      cwd: mem.ctx.env.cwd,
    },
  }
  const resolved = await artifactCmd(asTask, argsOf(commands[0] ?? ""))
  expect(resolved.ok).toBe(false)
  expect(resolved.ok ? "" : resolved.error.message).toBe(NO_CHROME)
  const wrong = await artifactCmd(asTask, ["shot", "artifacts-gallery", "--width", "1440"])
  expect(wrong.ok ? "" : wrong.error.message).toContain('no artifact "artifacts-gallery"')
})

test("a Plan embedding three pages of two drafts gets one check per draft, covering its pages", async () => {
  const w = await world()
  const made = await createFolderArtifact(
    w.ctx,
    { scope: "task", dir: w.task.dir, runtimeDir: w.task.runtimeDir },
    "gallery",
    "<html><body>{{TITLE}}</body></html>",
    "",
  )
  if (!made.ok) throw new Error(made.error.message)
  for (const page of ["gallery-wide", "gallery-narrow"])
    await w.ctx.fs.writeFile(
      join(w.task.dir, `artifacts/gallery/${page}.html`),
      `<html><body>${page}</body></html>`,
    )
  await w.ctx.fs.writeFile(
    readmePath(w.task),
    PLAN.replace(
      SHOWN,
      "<!-- ql:artifact list -->\n<!-- /ql:artifact -->\n\n<!-- ql:artifact artifacts/gallery/gallery-wide.html -->\n<!-- /ql:artifact -->\n\n<!-- ql:artifact artifacts/gallery/gallery-narrow.html#top -->\n<!-- /ql:artifact -->\n",
    ),
  )
  const reply = await handedOut(w)
  const helpers = reply.helpers ?? []
  expect(helpers).toHaveLength(2)
  expect(reply.artifact_checks).toEqual([
    expect.objectContaining({ artifact: "list", report: "reviews/artifact-list.md" }),
    expect.objectContaining({ artifact: "gallery", report: "reviews/artifact-gallery.md" }),
  ])
  const gallery = await w.ctx.fs.readFile(helpers[1]?.brief_file ?? "")
  for (const page of ["gallery-wide", "gallery-narrow"]) {
    expect(gallery).toContain(`artifact shot gallery --page ${page} --width 1440 --theme light `)
    expect(gallery).toContain(`artifact shot gallery --page ${page} --width 390 --theme dark `)
    expect(gallery).toContain(`artifact check gallery --page ${page} --render`)
  }
  expect(await artifactRules(w)).toEqual([
    "artifact-check-missing gallery",
    "artifact-check-missing list",
  ])

  // One report for the draft settles the draft once; `helper result` files it under the draft's name.
  const saved = await helperCmd(w.ctx, ["result", helpers[1]?.id ?? ""], async () => ANSWERED)
  if (!saved.ok) throw new Error(saved.error.message)
  expect((saved.data as { file: string }).file).toBe("reviews/artifact-gallery.md")
  expect(await artifactRules(w)).toEqual(["artifact-check-missing list"])
})

/** Markup a model's sample backdrop carries inside a script: text, not sections of the page. */
const BACKDROP = `<script>const sample = '<section id="billing" data-screen-label="Billing"></section>'</script>`
const SECTIONED = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Card</title><meta name="description" content="The build card"></head><body><div id="build-card" data-screen-label="Start the build">Build</div><template><p id="tpl" data-screen-label="Template"></p></template>${BACKDROP}</body></html>`

const checkAsTask = (w: Awaited<ReturnType<typeof world>>): Ctx => ({
  ...w.ctx,
  env: {
    get: (name) => (name === "QUALITYLAYER_TASK" ? w.task.slug : w.ctx.env.get(name)),
    cwd: w.ctx.env.cwd,
  },
})

test("artifact check lists the page's own sections, not the markup its scripts carry", async () => {
  const w = await world()
  await w.ctx.fs.writeFile(w.artifact("list"), SECTIONED)
  const checked = await artifactCmd(checkAsTask(w), ["check", "list"])
  if (!checked.ok) throw new Error(checked.error.message)
  expect((checked.data as { sections: unknown }).sections).toEqual([
    { label: "Start the build", id: "build-card" },
  ])
})

test.skipIf(findChrome((n) => process.env[n]) === null)(
  "artifact check --render lists the sections the page drew, not the markup its scripts carry",
  async () => {
    const w = await world()
    await w.ctx.fs.writeFile(
      w.artifact("list"),
      SECTIONED.replace(
        "</body>",
        `<script>const card = document.createElement("section"); card.id = "built"; card.setAttribute("data-screen-label", "Built at run time"); card.textContent = "Built"; document.body.append(card)</script></body>`,
      ),
    )
    const checked = await artifactCmd(checkAsTask(w), ["check", "list", "--render"])
    if (!checked.ok) throw new Error(checked.error.message)
    expect((checked.data as { sections: unknown }).sections).toEqual([
      { label: "Start the build", id: "build-card" },
      { label: "Built at run time", id: "built" },
    ])
  },
)

test("a fresh check starts without the pictures an earlier run left", async () => {
  const w = await world()
  const folder = join(w.task.runtimeDir, "artifact-checks")
  const stale = join(folder, "list-390-light.png")
  const other = join(folder, "elsewhere-390-light.png")
  await w.ctx.fs.mkdir(folder)
  await w.ctx.fs.writeFile(stale, "old picture")
  await w.ctx.fs.writeFile(other, "another artifact's picture")
  const reply = await handedOut(w)
  expect(reply.helpers).toBeDefined()
  expect(await w.ctx.fs.exists(stale)).toBe(false)
  expect(await w.ctx.fs.exists(other)).toBe(true)
})

test("a wireframe of a screen that exists gets no artifact check", async () => {
  const w = await world()
  for (const name of ["list", "detail"])
    await w.ctx.fs.writeFile(
      w.artifact(name),
      "<html><head><!-- A QualityLayer wireframe: grey boxes and real labels --></head><body>wire</body></html>",
    )
  const reply = await handedOut(w)
  expect(reply.helpers).toBeUndefined()
  expect(reply.artifact_checks).toBeUndefined()
  expect(await artifactRules(w)).toEqual([])
})

test("a CSS-only revision retains the existing artifact check and answered findings", async () => {
  const w = await world()
  await handedOut(w)
  for (const name of ["list", "detail"])
    await w.ctx.fs.writeFile(
      join(w.task.dir, `reviews/artifact-${name}.md`),
      "Result: done\n\n1. Heading size is inconsistent.\nAnswer: Taken · matched the product heading size.\n",
    )
  await w.ctx.fs.writeFile(
    w.artifact("list"),
    "<html><head><style>h1{font-size:19px}</style></head><body>List</body></html>",
  )
  const again = await handedOut(w)
  expect(again.helpers).toBeUndefined()
  expect(await artifactRules(w)).toEqual([])
  expect(await w.ctx.fs.readFile(join(w.task.dir, "reviews/artifact-list.md"))).toContain(
    "Answer: Taken",
  )
})

test("a Plan that shows no artifact gets no check", async () => {
  const w = await world()
  await w.ctx.fs.writeFile(readmePath(w.task), PLAN.replace(/<!-- \/?ql:artifact.*-->\n/g, ""))
  const plain = await handedOut(w)
  expect(plain.helpers).toBeUndefined()
  expect(plain.artifact_checks).toBeUndefined()
})

test("with design review off no check is handed out or named", async () => {
  const w = await world()
  await writeConfig(w.ctx, { designReview: "off" })
  expect(await artifactRules(w)).toEqual([])
  const first = await handedOut(w)
  expect(first.helpers).toBeUndefined()
  expect(first.artifact_checks).toBeUndefined()
  const again = await handedOut(w)
  expect(again.helpers).toBeUndefined()
  expect(await artifactRules(w)).toEqual([])
})

test("turning design review off after a check was handed out drops its report", async () => {
  const w = await world()
  await handedOut(w)
  expect(await artifactRules(w)).toEqual([
    "artifact-check-missing detail",
    "artifact-check-missing list",
  ])
  await writeConfig(w.ctx, { designReview: "off" })
  expect(await artifactRules(w)).toEqual([])
})

test("design review set back to designs hands out the checks that were skipped while it was off", async () => {
  const w = await world()
  await writeConfig(w.ctx, { designReview: "off" })
  const off = await handedOut(w)
  expect(off.helpers).toBeUndefined()
  await writeConfig(w.ctx, { designReview: "designs" })
  const on = await handedOut(w)
  expect(on.helpers).toHaveLength(2)
})

/** What is open of the design checks, each with the artifact its message names. */
async function artifactRules(w: Awaited<ReturnType<typeof world>>): Promise<string[]> {
  return [
    ...(await pendingArtifactChecks(w.ctx, w.task)),
    ...(await unansweredArtifactFindings(w.ctx, w.task)),
  ]
    .map(
      (e) =>
        `${e.rule} ${/artifact (\w+)|artifact-(\w+)\.md/.exec(e.message)?.slice(1).find(Boolean)}`,
    )
    .sort()
}

const ANSWERED =
  "Result: fine\n\n1. The phone layout, dark: the status chips are low on contrast.\n   Answer: Taken · the chips use the darker border.\n\nNot checked: the keyboard path.\n"

test("the check of each artifact that has not reported is named", async () => {
  const w = await world()
  // No check was handed out for either artifact yet.
  expect(await artifactRules(w)).toEqual([
    "artifact-check-current detail",
    "artifact-check-current list",
  ])
  await handedOut(w)
  // Handed out, not reported yet.
  expect(await artifactRules(w)).toEqual([
    "artifact-check-missing detail",
    "artifact-check-missing list",
  ])
  for (const name of ["list", "detail"])
    await w.ctx.fs.writeFile(join(w.task.dir, "reviews", `artifact-${name}.md`), ANSWERED)
  expect(await artifactRules(w)).toEqual([])

  // The artifact changed after its check (the planner fixed its findings): its answered report
  // stands, and no second check is awaited.
  await w.ctx.fs.writeFile(w.artifact("detail"), "<html><body>changed</body></html>")
  expect(await artifactRules(w)).toEqual([])
  await handedOut(w)
  expect(await artifactRules(w)).toEqual([])
})

test("a finding of an artifact's report without an answer is named until it has one", async () => {
  const w = await world()
  const report = (answer: string) =>
    `Result: needs work\n\n1. The phone layout, light: the Save button sits below the fold.\n${answer}\n2. The empty state is not drawn.\n   Answer: Kept · the Done means do not ask for it.\n\nNot checked: the keyboard path.\n`
  const file = join(w.task.dir, "reviews", "artifact-list.md")
  await w.ctx.fs.writeFile(file, report(""))
  const [unanswered, ...rest] = await unansweredArtifactFindings(w.ctx, w.task)
  expect(rest).toEqual([])
  expect(unanswered?.message).toContain("finding 1 of reviews/artifact-list.md")
  expect(unanswered?.message).toContain("Save button")
  await w.ctx.fs.writeFile(file, report("   Answer: Taken · the button is above the list now."))
  expect(await unansweredArtifactFindings(w.ctx, w.task)).toEqual([])
})

test("a desktop product's page is looked at in two desktop widths, never at a phone's", () => {
  const widths = (html: string) => [
    ...new Set(shotsOf(html, "sketch.html").map((shot) => shot.width)),
  ]
  expect(widths('<html><head><meta name="ql:surface" content="desktop"></head></html>')).toEqual([
    1440, 1024,
  ])
  expect(widths("<html><head></head></html>")).toEqual([1440, 390])
})
