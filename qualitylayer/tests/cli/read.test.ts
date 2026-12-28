import { expect, test } from "bun:test"
import { join } from "node:path"
import { schemaForDoc } from "../../src/core/docs/schema.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask } from "../../src/core/task/store.ts"
import { renderTerminal } from "../../src/core/terminal/render.ts"
import { commands } from "../../src/main.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

async function fixture() {
  const memory = memCtx()
  const repo = await resolveRepo(memory.ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const task = await createTask(memory.ctx, repo.data, "Read terminal documents")
  const originalEnv = memory.ctx.env
  const ctx = {
    ...memory.ctx,
    env: {
      ...originalEnv,
      get: (key: string) => (key === "QUALITYLAYER_TASK" ? task.slug : originalEnv.get(key)),
    },
  }
  /** The Plan's text: `body` under the frontmatter the task started with (its identity). */
  const plan = async (body: string) =>
    replaceBody(await memory.fs.readFile(join(task.dir, "01-plan.md")), body)
  return { ...memory, ctx, task, plan }
}

test("registered read resolves each task document without advancing or rewriting it", async () => {
  expect(commands.read).toBeFunction()
  const read = commands.read
  if (!read) return
  const { ctx, fs, task, plan } = await fixture()
  for (const file of [
    "01-plan.md",
    "agents/01-plan.md",
    "02-implement.md",
    "agents/02-implement.md",
    "03-verify.md",
  ]) {
    const body = `# ${file}\n\nKeep **Markdown** and Unicode 東京.\n\n\`\`\`mermaid\nflowchart LR\nA[Start] --> B[Done]\n\`\`\`\n`
    const markdown = file === "01-plan.md" ? await plan(body) : body
    await fs.writeFile(join(task.dir, file), markdown)
    const before = [...fs.files.entries()]
    const result = await read(ctx, [file])
    expect(result.ok).toBe(true)
    if (!result.ok) continue
    expect(result.data).toMatchObject({ file, path: join(task.dir, file) })
    const output = (result.data as { printed: string }).printed
    expect(output).toContain("Keep **Markdown** and Unicode 東京.")
    expect(output).toContain("```text")
    expect(output).toContain("Start")
    expect([...fs.files.entries()]).toEqual(before)
  }
})

test("lead filtering uses document sections and does not mistake fenced headings for sections", async () => {
  expect(commands.read).toBeFunction()
  const read = commands.read
  if (!read) return
  const { ctx, fs, task, plan } = await fixture()
  const markdown = await plan(
    "# Plan\n\n## Summary\n\nKeep this.\n\n```md\n## Decisions made for you\nA heading in a code sample stays.\n```\n\n## Decisions made for you\n\nOmit working detail.\n\n## Interface\n\nKeep this too.\n\n## Reference\n\nOmit folded contracts.\n",
  )
  await fs.writeFile(join(task.dir, "01-plan.md"), markdown)
  const result = await read(ctx, ["01-plan.md", "--lead"])
  expect(result.ok).toBe(true)
  if (!result.ok) return
  const output = (result.data as { printed: string }).printed
  expect(output).toContain("Keep this.")
  expect(output).toContain("A heading in a code sample stays.")
  expect(output).toContain("Keep this too.")
  expect(output).not.toContain("Omit working detail.")
  expect(output).not.toContain("Omit folded contracts.")
  expect(
    await renderTerminal(markdown, {
      width: 100,
      lead: true,
      schema: schemaForDoc("01-plan.md", { type: "feature" }),
    }),
  ).toBe(output)
})

test("artifact and page selection reuse the artifact store without a workflow task", async () => {
  expect(commands.read).toBeFunction()
  const read = commands.read
  if (!read) return
  const { ctx, fs } = memCtx()
  await fs.writeFile("/repo/docs/artifacts/settings/index.html", '<h1 id="home">Settings</h1>')
  await fs.writeFile(
    "/repo/docs/artifacts/settings/agents.html",
    '<h1 id="agents">Agents 東京</h1><input id="name" placeholder="Name"><button id="save">Save</button>',
  )
  const result = await read(ctx, ["artifact", "settings", "--page", "agents", "--width", "80"])
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.data).toMatchObject({ file: "docs/artifacts/settings/agents.html" })
  expect((result.data as { printed: string }).printed).toContain("# Agents 東京 [agents]")
  expect((result.data as { printed: string }).printed).toContain("[ Name ] [name]")
  expect((result.data as { printed: string }).printed).toContain("( Save ) [save]")
  const missing = await read(ctx, ["artifact", "settings", "--page", "missing"])
  expect(missing.ok).toBe(false)
  if (!missing.ok) expect(missing.error.message).toContain("has no page")
})

