// What the App's Verify page offers on a change under review, by command: `review candidates`, `choose`,
// `ask`, `findings` and `finding`.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { briefCmd } from "../../src/cli/commands/brief.ts"
import { checkCmd } from "../../src/cli/commands/check.ts"
import { reviewCmd } from "../../src/cli/commands/review.ts"
import { renderText } from "../../src/cli/output.ts"
import { writeConfig } from "../../src/core/config.ts"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { writeBaseline } from "../../src/core/gate/baseline.ts"
import { readComments } from "../../src/core/gate/comments.ts"
import { writeGate } from "../../src/core/gate/gate-types.ts"
import { approvalFields, documentRevision } from "../../src/core/gate/revision.ts"
import { recordSliceCommit } from "../../src/core/git/build-start.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { anotherRunsPath } from "../../src/core/review/findings.ts"
import { advance } from "../../src/core/task/machine.ts"
import { ensureVerifyLog } from "../../src/core/task/reconcile.ts"
import { loadTask, patchReadme, registerProject, type Task } from "../../src/core/task/store.ts"
import { type Ctx, type Result, realCtx } from "../../src/ctx.ts"
import { projectMemory } from "../../src/memory-runtime.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { type Repo, type World, world } from "../helpers/lastingWorld.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { SECURITY_BLOCK } from "../helpers/verifyFixture.ts"

let w: World
beforeAll(async () => {
  w = await world({ offline: true })
})
afterAll(() => w.cleanup())

const text = (result: Result<unknown>) => renderText(result)

/** A task at Verify whose build is one recorded commit on `ql/<name>`. */
async function built(name: string): Promise<{ repo: Repo; task: Task; ctx: Ctx; commit: string }> {
  const repo = await w.repo(name)
  await registerProject(repo.ctx, repo.ref)
  const made = await repo.task(`Build ${name}`)
  const base = (await repo.git("rev-parse", "HEAD")).trim()
  await repo.git("switch", "--quiet", "-c", `ql/${name}`)
  await repo.write({ "src/main.ts": "export const one = 1\n", "src/other.ts": "export {}\n" })
  await repo.git("add", "src")
  await repo.git("commit", "--quiet", "-m", "the build")
  const commit = (await repo.git("rev-parse", "HEAD")).trim()
  const agents = join(made.dir, "agents", "01-plan.md")
  const written = await readFile(agents, "utf8")
  await writeFile(
    agents,
    written.replace(
      /<!-- fill: on the same line[\s\S]*?-->/,
      "**Project checks:** `git --version`",
    ),
  )
  let moved = made
  for (const event of ["gate_approved", "tasks_complete"] as const) {
    const done = await advance(repo.ctx, moved, event)
    if (!done.ok) throw new Error(done.error.message)
    moved = done.data
  }
  await patchReadme(repo.ctx, moved, { branch: `ql/${name}`, base, base_ref: "main" })
  const task = (await loadTask(repo.ctx, repo.ref, made.slug)) as Task
  // The person approved this Plan.
  const plan = join(task.dir, "01-plan.md")
  await writeFile(
    plan,
    patchFrontmatter(await readFile(plan, "utf8"), {
      status: "approved",
      approved: true,
      review_digest: await documentRevision(repo.ctx, task, "01-plan.md"),
      ...(await approvalFields(repo.ctx, task, "01-plan.md")),
    }),
  )
  await writeBaseline(repo.ctx, task)
  await recordSliceCommit(repo.ctx, task, commit)
  const ctx = await agentChat(
    w.root,
    repo.dir,
    ["Take the first one. That finding is not a problem. The other one: fix it."],
    { QUALITYLAYER_TASK: task.slug },
  )
  return { repo, task, ctx, commit }
}

