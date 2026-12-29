// The page of a stop by command: `artifact new page-<stop>` starts it from its own scaffold, and the
// reply at the stop says where the person reads it.

import { afterEach, expect, test } from "bun:test"
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { showStop } from "../../src/cli/commands/stop-shown.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { runCheckSteps } from "../../src/core/next/check-steps.ts"
import { unprovenSteps } from "../../src/core/next/steps.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { recordEvidence } from "../../src/core/review/screens-record.ts"
import { loadTask, registerProject } from "../../src/core/task/store.ts"
import { type Result, realCtx } from "../../src/ctx.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { TASK_PLAN as PLAN, replaceBody } from "../helpers/taskDocs.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true })
})

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}

/** A task of `factory` at its first stage, approved in the agent's chat, on a computer with no App. */
async function started(factory: string, ...flags: string[]) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-stop-page-")))
  roots.push(root)
  const cwd = join(root, "shop")
  const base = {
    HOME: root,
    QUALITYLAYER_HOME: join(root, "home"),
    PATH: "/usr/bin:/bin",
    QUALITYLAYER_NO_COCKPIT: "1",
    QUALITYLAYER_NO_BROWSER: "1",
    QUALITYLAYER_CHROME: "none",
  }
  const ctx = realCtx({ cwd, env: base })
  await ctx.fs.mkdir(cwd)
  for (const args of [
    ["init", "-q"],
    ["config", "user.email", "t@example.invalid"],
    ["config", "user.name", "Tester"],
  ])
    await ctx.git.run(cwd, args)
  await ctx.fs.writeFile(join(cwd, "app.txt"), "one\n")
  await ctx.git.run(cwd, ["add", "-A"])
  await ctx.git.run(cwd, ["commit", "-qm", "init"])
  const repo = unwrap(await resolveRepo(ctx))
  await registerProject(ctx, repo)
  const words = ["Receipts miss the tax", "--factory", factory, "--terminal", ...flags]
  const { task: slug } = unwrap(await startTaskCmd(ctx, words)) as { task: string }
  const bound = realCtx({ cwd, env: { ...base, QUALITYLAYER_TASK: slug } })
  const task = await loadTask(bound, repo, slug)
  if (task === null) throw new Error("no task")
  return { ctx: bound, task, root }
}

test("a stop's page starts from its own scaffold: the proof's place, no draft's sections, no second guide", async () => {
  const { ctx, task } = await started("ql/standard")
  const made = unwrap(await artifactCmd(ctx, ["new", "page-plan"])) as Record<string, unknown>
  expect(made.path).toBe(join(task.dir, "artifacts/page-plan.html"))
  expect(String(made.message)).toContain("artifact check page-plan --render")
  const html = await ctx.fs.readFile(join(task.dir, "artifacts/page-plan.html"))
  expect(html).toContain("<section data-ql-proof></section>")
  expect(html).not.toContain("What this shows")
  expect(html).not.toMatch(/\{\{[A-Z_]+\}\}|\d(?:vh|dvh)\b|position:\s*(?:fixed|sticky)/)
  // Only the task's own stops are reserved: another page-… name is a design like any other.
  for (const name of ["settings", "page-layout"]) {
    const draft = unwrap(await artifactCmd(ctx, ["new", name])) as Record<string, unknown>
    expect(await ctx.fs.readFile(join(task.dir, String(draft.file)))).toContain("What this shows")
    // Inside a task its one text says how to draw.
    expect(String(draft.message)).not.toContain("artifact guide")
  }
})

test("without Chrome the check still leads on: read the source, never a picture nobody can take", async () => {
  const { ctx, task } = await started("ql/standard")
  unwrap(await artifactCmd(ctx, ["new", "page-plan"]))
  await writeFile(
    join(task.dir, "artifacts/page-plan.html"),
    PAGE.replace("<html>", '<html lang="en">'),
  )
  for (const flags of [[], ["--render"]]) {
    const checked = unwrap(await artifactCmd(ctx, ["check", "page-plan", ...flags])) as {
      valid: boolean
      then_do?: string
      next: string
    }
    expect(checked.valid).toBe(true)
    expect(checked.then_do).toBeUndefined()
    expect(checked.next).toContain("Read its source once")
    expect(JSON.stringify(checked)).not.toContain("artifact shot")
  }
})

const PAGE = `<!doctype html><html><head><title>Receipts</title><meta name="description" content="Tax"></head><body><main><h1>The tax line is missing</h1><section data-ql-proof></section></main></body></html>`