test("invalid widths, unknown pages and missing documents return useful errors", async () => {
  expect(commands.read).toBeFunction()
  const read = commands.read
  if (!read) return
  const { ctx } = await fixture()
  for (const width of ["0", "-1", "1.5", "Infinity", "no", "9007199254740992"]) {
    const result = await read(ctx, ["01-plan.md", "--width", width])
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.message).toContain("width")
  }
  // Verify's document is written when Verify starts: a task at Plan has none yet.
  const missing = await read(ctx, ["03-verify.md"])
  expect(missing.ok).toBe(false)
  if (!missing.ok) expect(missing.error.message).toContain("03-verify.md")
  for (const args of [
    ["01-plan.md", "--width"],
    ["01-plan.md", "--page", "other"],
    ["../../outside.md"],
    ["01-plan.md", "extra"],
    ["01-plan.md", "--unknown"],
  ]) {
    expect((await read(ctx, args)).ok).toBe(false)
  }
})

test("task artifacts take precedence and project artifacts remain available", async () => {
  const { ctx, fs, task } = await fixture()
  await fs.writeFile(join(task.dir, "artifacts/settings.html"), '<h1 id="task">Task settings</h1>')
  await fs.writeFile("/repo/docs/artifacts/settings.html", '<h1 id="project">Project settings</h1>')
  await fs.writeFile("/repo/docs/artifacts/about.html", '<h1 id="about">About this project</h1>')
  const read = commands.read
  expect(read).toBeFunction()
  if (!read) return
  const taskResult = await read(ctx, ["artifact", "settings"])
  expect(taskResult).toMatchObject({
    ok: true,
    data: { path: join(task.dir, "artifacts/settings.html") },
  })
  const projectResult = await read(ctx, ["artifact", "about"])
  expect(projectResult).toMatchObject({
    ok: true,
    data: { path: "/repo/docs/artifacts/about.html" },
  })
})

test("the real CLI reads a registered lasting artifact page without a task or display", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    const folder = join(repo.repo, ".qualitylayer/artifacts/settings")
    await Bun.write(
      join(folder, "artifact.json"),
      JSON.stringify({ v: 1, title: "Settings", purpose: "Review settings", entry: "index.html" }),
    )
    await Bun.write(join(folder, "index.html"), '<h1 id="home">Settings home</h1>')
    await Bun.write(
      join(folder, "agents.html"),
      '<h1 id="agents">Agents 東京</h1><button id="save">Save</button>',
    )
    const result = await repo.run(["read", "artifact", "settings", "--page", "agents"], {
      env: { DISPLAY: "", WAYLAND_DISPLAY: "", QUALITYLAYER_SCREEN: "none" },
    })
    expect(result.code).toBe(0)
    expect(result.json).toMatchObject({
      ok: true,
      file: ".qualitylayer/artifacts/settings/agents.html",
    })
    expect(result.json.printed).toContain("# Agents 東京 [agents]")
    expect(result.json.printed).toContain("( Save ) [save]")
    expect(await Bun.file(join(folder, "agents.html")).text()).toBe(
      '<h1 id="agents">Agents 東京</h1><button id="save">Save</button>',
    )
  } finally {
    repo.cleanup()
  }
})

test("the lead of a Verify document carries every section of the pull request description, and none of the agents' file", async () => {
  expect(commands.read).toBeFunction()
  const read = commands.read
  if (!read) return
  const { ctx, fs, task } = await fixture()
  const markdown = [
    "# A greeting",
    "",
    "## Why",
    "",
    "WHY-SENTENCE",
    "",
    "## Code",
    "",
    "<!-- ql:code -->",
    "CODE-LINE",
    "<!-- /ql:code -->",
    "",
    "## Diagrams",
    "",
    "WHAT-CHANGED-VIEW",
    "",
    "## Done means",
    "",
    "<!-- ql:acceptance -->",
    "ACCEPTANCE-STEP",
    "<!-- /ql:acceptance -->",
    "",
    "## Ship",
    "",
    "<!-- ql:ship -->",
    "SHIP-LINE",
    "<!-- /ql:ship -->",
    "",
  ].join("\n")
  await fs.writeFile(join(task.dir, "03-verify.md"), markdown)
  await fs.mkdir(join(task.dir, "agents"))
  await fs.writeFile(
    join(task.dir, "agents/03-verify.md"),
    "# A greeting\n\n## Ship steps\n\nSHIP-STEPS-FOR-AGENTS\n",
  )
  const result = await read(ctx, ["03-verify.md", "--lead"])
  expect(result.ok).toBe(true)
  if (!result.ok) return
  const output = (result.data as { printed: string }).printed
  for (const kept of [
    "WHY-SENTENCE",
    "CODE-LINE",
    "WHAT-CHANGED-VIEW",
    "ACCEPTANCE-STEP",
    "SHIP-LINE",
  ])
    expect(output).toContain(kept)
  // The agents' file stays its own file.
  expect(output).not.toContain("SHIP-STEPS-FOR-AGENTS")
  // Document order: the overview first.
  expect(output.indexOf("WHY-SENTENCE")).toBeLessThan(output.indexOf("CODE-LINE"))
  expect(output.indexOf("CODE-LINE")).toBeLessThan(output.indexOf("ACCEPTANCE-STEP"))
})