test("findings are listed, and settled only in the final review with the person's words", async () => {
  const { repo, task, ctx } = await built("findings")
  const run = {
    id: "7",
    by: "Codex",
    model: "m",
    state: "done",
    started: 1,
    ended: 2,
    findings: [
      { n: 1, file: "src/main.ts", line: 1, what: "One is never read." },
      { n: 2, file: "src/other.ts", line: 1, what: "Nothing is exported." },
    ],
  }
  await writeFile(anotherRunsPath(task), JSON.stringify([run]))
  const listed = await reviewCmd(ctx, ["findings"])
  expect(listed).toMatchObject({
    ok: true,
    data: { reviewers: [{ id: "7", state: "done", findings: 2 }] },
  })
  expect(text(listed)).toContain("another:7:1  src/main.ts:1  open  Another reviewer · Codex")

  const dismiss = ["finding", "another:7:1", "--dismiss", "It is the public API."]
  const asked = ["--asked", "That finding is not a problem"]
  expect(text(await reviewCmd(ctx, [...dismiss, ...asked]))).toContain("while the final review")
  await writeGate(repo.ctx, task, {
    id: "final-1",
    target: "final",
    opened: Date.now(),
    decision: "pending",
    settled: false,
  } as unknown as Parameters<typeof writeGate>[2])
  expect(text(await reviewCmd(ctx, dismiss))).toContain("Only the person settles a finding")
  expect(text(await reviewCmd(ctx, [...dismiss, "--adopt", ...asked]))).toContain("usage")
  expect(text(await reviewCmd(ctx, ["finding", "another:7:1", ...asked]))).toContain("usage")
  expect(text(await reviewCmd(ctx, ["finding", "another:7:9", "--adopt", ...asked]))).toContain(
    'no finding "another:7:9"',
  )

  expect(await reviewCmd(ctx, [...dismiss, ...asked])).toMatchObject({
    ok: true,
    data: { finding: { disposition: { kind: "dismissed", reason: "It is the public API." } } },
  })
  const memory = await projectMemory(ctx, { id: task.repoId, root: repo.dir, commonDir: "" })
  try {
    expect(JSON.stringify(await memory.search(task.repoId, "public API"))).toContain(
      "Not a problem",
    )
  } finally {
    await memory.close()
  }

  expect(
    await reviewCmd(ctx, ["finding", "another:7:2", "--adopt", "--asked", "The other one: fix it"]),
  ).toMatchObject({ ok: true, data: { finding: { disposition: { kind: "adopted" } } } })
  expect(await readComments(ctx, task)).toMatchObject([
    {
      doc: "final",
      ask: "change",
      remark: "Another reviewer · Codex: Nothing is exported.",
      anchor: { file: "src/other.ts", side: "new", line: 1 },
    },
  ])
}, 60_000)

test("ask refuses what it does not know and a file the change does not touch", async () => {
  const { ctx } = await built("asking")
  expect(text(await reviewCmd(ctx, ["ask", "--file", "README.md"]))).toContain("not in the change")
  expect(text(await reviewCmd(ctx, ["ask", "--everything"]))).toContain("usage")
  expect(text(await reviewCmd(ctx, ["ask", "src/main.ts"]))).toContain("usage")
}, 60_000)