test("where no browser opens, the person gets the page as the App shows it, else the document", async () => {
  const { ctx, task } = await started("ql/standard")
  const plan = join(task.dir, "01-plan.md")
  expect((await showStop(ctx, task, "read the Plan")).words).toContain(`\`${plan}\``)
  await writeFile(
    plan,
    replaceBody(
      await readFile(plan, "utf8"),
      "# Plan\n\n## Done means\n\n### 1. The receipt lists the tax\n\nBy a test: one receipt.\n",
    ),
  )
  await ctx.fs.mkdir(join(task.dir, "artifacts"))
  const source = join(task.dir, "artifacts/page-plan.html")
  await writeFile(source, PAGE)
  const { words } = await showStop(ctx, task, "read the Plan")
  const given = /`([^`]+)`/.exec(words)?.[1] ?? ""
  expect(given).not.toBe(source)
  const html = await readFile(given, "utf8")
  expect(html).toContain("The tax line is missing")
  expect(html).not.toContain("How we prove it")
  expect(html).not.toContain("The receipt lists the tax")
  expect(await readFile(source, "utf8")).toBe(PAGE)
})

test("a stage of the factory's own waits for the person with or without a page, and says where the drawn one is", async () => {
  const { ctx, task, root } = await started("ql/bugfix", "--type", "bug")
  await ctx.fs.writeFile(join(root, "found.md"), "# Reproduced\n\nThe line is missing.\n")
  const run = await readTaskFactoryRun(ctx, task.runtimeDir)
  const reply = unwrap(
    await factoryCmd(ctx, [
      "complete",
      "--attempt",
      run?.executingAttemptId ?? "",
      "--output",
      join(root, "found.md"),
    ]),
  ) as { message: string }
  // A page is the agent's choice: without one nobody is told that something is missing.
  expect(reply.message).not.toContain("page-reproduce")
  expect(reply.message).toContain("waits for the person's decision")
  // Nothing is drawn: the agent shows what it found itself, never the empty start of a page.
  unwrap(await artifactCmd(ctx, ["new", "page-reproduce"]))
  const { url, words } = await showStop(ctx, task, "read Reproduce")
  expect(url).toBeUndefined()
  expect(words).toContain("in your message")
  await writeFile(join(task.dir, "artifacts/page-reproduce.html"), PAGE)
  expect((await showStop(ctx, task, "read Reproduce")).words).toContain("page-reproduce.html")
  // An approval of another stage, one that is not even written yet, is none for this one.
  const early = await gateCmd(ctx, ["decide", "approve", "--asked", "I approve the root cause."])
  expect(early).toMatchObject({
    error: { message: expect.stringContaining("approved Root cause, and Reproduce waits now") },
  })
  // Its own approval needs no word of a list, only the person's message.
  const env = { QUALITYLAYER_HOME: join(root, "home"), QUALITYLAYER_TASK: task.slug }
  const chat = await agentChat(root, join(root, "shop"), ["Genau das ist der Fehler, weiter."], env)
  expect(await gateCmd(chat, ["decide", "approve", "--asked", "Ja, weiter"])).toMatchObject({
    error: { message: expect.stringContaining("ask them once") },
  })
  unwrap(await gateCmd(chat, ["decide", "approve", "--asked", "genau das ist der Fehler"]))
  expect((await readTaskFactoryRun(ctx, task.runtimeDir))?.attempts.at(-1)?.stageId).toBe(
    "root-cause",
  )
})

test("a step the Plan proves by a screenshot is shown by its picture, never by a made-up command", async () => {
  const { ctx, task } = await started("ql/standard")
  const plan = join(task.dir, "01-plan.md")
  const text = PLAN.replace("`app --version` prints", "By a screenshot: `app --version` prints")
  await ctx.fs.writeFile(plan, replaceBody(await ctx.fs.readFile(plan), text))
  expect(await unprovenSteps(ctx, task)).toMatchObject([{ id: "A1", shown: true }, { id: "A2" }])
  const pixel =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
  for (const step of ["A1", "A2"])
    await recordEvidence(
      ctx,
      task,
      { kind: "picture", run: step, step, mode: "scripted", buildRevision: "r1" },
      Buffer.from(pixel, "base64"),
    )
  expect((await unprovenSteps(ctx, task)).map(({ id }) => id)).toEqual(["A2"])
  // The picture is of another build than the code now: it is due again, with the move that takes it.
  const { needs, stood } = unwrap(await runCheckSteps(ctx, task))
  expect(stood).not.toContain("A1")
  expect(needs).toContainEqual({
    what: "A1's picture is older than the code",
    move: expect.stringContaining("--step A1"),
  })
})
