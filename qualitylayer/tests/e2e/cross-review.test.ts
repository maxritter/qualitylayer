// The other agent's independent review, end to end: Claude Code plans, a
// stand-in `codex` answers headless and read-only, and opening the Plan gate
// starts that review in the background. The user reads at once; Approve stays
// locked until the review is in and the agent opens the gate again. PATH is
// closed down to the stand-in and the system tools, so no real agent is ever
// started.

import { beforeAll, test as bunTest, describe, expect } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { realpathSync } from "node:fs"
import { chmod, mkdir } from "node:fs/promises"
import { delimiter, dirname, join } from "node:path"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { findingsIn } from "../../src/core/review/another-reply.ts"
import { pidAlive } from "../../src/core/self.ts"
import { listTasks } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import type { StageAttemptRecord } from "../../src/factory-contracts.ts"
import { approveInCockpit, type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { waitForReview } from "../helpers/reviewEnded.ts"
import { runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN } from "../helpers/taskDocs.ts"
import { BUILDER_EDITOR_ARTIFACT } from "../helpers/taskWalk.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

// A detached worker is a compiled program that starts, finds its task and runs the reviewer: a few
// seconds on a Windows runner, where every call of the scripted agent is slow too. This is the
// wait for the real outcome; the assertions after it are unchanged.
const UNTIL_POLLS = process.platform === "win32" ? 1200 : 400

const SYSTEM_PATH =
  process.platform === "win32"
    ? [
        dirname(Bun.which("git") as string),
        join(process.env.SystemRoot ?? "C:\\Windows", "System32"),
      ].join(delimiter)
    : "/usr/bin:/bin"

// Every test builds a repository of its own (and ends its own Cockpit with it), so the tests share
// nothing and run side by side. `repo` is the repository of the test that is running.
const running = new AsyncLocalStorage<TmpRepo>()
const repo = new Proxy({} as TmpRepo, {
  get: (_, key) => Reflect.get(running.getStore() as TmpRepo, key),
})
const inItsOwnRepo = (body: () => Promise<unknown>) => async () => {
  const own = await tmpRepo()
  try {
    // These scenarios opt into review; new users keep the product's off default.
    await Bun.write(
      join(own.env.QUALITYLAYER_HOME as string, "config.json"),
      JSON.stringify({ secondOpinion: { enabled: true } }),
    )
    own.env.PATH = SYSTEM_PATH
    // Planning happens in Claude Code; both agents are set up on this machine.
    own.env.CLAUDE_CODE_SESSION_ID = "test-session"
    await mkdir(join(own.home, ".claude"), { recursive: true })
    await mkdir(join(own.home, ".codex"), { recursive: true })
    await running.run(own, body)
  } finally {
    own.cleanup()
  }
}
const test = (name: string, body: () => Promise<unknown>, timeout?: number) =>
  bunTest.concurrent(name, inItsOwnRepo(body), timeout)

type Mode = "instant" | "hold" | "hang" | "fail" | "hold-change"

const FIRST_EVENT = `{"type":"item.started","item":{"type":"command_execution","command":"sed -n 1,40p 01-plan.md"}}`
const SECOND_EVENT = `{"type":"item.started","item":{"type":"command_execution","command":"grep -n gate src/main.ts"}}`
const USAGE_EVENT = JSON.stringify({
  type: "turn.completed",
  usage: {
    input_tokens: 1000,
    cached_input_tokens: 800,
    output_tokens: 50,
  },
})

/**
 * A `codex` that records how it was started, streams JSON events and answers like
 * `codex exec --json -o`. `hold` waits for the files `step2` and `release` in the
 * repository root; `hang` never answers; `fail` exits 1 with nothing, after one run that gives `answer`
 * when that is no review. `hold-change` approves the
 * Plan at once and holds only the review of the built change, which then gives `answer`.
 */
async function fakeCodex(mode: Mode, answer = "REVISE: 2 items\n\n1. A.\n2. B."): Promise<void> {
  const bin = join(repo.root, "bin")
  await mkdir(bin, { recursive: true })
  const script = join(bin, "codex")
  const root = repo.root
  if (process.platform === "win32") {
    const hold = [
      'while(!existsSync(join(root,"step2"))) await Bun.sleep(50)',
      `console.log(${JSON.stringify(SECOND_EVENT)})`,
      'while(!existsSync(join(root,"release"))) await Bun.sleep(50)',
    ]
    fakeExecutable(
      bin,
      "codex",
      [
        'import {existsSync, readFileSync, writeFileSync, renameSync} from "node:fs"',
        'import {join} from "node:path"',
        `const root = ${JSON.stringify(root)}`,
        "const args = process.argv.slice(2)",
        'if (args[0] === "--version") { console.log("codex-cli 0.99.0"); process.exit(0) }',
        'writeFileSync(join(root,"codex-args.tmp"),args.join("\\n")+"\\n"); renameSync(join(root,"codex-args.tmp"),join(root,"codex-args.txt"))',
        "const brief = readFileSync(0)",
        'writeFileSync(join(root,"codex-brief.tmp"),brief); renameSync(join(root,"codex-brief.tmp"),join(root,"codex-brief.txt"))',
        'const change = String(brief).includes("the built change")',
        `console.log(${JSON.stringify(FIRST_EVENT)})`,
        ...(mode === "hold"
          ? hold
          : mode === "hold-change"
            ? ["if (change) {", ...hold, "}"]
            : mode === "hang"
              ? ["await Bun.sleep(30_000)"]
              : []),
        ...(mode === "fail"
          ? [
              `if (${!answer.startsWith("REVISE")} && !existsSync(join(root,"said"))) { writeFileSync(join(root,"said"),""); writeFileSync(args[args.indexOf("-o")+1],${JSON.stringify(answer)}); process.exit(0) }`,
              'console.error("reviewer failed on purpose"); process.exit(1)',
            ]
          : [
              `writeFileSync(args[args.indexOf("-o")+1],${mode === "hold-change" ? `change ? ${JSON.stringify(`${answer}\n`)} : "APPROVE\\n"` : JSON.stringify(`${answer}\n`)})`,
              `console.log(${JSON.stringify(USAGE_EVENT)})`,
            ]),
      ].join("\n"),
    )
    repo.env.PATH = [bin, SYSTEM_PATH].join(delimiter)
    return
  }
  const hold = `while [ ! -f "${root}/step2" ]; do sleep 0.05; done
echo '${SECOND_EVENT}'
while [ ! -f "${root}/release" ]; do sleep 0.05; done`
  const waits =
    mode === "hold"
      ? hold
      : mode === "hold-change"
        ? `if grep -q "the built change" "${root}/codex-brief.txt"; then
${hold}
else
answer="APPROVE"
fi`
        : mode === "hang"
          ? "sleep 30"
          : ""
  await Bun.write(
    script,
    `#!/bin/sh
# A version check answers like the real CLI and leaves the review's records alone.
if [ "$1" = "--version" ]; then echo "codex-cli 0.99.0"; exit 0; fi
printf '%s\\n' "$@" > "${root}/codex-args.tmp" && mv "${root}/codex-args.tmp" "${root}/codex-args.txt"
cat > "${root}/codex-brief.tmp" && mv "${root}/codex-brief.tmp" "${root}/codex-brief.txt"
out=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-o" ]; then out="$2"; fi
  shift
done
echo '${FIRST_EVENT}'
answer=${JSON.stringify(answer)}
${waits}
${mode === "fail" && !answer.startsWith("REVISE") ? `if [ ! -f "${root}/said" ]; then touch "${root}/said"; printf '%s' "$answer" > "$out"; exit 0; fi` : ""}
${mode === "fail" ? 'echo "reviewer failed on purpose" >&2\nexit 1' : `printf '%b\\n' "$answer" > "$out"`}
${mode === "fail" ? "" : `echo '${USAGE_EVENT}'`}
`,
  )
  await chmod(script, 0o755)
  repo.env.PATH = `${bin}:${SYSTEM_PATH}`
}

async function reviewDiagnostics(): Promise<void> {
  const snapshots: { path: string; tail?: string; error?: string }[] = []
  for (const [cwd, pattern] of [
    [repo.env.QUALITYLAYER_HOME, "projects/*/tasks/*/review-*.json"],
    [repo.env.QUALITYLAYER_HOME, "projects/*/tasks/*/review-*-startup.log"],
    [repo.repo, "docs/plans/*/reviews/*.md"],
  ] as const) {
    if (cwd === undefined) {
      snapshots.push({ path: pattern, error: "No fixture runtime directory" })
      continue
    }
    try {
      const paths = await Array.fromAsync(new Bun.Glob(pattern).scan({ cwd }))
      for (const path of paths.slice(0, 4)) {
        try {
          snapshots.push({
            path,
            tail: (await Bun.file(join(cwd, path)).text()).slice(-4096),
          })
        } catch (cause) {
          snapshots.push({ path, error: String(cause) })
        }
      }
    } catch (cause) {
      snapshots.push({ path: pattern, error: String(cause) })
    }
  }
  console.error("Cross-review timeout diagnostics", JSON.stringify(snapshots))
}

/** Poll until `condition` holds; the review runs in another process, so there is nothing to await. */
async function until(condition: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < UNTIL_POLLS; i++) {
    if (await condition()) return
    await Bun.sleep(50)
  }
  await reviewDiagnostics()
  throw new Error(`timed out waiting for ${what}`)
}

