// What `artifact check` finds in a page, and how its states are opened for a picture.
import { expect, test } from "bun:test"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { checkArtifactSource } from "../../src/core/artifact/check.ts"
import { artifactFolder, createArtifact } from "../../src/core/artifact/store.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, loadTask } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { findChrome } from "../../src/server/render.ts"
import { openStates } from "../../src/server/render-states.ts"
import { memCtx } from "../helpers/memCtx.ts"

test("artifact source uniqueness counts actual HTML anchors, not alternative script templates", () => {
  const source = `<!doctype html><html lang="en"><head><title>Launch</title><meta name="description" content="Choose a session"></head><body><h1 id="launch">Launch</h1><script>const template = '<h1 id="launch">Launch</h1>'</script></body></html>`
  expect(checkArtifactSource(source).findings).toEqual([])
  expect(
    checkArtifactSource(source.replace("</body>", '<p id="launch">Again</p></body>')).findings.map(
      (f) => f.rule,
    ),
  ).toContain("unique-id")
})

async function world() {
  const mem = memCtx({ env: { CLAUDE_CODE_SESSION_ID: "s" } })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const created = await createTask(mem.ctx, repo.data, "Orders")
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
  "artifact check --render lists the sections the page drew, and names what does not fit its window",
  async () => {
    const w = await world()
    await w.ctx.fs.writeFile(
      w.artifact("list"),
      SECTIONED.replace(
        "</body>",
        `<form action="https://example.com/search"><button>Go</button></form><div style="width:401px">Wide</div>${'<div style="height:78vh">Step</div>'.repeat(3)}<div style="height:16000px"></div><script>const card = document.createElement("section"); card.id = "built"; card.setAttribute("data-screen-label", "Built at run time"); card.textContent = "Built"; document.body.append(card)</script></body>`,
      ),
    )
    // Earlier pictures of this page go; another artifact's stay.
    const shots = join(w.task.runtimeDir, "artifacts", "shots")
    await w.ctx.fs.mkdir(shots)
    for (const name of ["list-sheet-3", "list-sheet", "list-two-sheet"])
      await w.ctx.fs.writeFile(join(shots, `${name}.png`), "old picture")
    const checked = await artifactCmd(checkAsTask(w), ["check", "list", "--render"])
    if (!checked.ok) throw new Error(checked.error.message)
    expect(await w.ctx.fs.readdir(shots)).toEqual(["list-two-sheet.png"])
    expect((checked.data as { sections: unknown }).sections).toEqual([
      { label: "Start the build", id: "build-card" },
      { label: "Built at run time", id: "built" },
    ])
    expect(checked.data).toMatchObject({
      findings: [
        { rule: "local-assets", message: expect.stringContaining("a network URL in action;") },
        { rule: "wide-page", message: expect.stringContaining("409px wide in a window of 390px") },
      ],
      notes: [
        expect.stringContaining("grows with its window"),
        expect.stringContaining("one part alone: build-card, built"),
      ],
    })
    expect(JSON.stringify(checked.data)).not.toContain("source only")
  },
)

test("a click that leads to another page is sent once, and the picture waits for that page", async () => {
  const asked: string[] = []
  const evaluate = async <T>(expression: string): Promise<T> => {
    asked.push(expression.includes("e.click()") ? "click" : "ask")
    if (asked.length <= 2) throw Error("Runtime.evaluate: Inspected target navigated or closed")
    return true as T
  }
  await openStates(evaluate, { clicks: ["button"], waitFor: "h1" }, Date.now() + 5000)
  expect(asked.filter((each) => each === "click")).toHaveLength(1)
  expect(asked.length).toBeGreaterThan(3)
})