test("--structure lists the sections of both files of a step, and of one file", async () => {
  const read = commands.read
  if (!read) throw new Error("read is not registered")
  const { ctx, fs, task, plan } = await fixture()
  const text = await plan(
    "# Plan\n\n## Summary\n\nOne.\n\n## Scope\n\nTwo.\n\n## Odd heading\n\nThree.\n",
  )
  await fs.writeFile(join(task.dir, "01-plan.md"), text)
  const lines = text.split("\n")
  const summary = lines.indexOf("## Summary") + 1
  const scopeAt = lines.indexOf("## Scope") + 1
  const step = await read(ctx, ["plan", "--structure"])
  expect(step.ok).toBe(true)
  if (!step.ok) return
  type Structure = {
    files: {
      file: string
      for: string
      exists: boolean
      sections: { heading: string; lines?: number[] }[]
      other: string[]
    }[]
    printed: string
  }
  const data = step.data as Structure
  // The task started with both files of its Plan: the request is in the agents' one.
  expect(data.files.map((f) => [f.file, f.for, f.exists])).toEqual([
    ["01-plan.md", "people", true],
    ["agents/01-plan.md", "agents", true],
  ])
  const people = data.files[0]
  expect(people?.sections.find((s) => s.heading === "Summary")?.lines).toEqual([
    summary,
    scopeAt - 1,
  ])
  expect(people?.sections.find((s) => s.heading === "Prerequisites")?.lines).toBeUndefined()
  expect(people?.other).toEqual(["Odd heading"])
  expect(data.files[1]?.sections.some((s) => s.heading === "Start and test")).toBe(true)

  // A step whose files are not written yet says so.
  const implement = await read(ctx, ["implement", "--structure"])
  expect(implement.ok).toBe(true)
  if (!implement.ok) return
  expect((implement.data as Structure).printed).toContain(
    "agents/02-implement.md (agents, not written yet)",
  )

  const one = await read(ctx, ["agents/01-plan.md", "--structure"])
  expect(one.ok && (one.data as { files: unknown[] }).files.length).toBe(1)
  expect((await read(ctx, ["plan"])).ok).toBe(false)
  expect((await read(ctx, ["plan", "--structure", "--lead"])).ok).toBe(false)
})

test("the lead of a stop is its drawn page in words, without rows before the build; without one the document's", async () => {
  const read = commands.read
  if (!read) return
  const { ctx, fs, task, plan } = await fixture()
  await fs.writeFile(
    join(task.dir, "01-plan.md"),
    await plan(
      "# Plan\n\n## Summary\n\nThe plain document.\n\n## Done means\n\n### 1. The export downloads\n\nBy a test: a file arrives.\n",
    ),
  )
  const printed = async (args: string[]) => {
    const result = await read(ctx, args)
    return result.ok ? (result.data as { printed: string }).printed : result.error.message
  }
  expect(await printed(["01-plan.md", "--lead"])).toContain("The plain document.")
  await fs.writeFile(
    join(task.dir, "artifacts", "page-plan.html"),
    "<!doctype html><html><head><title>t</title><style>p{color:red}</style></head><body><main><h1>Export orders</h1><p>One button downloads the rows you see.</p><section data-ql-proof></section></main></body></html>",
  )
  const drawn = await printed(["01-plan.md", "--lead"])
  expect(drawn).toContain("One button downloads the rows you see.")
  expect(drawn).not.toContain("How we prove it")
  expect(drawn).not.toContain("The export downloads")
  expect(drawn).not.toContain("The plain document.")
  expect(drawn).not.toContain("color:red")
  // The document itself, with what will prove each result, stays one command away.
  const whole = await printed(["01-plan.md"])
  expect(whole).toContain("The plain document.")
  expect(whole).toContain("The export downloads")
})