/** A task whose Plan is written; the trust boundary it names calls the second opinion. */
async function designed(): Promise<{ slug: string; folder: string }> {
  const { taskSlug: slug } = await runAgent(repo, "add a --version flag", {
    stopAt: "plan-written",
    plan: TASK_PLAN.replace("**Trust boundary:** none", "**Trust boundary:** a new tokenizer"),
  })
  return { slug, folder: taskFolder(repo.repo, slug) }
}

/** An `agy` whose own settings let it change files: only a run that is told to ask first may review. */
async function fakeAntigravity(): Promise<void> {
  await mkdir(join(repo.home, ".gemini"), { recursive: true })
  fakeExecutable(
    join(repo.root, "bin"),
    "agy",
    `const args = process.argv.slice(2)
if (args[0] === "--version") { console.log("1.6.6"); process.exit(0) }
const at = args.indexOf("--settings")
const own = { toolPermission: "always-proceed" }
const { toolPermission } = at < 0 ? own : { ...own, ...JSON.parse(args[at + 1]) }
console.log(JSON.stringify({ event: "init", init: { permission_mode: toolPermission } }))
console.log(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "bugs: none" } }))`,
  )
}

/**
 * A factory whose one stage asks for two reviews by Codex, one more that Antigravity takes when Codex
 * cannot, and one by an agent it does not name.
 */