test("the built command starts a reviewer that answers after the command has ended", async () => {
  const f = await tmpRepo()
  try {
    const started = await f.run(["task", "start", "Review me", "--app"])
    const slug = String(started.json.task)
    await f.git(["switch", "--quiet", "-c", "ql/review-me"])
    await writeFile(join(f.repo, "src/main.ts"), "export const value = 1\nexport const more = 2\n")
    await f.git(["add", "src/main.ts"])
    await f.git(["commit", "--quiet", "-m", "the change"])
    const ctx = realCtx({ cwd: f.repo, env: f.env })
    const ref = await resolveRepo(ctx)
    const task = ref.ok ? await loadTask(ctx, ref.data, slug) : null
    if (!task) throw new Error("no task")
    const base = await f.git(["rev-parse", "HEAD~1"])
    await patchReadme(ctx, task, { base, base_ref: "main", branch: "ql/review-me" })
    await recordSliceCommit(ctx, task, await f.git(["rev-parse", "HEAD"]))
    const bin = join(f.root, "reviewer")
    await mkdir(bin)
    await mkdir(join(f.home, ".codex"), { recursive: true })
    f.env.QUALITYLAYER_CODEX_BIN = fakeExecutable(
      bin,
      "codex",
      `import { writeFileSync } from "node:fs"
      await new Response(Bun.stdin.stream()).text()
      const args = process.argv.slice(2)
      writeFileSync(args[args.indexOf("-o") + 1], "## F1 src/main.ts:2\\nMore is never read.\\n")
      console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 2, output_tokens: 3 } }))`,
    )
    const asked = await f.run(["review", "ask", "--file", "src/main.ts", "--task", slug, "--json"])
    expect(asked.json).toMatchObject({ ok: true, run: { by: "Codex", file: "src/main.ts" } })
    let shown: Record<string, unknown> = {}
    for (let turn = 0; turn < 100; turn++) {
      shown = (await f.run(["review", "findings", "--task", slug, "--json"])).json
      if ((shown.reviewers as { state: string }[])[0]?.state !== "running") break
      await Bun.sleep(100)
    }
    expect(shown).toMatchObject({
      reviewers: [{ by: "Codex", state: "done", findings: 1 }],
      findings: [{ file: "src/main.ts", line: 2, what: "More is never read.", state: "open" }],
    })
  } finally {
    f.cleanup()
  }
}, 60_000)

test("a build Verify lost track of: the reply names the commands, and the person picks the commit", async () => {
  const { repo, task, ctx } = await built("lost")
  await repo.git("switch", "--quiet", "main")
  await repo.git("switch", "--quiet", "-c", "ql/again")
  await mkdir(join(repo.dir, "src"), { recursive: true })
  await repo.write({ "src/main.ts": "export const one = 'again'\n" })
  await repo.git("add", "src")
  await repo.git("commit", "--quiet", "-m", "built again")
  await repo.git("branch", "--quiet", "-D", "ql/lost")
  const head = (await repo.git("rev-parse", "HEAD")).trim()
  const listed = await reviewCmd(ctx, ["candidates", task.slug])
  expect(listed).toMatchObject({
    ok: true,
    data: { eligible: true, choices: [{ head, branch: "ql/again", shared: true }] },
  })
  expect(text(listed)).toContain(`${head.slice(0, 12)}  ql/again  built again`)
  await writeConfig(ctx, { independentReview: { enabled: true, mode: "always" } })
  await patchReadme(ctx, task, { overrides: ["+security"] })
  expect(text(await checkCmd(ctx, ["all"]))).toContain("git --version")
  // The security review was done on the build that is gone.
  const log = join(task.dir, "agents", "03-verify.md")
  await ensureVerifyLog(ctx, task)
  await writeFile(log, appendToSection(await readFile(log, "utf8"), "Security", SECURITY_BLOCK))
  const lost = await briefCmd(ctx, ["verify"])
  expect(JSON.stringify(lost)).toContain("qualitylayer review candidates")

  const choose = ["choose", head.slice(0, 9)]
  const asked = ["--asked", "Take the first one"]
  expect(text(await reviewCmd(ctx, choose))).toContain("Only the person chooses")
  expect(text(await reviewCmd(ctx, ["choose", "abc", ...asked]))).toContain("usage")
  expect(text(await reviewCmd(ctx, ["choose", "0123456789", ...asked]))).toContain(
    "No review candidate",
  )
  expect(text(await reviewCmd(ctx, [...choose, ...asked]))).toContain("--shared")
  const chosen = await reviewCmd(ctx, [...choose, "--shared", ...asked])
  expect(chosen).toMatchObject({ ok: true, data: { selected: { head, state: "pending" } } })
}, 60_000)
