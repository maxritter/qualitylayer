import { expect, test } from "bun:test"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { startTask } from "../../src/core/task/startup.ts"
import { commands } from "../../src/main.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("the executable saves a plan, builds two slices, checks, reviews and promotes an isolated Chat", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    repo.env.CODEX_THREAD_ID = "chat-cli-owner"
    const started = await repo.run(["task", "start", "Plan a local export", "--type", "chat"])
    expect(started.code).toBe(0)
    const slug = String(started.json.task)
    const dir = join(repo.repo, "docs", "plans", slug)
    const plan = "\ufeff# Übersicht\r\n\r\n---\r\n`literal $HOME`\r\n"
    const input = join(repo.root, "plan.md")
    await Bun.write(input, plan)
    const saved = await repo.run(["chat", "plan", "save", "--file", input])
    expect(saved.code).toBe(0)
    expect(
      Buffer.from(await Bun.file(join(dir, "chat-plan.md")).arrayBuffer()).toString("utf8"),
    ).toBe(plan)
    // A Chat writes no step's documents: its plan is chat-plan.md, its slices chat-slices.md.
    expect(await Bun.file(join(dir, "02-implement.md")).exists()).toBe(false)
    expect(await Bun.file(join(dir, "agents", "02-implement.md")).exists()).toBe(false)
    await Bun.write(
      join(repo.repo, "package.json"),
      JSON.stringify({ scripts: { test: "node -e 'process.exit(0)'" } }),
    )
    const printed = await repo.run(["chat", "check"])
    expect(printed.code).toBe(0)
    expect(printed.json.commands).toEqual(["npm run test"])
    expect(printed.json.execute).toBe(false)
    const executed = Bun.spawn(["npm", "run", "test"], {
      cwd: repo.repo,
      env: repo.env,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    })
    expect(await executed.exited).toBe(0)
    const outline = join(repo.root, "slices.md")
    await Bun.write(
      outline,
      [1, 2]
        .map(
          (n) =>
            `## Slice ${n}: Export ${n}\n\n- [ ] T${n} Export ${n}\n  - **Objective:** Export item ${n}.\n  - **Files:** \`item-${n}.ts\`\n  - **Test first:** Reject missing item.\n  - **Done when:**\n    - The item is exported.\n    - verify: \`npm run test\`\n\n**Validation:** automated: \`npm run test\` · manual: none\n`,
        )
        .join("\n"),
    )
    const built = await repo.run(["chat", "build", "--file", outline])
    expect(built.code).toBe(0)
    const helpers = built.json.helpers as { id: string; brief_file: string }[]
    expect(helpers).toHaveLength(2)
    expect((await repo.run(["chat", "promote", "--type", "feature"])).code).not.toBe(0)
    const report = join(repo.root, "report.md")
    for (const [index, helper] of helpers.entries()) {
      expect(await Bun.file(helper.brief_file).text()).toContain("chat-slices.md")
      await Bun.write(report, `done: T${index + 1}\nchecks: npm run test passed\n`)
      expect((await repo.run(["helper", "result", helper.id, "--file", report])).code).toBe(0)
      expect((await repo.run(["progress", "done", "--agent", helper.id])).code).toBe(0)
      const check = await repo.run(["chat", "check", "--slice", String(index + 1)])
      expect(check.json.commands).toEqual(["npm run test"])
      const child = Bun.spawn(["npm", "run", "test"], {
        cwd: repo.repo,
        env: repo.env,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      })
      expect(await child.exited).toBe(0)
    }
    const review = await repo.run(["chat", "review"])
    expect(review.code).toBe(0)
    const reviewer = review.json.helper as { id: string; brief_file: string }
    expect(await Bun.file(reviewer.brief_file).text()).toContain("independent")
    await Bun.write(report, "No findings. Both exports checked.\n")
    const recorded = await repo.run([
      "chat",
      "review",
      "--done",
      "--id",
      reviewer.id,
      "--report",
      report,
    ])
    expect(recorded.code).toBe(0)
    expect(String(recorded.json.file)).toContain(`${join(dir, "research")}/`)
    expect(await Bun.file(join(dir, "03-verify.md")).exists()).toBe(false)
    const promoted = await repo.run(["chat", "promote", "--type", "feature"])
    expect(promoted.code).toBe(0)
    expect(promoted.json.task).toMatchObject({ slug, type: "feature", stage: "plan" })
    expect(promoted.json.then_do).toContain("qualitylayer next")
    expect((await repo.run(["chat", "promote", "--type", "bugfix"])).code).not.toBe(0)
  } finally {
    repo.cleanup()
  }
})

test("Chat plan save round-trips Markdown and changes only its task document", async () => {
  const { ctx, fs } = memCtx({ env: { CODEX_THREAD_ID: "chat-plan-owner" } })
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const started = await startTask(ctx, repo.data, "Plan exports", { type: "chat" })
  if (!started.ok) throw new Error(started.error.message)
  const before = new Map(fs.files)
  const text = "# Übersicht\r\n\r\n---\r\n`echo $HOME`\r\n"
  const chat = commands.chat
  expect(chat).toBeFunction()
  if (!chat) return
  expect((await chat(ctx, ["plan", "save", "--text", text])).ok).toBe(true)
  expect(await fs.readFile(`${started.data.task.dir}/chat-plan.md`)).toBe(text)
  expect(
    [...fs.files].filter(([path, value]) => before.get(path) !== value).map(([path]) => path),
  ).toEqual([`${started.data.task.dir}/chat-plan.md`])
  expect((await chat(ctx, ["plan", "save", "--text", "  "])).ok).toBe(false)
  expect((await chat(ctx, ["plan", "save", "--text", text, "--file", "/input.md"])).ok).toBe(false)
  expect((await chat(ctx, ["plan", "save", "--text", text, "--out", "/escape.md"])).ok).toBe(false)
})