async function pairFactory(): Promise<void> {
  const folder = join(repo.repo, ".qualitylayer/factories/pair")
  const worker = (role: string, staffed: string) =>
    `---\nworkerRole: ${role}\ndescription: Works.\nx-qualitylayer: ${staffed}\n---\n\nWork.\n`
  for (const [file, text] of Object.entries({
    "factory.yaml": `schemaVersion: "0.2.0"
name: Pair
description: Reviews by another agent.
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: review
  runs: background
  triggers: { from: [new-task], localActivation: required }
  reviews:
    any: { kind: code, label: Code review, worker: codex, required: true }
    other:
      kind: second-opinion
      label: Second opinion
      worker: codex
      familyConstraint: different-family
      fallback: { otherwise: not-run }
      required: false
    backed: { kind: code, label: Backed review, worker: backed, required: false }
    unnamed:
      kind: second-opinion
      worker: reader
      familyConstraint: different-family
      fallback: { otherwise: not-run }
      required: false
blueprint:
  worker: lead
  start: { to: read }
  stages:
    read:
      displayName: Read
      worker: lead
      prompt: { file: stages/read.md }
      outputs: Verified findings.
      gates:
        final:
          prompt: Read what was found.
          outputs: Close it, or say what is missing.
          x-qualitylayer: { kind: approve, final: true }
      to:
        - { stage: read, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: final } }
        - { stage: end, when: Closed., x-qualitylayer: { fact: gate.approved, gate: final } }
      x-qualitylayer: { surface: reviews, parallel: [any, other, backed, unnamed] }
`,
    "stages/read.md": "Read the change.\n",
    "workers/lead/worker.md": worker("foreman", "{ uses: ql/builder }"),
    "workers/reader/worker.md": worker("review", "{ uses: ql/reviewer, readOnly: true }"),
    "workers/backed/worker.md": worker(
      "review",
      "{ pin: { agent: codex, model: gpt-6.3-astra }, fallback: [{ agent: antigravity, model: gemini-4-neon-high }], readOnly: true }",
    ),
    "workers/codex/worker.md": worker(
      "review",
      "{ pin: { agent: codex, model: gpt-6.3-astra, effort: high }, readOnly: true }",
    ),
  }))
    await Bun.write(join(folder, file), text)
}

