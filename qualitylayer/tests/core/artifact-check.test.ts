// The Plan step's fresh check of each artifact: `brief plan` hands a
// `artifact-check` helper per artifact the Plan shows, and `plan draft` lists a finding of its report
// that the planner has not answered yet.
import { expect, test } from "bun:test"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { helperCmd } from "../../src/cli/commands/helper.ts"
import { planCmd } from "../../src/cli/commands/plan.ts"
import { checkArtifactSource } from "../../src/core/artifact/check.ts"
import { createFolderArtifact } from "../../src/core/artifact/folder-new.ts"
import { artifactFolder, createArtifact } from "../../src/core/artifact/store.ts"
import { shotsOf } from "../../src/core/artifact-check-handout.ts"
import { writeConfig } from "../../src/core/config.ts"
import { draftPlan } from "../../src/core/gate/draft.ts"
import { brief as briefOf } from "../../src/core/next.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, loadTask, readmePath } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { findChrome, NO_CHROME } from "../../src/server/render.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { keepRequest, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"

test("artifact source uniqueness counts actual HTML anchors, not alternative script templates", () => {
  const source = `<!doctype html><html lang="en"><head><title>Launch</title><meta name="description" content="Choose a session"></head><body><h1 id="launch">Launch</h1><script>const template = '<h1 id="launch">Launch</h1>'</script></body></html>`
  expect(checkArtifactSource(source).findings).toEqual([])
  expect(
    checkArtifactSource(source.replace("</body>", '<p id="launch">Again</p></body>')).findings.map(
      (f) => f.rule,
    ),
  ).toContain("unique-id")
})

/** The task's Plan, its identity file: a visible change whose Interface shows two artifacts. */
const PLAN = TASK_PLAN.replace("title: Add a --version flag", "title: Orders")
  .replace("type: feature\n", "type: feature\nui: true\noverrides: []\n")
  .replace(
    "### 1. The binary prints its version.",
    "### 1. A person sees an order's status at a glance.",
  )
  .replace(
    "## Approach",
    "## Interface\n\n<!-- ql:artifact list -->\n<!-- /ql:artifact -->\n\n<!-- ql:artifact detail -->\n<!-- /ql:artifact -->\n\n## Approach",
  )

async function world() {
  const mem = memCtx({ env: { CLAUDE_CODE_SESSION_ID: "s" } })
  await writeConfig(mem.ctx, { designReview: "designs" })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const created = await createTask(mem.ctx, repo.data, "Orders")
  await mem.ctx.fs.writeFile(readmePath(created), PLAN)
  const agents = join(created.dir, "agents/01-plan.md")
  await mem.ctx.fs.writeFile(
    agents,
    keepRequest(await mem.ctx.fs.readFile(agents), TASK_PLAN_AGENTS),
  )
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

test("the first plan draft is taken and hands out the missing artifact checks beside it", async () => {
  const w = await world()
  const reply = await planCmd(w.ctx, ["draft"])
  expect(reply.ok, JSON.stringify(reply)).toBe(true)
  if (!reply.ok) throw new Error(reply.error.message)
  const data = reply.data as {
    drafted: boolean
    helpers: { role: string; when: string; brief_file: string }[]
    then_do: string
    design_check: string
    warnings: { rule: string; severity: string }[]
  }
  expect(data.drafted).toBe(true)
  expect(data.then_do).toBe("qualitylayer gate open plan")
  expect(data.design_check).toContain("artifact-check")
  // The reply hands the checks out, so it does not also warn that none was handed out yet.
  expect(data.warnings.filter((w) => w.rule.startsWith("artifact-check"))).toEqual([])
  expect(data.helpers.map((h) => [h.role, h.when])).toEqual([
    ["artifact-check", "after-draft"],
    ["artifact-check", "after-draft"],
  ])
  for (const helper of data.helpers) expect(await w.ctx.fs.exists(helper.brief_file)).toBe(true)
  expect(await artifactRules(w)).toEqual([
    "artifact-check-missing detail",
    "artifact-check-missing list",
  ])
  const nextReply = await briefOf(w.ctx)
  expect(nextReply.ok && nextReply.data.helpers).toBeUndefined()
})

test("saving each returned artifact report through helper result settles its existing missing-report warning", async () => {
  const w = await world()
  const reply = await planCmd(w.ctx, ["draft"])
  if (!reply.ok) throw new Error(reply.error.message)
  const helpers = (reply.data as { helpers: { id: string }[] }).helpers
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

test("brief plan hands an artifact-check helper per artifact, with the four pictures and the Done means, and once", async () => {
  const w = await world()
  const reply = await briefOf(w.ctx)
  if (!reply.ok) throw new Error(reply.error.message)
  expect(reply.data.phase).toBe("plan")
  const helpers = reply.data.helpers as { role: string; when: string; brief_file: string }[]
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
    expect(brief).toContain("A person sees an order's status at a glance")
  }
  expect(reply.data.artifact_checks).toEqual([
    expect.objectContaining({ artifact: "list", report: "reviews/artifact-list.md" }),
    expect.objectContaining({ artifact: "detail", report: "reviews/artifact-detail.md" }),
  ])

  const again = await briefOf(w.ctx)
  if (!again.ok) throw new Error(again.error.message)
  expect(again.data.helpers).toBeUndefined()
  expect(again.data.helper).toBeUndefined()
  // Each artifact is checked once: a page fixed after its check is not handed out again.
  await w.ctx.fs.writeFile(w.artifact("detail"), "<html><body>changed</body></html>")
  const changed = await briefOf(w.ctx)
  if (!changed.ok) throw new Error(changed.error.message)
  expect(changed.data.helper).toBeUndefined()
  expect(changed.data.helpers).toBeUndefined()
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
      /<!-- ql:artifact list -->[\s\S]*<!-- \/ql:artifact -->\n\n## Approach/,
      "<!-- ql:artifact artifacts/gallery/artifacts-gallery.html -->\n<!-- /ql:artifact -->\n\n## Approach",
    ),
  )

  const reply = await briefOf(mem.ctx)
  if (!reply.ok) throw new Error(reply.error.message)
  const helper = reply.data.helper as { role: string; brief_file: string }
  expect(helper.role).toBe("artifact-check")
  const brief = await mem.ctx.fs.readFile(helper.brief_file)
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
  expect(reply.data.artifact_checks).toEqual([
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
      /<!-- ql:artifact list -->[\s\S]*<!-- \/ql:artifact -->\n\n## Approach/,
      "<!-- ql:artifact list -->\n<!-- /ql:artifact -->\n\n<!-- ql:artifact artifacts/gallery/gallery-wide.html -->\n<!-- /ql:artifact -->\n\n<!-- ql:artifact artifacts/gallery/gallery-narrow.html#top -->\n<!-- /ql:artifact -->\n\n## Approach",
    ),
  )
  const reply = await briefOf(w.ctx)
  if (!reply.ok) throw new Error(reply.error.message)
  const helpers = reply.data.helpers as { id: string; brief_file: string }[]
  expect(helpers).toHaveLength(2)
  expect(reply.data.artifact_checks).toEqual([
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
  const reply = await briefOf(w.ctx)
  if (!reply.ok) throw new Error(reply.error.message)
  expect(reply.data.helpers).toBeDefined()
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
  const reply = await briefOf(w.ctx)
  if (!reply.ok) throw new Error(reply.error.message)
  expect(reply.data.helpers).toBeUndefined()
  expect(reply.data.artifact_checks).toBeUndefined()
  expect(await artifactRules(w)).toEqual([])
})

test("a CSS-only revision retains the existing artifact check and answered findings", async () => {
  const w = await world()
  const first = await briefOf(w.ctx)
  if (!first.ok) throw new Error(first.error.message)
  for (const name of ["list", "detail"])
    await w.ctx.fs.writeFile(
      join(w.task.dir, `reviews/artifact-${name}.md`),
      "Result: done\n\n1. Heading size is inconsistent.\nAnswer: Taken · matched the product heading size.\n",
    )
  await w.ctx.fs.writeFile(
    w.artifact("list"),
    "<html><head><style>h1{font-size:19px}</style></head><body>List</body></html>",
  )
  const again = await briefOf(w.ctx)
  if (!again.ok) throw new Error(again.error.message)
  expect(again.data.helpers).toBeUndefined()
  expect(again.data.helper).toBeUndefined()
  expect(await artifactRules(w)).toEqual([])
  expect(await w.ctx.fs.readFile(join(w.task.dir, "reviews/artifact-list.md"))).toContain(
    "Answer: Taken",
  )
})

test("a task without a user interface, or a Plan that shows no artifact, gets no check", async () => {
  const w = await world()
  await w.ctx.fs.writeFile(readmePath(w.task), PLAN.replace("ui: true", "ui: false"))
  const plain = await briefOf(w.ctx)
  if (!plain.ok) throw new Error(plain.error.message)
  expect(plain.data.helpers).toBeUndefined()
  expect(plain.data.artifact_checks).toBeUndefined()
})

test("with design review off no check is handed out and plan draft lists nothing", async () => {
  const w = await world()
  await writeConfig(w.ctx, { designReview: "off" })
  expect(await artifactRules(w)).toEqual([])
  const first = await briefOf(w.ctx)
  if (!first.ok) throw new Error(first.error.message)
  expect(first.data.helpers).toBeUndefined()
  expect(first.data.helper).toBeUndefined()
  expect(first.data.artifact_checks).toBeUndefined()
  const again = await briefOf(w.ctx)
  if (!again.ok) throw new Error(again.error.message)
  expect(again.data.helpers).toBeUndefined()
  expect(await artifactRules(w)).toEqual([])
})

test("turning design review off after a check was handed out stops plan draft listing its report", async () => {
  const w = await world()
  const handed = await briefOf(w.ctx)
  if (!handed.ok) throw new Error(handed.error.message)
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
  const off = await briefOf(w.ctx)
  if (!off.ok) throw new Error(off.error.message)
  expect(off.data.helpers).toBeUndefined()
  await writeConfig(w.ctx, { designReview: "designs" })
  const on = await briefOf(w.ctx)
  if (!on.ok) throw new Error(on.error.message)
  expect((on.data.helpers as unknown[]).length).toBe(2)
})

/** The artifact-check warnings `plan draft` lists, each with the artifact its message names. */
async function artifactRules(w: Awaited<ReturnType<typeof world>>): Promise<string[]> {
  const drafted = await draftPlan(w.ctx, w.task)
  if (!drafted.ok) throw new Error(`plan draft refused: ${JSON.stringify(drafted.error)}`)
  return drafted.data.warnings
    .filter((e) => e.rule.startsWith("artifact-check"))
    .map(
      (e) =>
        `${e.rule} ${/artifact (\w+)|artifact-(\w+)\.md/.exec(e.message)?.slice(1).find(Boolean)}`,
    )
    .sort()
}

const ANSWERED =
  "Result: fine\n\n1. The phone layout, dark: the status chips are low on contrast.\n   Answer: Taken · the chips use the darker border.\n\nNot checked: the keyboard path.\n"

test("plan draft lists the check of each artifact that has not reported, and never refuses for it", async () => {
  const w = await world()
  // No check was handed out for either artifact yet.
  expect(await artifactRules(w)).toEqual([
    "artifact-check-current detail",
    "artifact-check-current list",
  ])
  const reply = await briefOf(w.ctx)
  if (!reply.ok) throw new Error(reply.error.message)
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
  const again = await briefOf(w.ctx)
  if (!again.ok) throw new Error(again.error.message)
  expect(again.data.helper).toBeUndefined()
  expect(await artifactRules(w)).toEqual([])
})

test("plan draft lists a finding of an artifact's report that has no answer, and stops listing it once answered", async () => {
  const w = await world()
  const report = (answer: string) =>
    `Result: needs work\n\n1. The phone layout, light: the Save button sits below the fold.\n${answer}\n2. The empty state is not drawn.\n   Answer: Kept · the Done means do not ask for it.\n\nNot checked: the keyboard path.\n`
  await w.ctx.fs.writeFile(join(w.task.dir, "reviews", "artifact-list.md"), report(""))
  const listed = await draftPlan(w.ctx, w.task)
  if (!listed.ok) throw new Error("plan draft refused for an unanswered finding")
  const unanswered = listed.data.warnings.filter((e) => e.rule === "artifact-check-answered")
  expect(unanswered).toHaveLength(1)
  expect(unanswered[0]?.message).toContain("finding 1 of reviews/artifact-list.md")
  expect(unanswered[0]?.message).toContain("Save button")
  expect(unanswered[0]?.severity).toBe("warning")

  await w.ctx.fs.writeFile(
    join(w.task.dir, "reviews", "artifact-list.md"),
    report("   Answer: Taken · the button is above the list now."),
  )
  const answered = await draftPlan(w.ctx, w.task)
  if (!answered.ok) throw new Error("plan draft refused")
  expect(answered.data.warnings.map((e) => e.rule)).not.toContain("artifact-check-answered")
  // The gate is opened with its word, not the Plan's file name.
  expect(answered.data.then_do).toBe("qualitylayer gate open plan")
})

test("plan draft names an unclosed `ql:artifact` marker as a warning and still drafts", async () => {
  const w = await world()
  const whole = await draftPlan(w.ctx, w.task)
  if (!whole.ok) throw new Error("plan draft refused")
  expect(whole.data.warnings.filter((e) => e.rule === "ql-marker")).toEqual([])
  const plan = readmePath(w.task)
  await w.ctx.fs.writeFile(
    plan,
    (await w.ctx.fs.readFile(plan)).replace(
      "<!-- ql:artifact detail -->\n<!-- /ql:artifact -->",
      "<!-- ql:artifact detail -->",
    ),
  )
  const drafted = await draftPlan(w.ctx, w.task)
  if (!drafted.ok) throw new Error("plan draft refused for an unclosed marker")
  const markers = drafted.data.warnings.filter((e) => e.rule === "ql-marker")
  expect(markers.every((e) => e.severity === "warning")).toBe(true)
  expect(markers.some((e) => e.message === "`ql:artifact` is never closed")).toBe(true)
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