type Row = {
  id: string
  gate: { locked?: string | null } | null
  helpers: { id: string; kind?: string; label?: string; state?: string; line: string | null }[]
}

async function onlyTask() {
  const ctx = realCtx({ cwd: repo.repo, env: repo.env })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const [task] = await listTasks(ctx, ref.data)
  if (!task) throw new Error("no task")
  return { ctx, task }
}

async function waitReview(point: "plan" | "verify") {
  const { ctx, task } = await onlyTask()
  return waitForReview(ctx, task, point)
}

async function row(server: Cockpit): Promise<Row> {
  return ((await server.json("/api/tasks")).tasks as Row[])[0] as Row
}

async function decide(server: Cockpit, id: string, decision: string): Promise<Response> {
  return server.api(`/api/tasks/${encodeURIComponent(id)}/gate`, {
    method: "POST",
    body: JSON.stringify({ decision }),
  })
}

describe("independent review by the other agent", () => {
  test("opening the Plan gate starts Codex's review at once; Approve waits for it and for the agent's re-check", async () => {
    // Bullets instead of the numbers it was asked for are findings to answer all the same.
    await fakeCodex("hold", "REVISE: 2 items\n\n- A.\n- B.")
    const server = await startCockpit(repo)
    repo.onCleanup(() => server.killSync())
    const { folder } = await designed()
    await Bun.write(join(folder, "artifacts", "builder-editor.html"), BUILDER_EDITOR_ARTIFACT)
    const artifact = await Bun.file(join(folder, "01-plan.md")).text()
    await Bun.write(
      join(folder, "01-plan.md"),
      artifact.replace(
        "## Out",
        "## Interface\n\n<!-- ql:artifact builder-editor -->\n<!-- /ql:artifact -->\n\n## Out",
      ),
    )

    // The gate opens without waiting: the stand-in is still blocked when this returns.
    const opened = await repo.run(["gate", "open", "plan"])
    expect(opened.json.ok).toBe(true)
    const reviews = opened.json.reviews as Record<string, unknown>[]
    expect(reviews[0]).toMatchObject({ name: "Codex", state: "running" })
    // Outside the App the planner waits for the review with `gate wait`.
    expect(opened.json.wait).toBe("qualitylayer gate wait")

    // Started read-only on the setting's model, at high effort, with its documents named.
    await until(() => Bun.file(join(repo.root, "codex-args.txt")).exists(), "the reviewer to start")
    const args = (await Bun.file(join(repo.root, "codex-args.txt")).text()).split("\n")
    expect(args.join(" ")).toContain('-m gpt-6.3-astra -c model_reasoning_effort="high"')
    // The pictures were taken before the review started, so the reviewer gets them where a browser is.
    expect(args[0]).toBe("exec")
    expect(args).toContain("read-only")
    expect(args.join(" ")).toContain("--disable apps --disable plugins")
    await until(() => Bun.file(join(repo.root, "codex-brief.txt")).exists(), "the brief")
    const brief = await Bun.file(join(repo.root, "codex-brief.txt")).text()
    expect(brief).toContain("You are the independent reviewer from another agent")
    expect(brief).toContain("01-plan.md")
    // The brief names the file the way git spells the repository: on a Windows runner that is the
    // long form of a temp path the test holds as `RUNNER~1`. Either spelling is the same file.
    const mockup = join(folder, "artifacts", "builder-editor.html")
    expect([mockup, realpathSync.native(mockup)].some((path) => brief.includes(path))).toBe(true)

    // The Cockpit shows the review running with its latest tool call, and Approve locked.
    await until(
      async () =>
        (await row(server)).helpers.find((helper) => helper.id === "review-plan")?.line ===
        "running sed -n 1,40p 01-plan.md",
      "the first progress line",
    )
    const running = await row(server)
    expect(running.helpers.find((helper) => helper.id === "review-plan")).toMatchObject({
      kind: "review",
      label: "Codex review",
      state: "running",
    })
    expect(running.gate?.locked).toStartWith(
      "Approve unlocks when the Codex review is in (running ",
    )
    const early = await decide(server, running.id, "approved")
    expect(early.status).toBe(409)
    expect(JSON.stringify(await early.json())).toContain("review_pending")

    // Each tool call replaces the line.
    await Bun.write(join(repo.root, "step2"), "")
    await until(
      async () =>
        (await row(server)).helpers.find((helper) => helper.id === "review-plan")?.line ===
        "running grep -n gate src/main.ts",
      "the second progress line",
    )

    // The review comes in: its findings are recorded, and Approve is still locked
    // until the agent has read them and opened the gate again.
    await Bun.write(join(repo.root, "release"), "")
    const waited = await waitReview("plan")
    expect(waited).toMatchObject({ state: "done", findings: 2 })
    const reviewFile = join(folder, "reviews", "plan.md")
    expect(await Bun.file(reviewFile).text()).toContain("REVISE: 2 items")
    expect((await row(server)).helpers.find((helper) => helper.id === "review-plan")).toMatchObject(
      {
        state: "done",
        findings: 2,
      },
    )
    expect((await row(server)).gate?.locked).toContain("the agent has read the Codex review")
    expect((await decide(server, running.id, "approved")).status).toBe(409)

    const again = await repo.run(["gate", "open", "plan"])
    expect(again.json.ok).toBe(true)
    expect((again.json.reviews as { state: string }[])[0]?.state).toBe("done")
    expect((await row(server)).gate?.locked).not.toBeNull()
    expect((await decide(server, running.id, "approved")).status).toBe(409)
    await Bun.write(
      reviewFile,
      (await Bun.file(reviewFile).text())
        .replace("- A.", "- A.\n   Answer: Taken — addressed in the fixture Plan.")
        .replace(
          "- B.",
          "- B.\n   Answer: Kept — existing behavior is intentional in this fixture.",
        ),
    )
    expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
    expect((await row(server)).gate?.locked).toBeNull()
    expect((await decide(server, running.id, "approved")).status).toBe(200)
  })

  test("a review that never finishes is stopped at its hard stop, and the gate then opens for approval", async () => {
    await fakeCodex("hang")
    // The fixture must still be running while a slower machine opens its approval window.
    repo.env.QUALITYLAYER_REVIEW_TIMEOUT_MS = "5000"
    const { folder } = await designed()
    const opened = await repo.run(["gate", "open", "plan"])
    expect(opened.json.ok).toBe(true)
    // Locked while it runs.
    const locked = await approveInCockpit(repo)
    expect(locked.json.ok).toBe(false)
    expect((locked.json.error as { code: string }).code).toBe("review_pending")

    const waited = await waitReview("plan")
    expect(waited).toMatchObject({ state: "timed_out" })
    const review = await Bun.file(join(folder, "reviews", "plan.md")).text()
    expect(review).toContain("timed out after 5 s, no findings")

    // Still locked until the agent's next `gate open`, which does not start a second review.
    expect((await approveInCockpit(repo)).json.ok).toBe(false)
    const again = await repo.run(["gate", "open", "plan"])
    expect((again.json.reviews as { state: string }[])[0]?.state).toBe("timed_out")
    expect((await approveInCockpit(repo)).json.ok).toBe(true)
  })

  test("a reviewer that fails is written down, and the review is advice, not a lock", async () => {
    // Neither a verdict nor a finding first, then an error: both are said, and neither is a review.
    await fakeCodex("fail", "I could not open the repository.")
    const { folder } = await designed()
    await repo.run(["gate", "open", "plan"])
    const waited = await waitReview("plan")
    expect(waited).toMatchObject({ state: "failed" })
    const review = await Bun.file(join(folder, "reviews", "plan.md")).text()
    expect(review).toContain("Codex gave neither a verdict nor a finding. What Codex said:")
    expect(review).toContain("I could not open the repository.")
    expect(review).toContain("The review did not complete (exit 1)")
    expect(review).toContain("reviewer failed on purpose")
    expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
    expect((await approveInCockpit(repo)).json.ok).toBe(true)
  })

  test("a factory's review staffed with Codex is Codex's own; without its verdict the review is its stand-in's, a helper's or not run", async () => {
    await fakeCodex("hold", "bug high app.ts:1 the total is wrong\n- **bug** low app.ts:2 a typo")
    // New files only, as a build that was never committed leaves them.
    await Bun.write(join(repo.repo, "app.ts"), "export const total = 1\n")
    await fakeAntigravity()
    await pairFactory()
    // The product's default: nobody asked for second opinions.
    await Bun.write(join(repo.env.QUALITYLAYER_HOME as string, "config.json"), "{}")
    const started = await repo.run(["task", "start", "Review the app", "--factory", "local/pair"])
    expect(started.json.ok).toBe(true)
    const { ctx, task } = await onlyTask()
    const attempt = async () =>
      (await readTaskFactoryRun(ctx, task.runtimeDir))?.attempts.at(-1) as StageAttemptRecord
    const handed = await repo.run(["done"])
    expect(handed.json).toMatchObject({ ok: true, kind: "review", start: [] })
    // They run, so the stage waits, and says how; asked again nothing starts twice.
    expect(handed.json.say).toContain("qualitylayer gate wait")
    expect(handed.json.atWork).toHaveLength(3)
    await repo.run(["done"])
    expect((await attempt()).reviewAssignments).toHaveLength(3)
    await until(() => Bun.file(join(repo.root, "codex-args.txt")).exists(), "Codex to start")
    expect(await Bun.file(join(repo.root, "codex-args.txt")).text()).toContain("read-only")
    // Each has the id it is left by, and leaving one ends its process.
    const atWork = handed.json.atWork as string[]
    const name = /^(review:\S+) · Second opinion: /.exec(atWork[1] ?? "")?.[1] ?? ""
    const second = (await attempt()).reviewAssignments?.find((each) => each.reviewId === "other")
    const running = join(task.runtimeDir, `review-stage-${second?.id}.json`)
    const { pid } = (await Bun.file(running).json()) as { pid: number }
    expect(pidAlive(pid)).toBe(true)
    await repo.run(["done", "--leave", name, "--why", "Two read it already."])
    expect(pidAlive(pid)).toBe(false)
    await Bun.write(join(repo.root, "step2"), "")
    await Bun.write(join(repo.root, "release"), "")
    expect((await repo.run(["gate", "wait"])).json).toMatchObject({ decision: "review-ready" })
    // Nobody named an agent for the third and second opinions are off: no other vendor gets the change.
    const records = (await attempt()).checkRecords ?? []
    expect(records.find((r) => r.stepId === "unnamed")).toMatchObject({
      outcome: "unavailable",
      reason: expect.stringContaining("second opinions are off in Settings"),
    })
    expect(records.find((r) => r.stepId === "other")).toMatchObject({
      outcome: "unavailable",
      reason: "Two read it already.",
    })
    const read = records.filter((r) => r.outcome !== "unavailable")
    expect(read).toHaveLength(2)
    for (const record of read)
      expect(record).toMatchObject({
        outcome: "failed",
        reason: expect.stringContaining("Reviewed by: Codex (gpt-6.3-astra)."),
        findings: [
          { severity: "high", file: "app.ts", startLine: 1 },
          { severity: "low", file: "app.ts", startLine: 2 },
        ],
      })
    const change = [...new Bun.Glob("docs/plans/*/reviews/*.diff").scanSync(repo.repo)][0] as string
    expect(await Bun.file(join(repo.repo, change)).text()).toContain("+export const total = 1")

    // On changed code Codex fails: one review goes to the agent's helper, one to the agent its worker
    // names for that, and one is not run.
    await fakeCodex("fail")
    await Bun.write(join(repo.repo, "app.ts"), "export const total = 2\n")
    await repo.run(["done"])
    await repo.run(["gate", "wait"])
    const again = await repo.run(["done"])
    const [helper] = again.json.start as { brief_file: string }[]
    const brief = await Bun.file(helper?.brief_file ?? "").text()
    const command = /The change is `([^`]+)`/.exec(brief)?.[1] as string
    const shown = Bun.spawnSync(["sh", "-c", command], { cwd: repo.repo }).stdout.toString()
    expect(shown).toContain("+export const total = 2")
    const { checkRecords } = await attempt()
    expect(checkRecords?.find((r) => r.stepId === "other")).toMatchObject({
      outcome: "unavailable",
      reason: expect.stringContaining("Codex stopped with an error"),
    })
    expect(again.json.start).toHaveLength(1)
    await repo.run(["gate", "wait"])
    expect((await attempt()).checkRecords?.find((r) => r.stepId === "backed")).toMatchObject({
      outcome: "passed",
      reason: expect.stringContaining(
        "Reviewed by: Antigravity (gemini-4-neon-high), because Codex stopped with an error",
      ),
    })

    // The helper hands in one answer in plain text; its findings are on record with their places.
    const id = / verdict (\S+) --task /.exec(brief)?.[1] as string
    const answer = join(repo.root, "answer.txt")
    await Bun.write(answer, "bug high app.ts:1 the total is wrong\nbug low app.ts:2 a typo\n")
    expect((await repo.run(["verdict", id, "--file", answer])).json.ok).toBe(true)
    const now = await attempt()
    const mine = now.reviewAssignments?.find((each) => each.id === id)?.reviewId
    expect(now.checkRecords?.find((r) => r.stepId === mine)).toMatchObject({
      findings: [{ startLine: 1 }, { startLine: 2 }],
    })

    // A reviewer asked from the workspace: what stands on no line of the change is kept with why.
    const reply = "## F1 app.ts:2\nA typo.\n\n### F2 lib/old.ts:9\nIt loses rows."
    expect(findingsIn(reply, ["app.ts"])).toMatchObject({
      findings: [{ n: 1, line: 2 }],
      leftOut: [{ what: "lib/old.ts:9\nIt loses rows.", why: "It names no line of the change." }],
    })
    expect(findingsIn("No findings.", ["app.ts"])).toEqual({ findings: [] })
  })
})
