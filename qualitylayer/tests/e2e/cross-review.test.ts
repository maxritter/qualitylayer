// The other agent's independent review, end to end: Claude Code plans, a
// stand-in `codex` answers headless and read-only, and opening the Plan gate
// starts that review in the background. The user reads at once; Approve stays
// locked until the review is in and the agent opens the gate again. PATH is
// closed down to the stand-in and the system tools, so no real agent is ever
// started.

import { beforeAll, test as bunTest, describe, expect } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { realpathSync } from "node:fs"
import { chmod, mkdir, symlink } from "node:fs/promises"
import { delimiter, dirname, join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { waitForReview } from "../../src/core/review/cross-runs.ts"
import { listTasks } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { buildHelpers } from "../helpers/buildSuite.ts"
import { approveInCockpit, type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { type AgentTrace, runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { keepRequest, replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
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
 * repository root; `hang` never answers; `fail` exits 1 with nothing. `hold-change` approves the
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
          ? ['console.error("reviewer failed on purpose"); process.exit(1)']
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

/**
 * A task in Plan with a valid draft on disk, ready for `gate open plan`. The Plan's agents'
 * file accepts a new dependency under Risks, which calls the second opinion; `risky: false` leaves it out.
 */
async function designed(
  override?: string,
  { risky = true }: { risky?: boolean } = {},
): Promise<{ slug: string; folder: string }> {
  const planned = await runAgent(repo, "add a --version flag", {
    stopAt: "plan",
    ...(override !== undefined ? { overrides: [override] } : {}),
  })
  const folder = taskFolder(repo.repo, planned.taskSlug)
  const plan = join(folder, "01-plan.md")
  await Bun.write(plan, replaceBody(await Bun.file(plan).text(), TASK_PLAN))
  const agents = join(folder, "agents", "01-plan.md")
  await Bun.write(
    agents,
    keepRequest(
      await Bun.file(agents).text(),
      risky
        ? `${TASK_PLAN_AGENTS}\n## Risks\n\n- A new dependency on the tokenizer crate. Guarded by: \`tests/version.test.ts\`.\n`
        : TASK_PLAN_AGENTS,
    ),
  )
  return { slug: planned.taskSlug, folder }
}

type Row = {
  id: string
  gate: { locked?: string | null } | null
  helpers: { id: string; kind?: string; label?: string; state?: string; line: string | null }[]
}

async function waitReview(point: "plan" | "verify") {
  const ctx = realCtx({ cwd: repo.repo, env: repo.env })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const [task] = await listTasks(ctx, ref.data)
  if (!task) throw new Error("no task")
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
    await fakeCodex("hold")
    const server = await startCockpit(repo)
    repo.onCleanup(() => server.killSync())
    const { folder } = await designed()
    await Bun.write(join(folder, "artifacts", "builder-editor.html"), BUILDER_EDITOR_ARTIFACT)
    const artifact = await Bun.file(join(folder, "01-plan.md")).text()
    await Bun.write(
      join(folder, "01-plan.md"),
      artifact.replace(
        "## Approach",
        "## Interface\n\n<!-- ql:artifact builder-editor -->\n<!-- /ql:artifact -->\n\n## Approach",
      ),
    )

    // The gate opens without waiting: the stand-in is still blocked when this returns.
    const opened = await repo.run(["gate", "open", "plan"])
    expect(opened.json.ok).toBe(true)
    const reviews = opened.json.reviews as Record<string, unknown>[]
    expect(reviews[0]).toMatchObject({
      point: "plan",
      by: "codex",
      state: "running",
      // Outside the App the planner waits for the review with `gate wait`.
      wait: "qualitylayer gate wait",
    })

    // Started read-only on the setting's model, at high effort, with its documents named.
    await until(() => Bun.file(join(repo.root, "codex-args.txt")).exists(), "the reviewer to start")
    const args = (await Bun.file(join(repo.root, "codex-args.txt")).text()).split("\n")
    expect(args.slice(0, 5)).toEqual([
      "exec",
      "-m",
      "gpt-6.3-astra",
      "-c",
      'model_reasoning_effort="high"',
    ])
    expect(args).toContain("read-only")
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
        .replace("1. A.", "1. A.\n   Answer: Taken — addressed in the fixture Plan.")
        .replace(
          "2. B.",
          "2. B.\n   Answer: Kept — existing behavior is intentional in this fixture.",
        ),
    )
    expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
    expect((await row(server)).gate?.locked).toBeNull()
    expect((await decide(server, running.id, "approved")).status).toBe(200)
  })

  test("opening a gate that still waits again is the same moment for the Cockpit, so it does not notify twice", async () => {
    await fakeCodex("instant")
    const server = await startCockpit(repo)
    repo.onCleanup(() => server.killSync())
    await designed()
    const openedAt = async () => ((await row(server)).gate as { opened?: number } | null)?.opened
    await repo.run(["gate", "open", "plan"])
    const first = await openedAt()
    expect(first).toBeNumber()
    await waitReview("plan")
    const cost = (
      await server.json(`/api/tasks/${encodeURIComponent((await row(server)).id)}/cost`)
    ).cost as {
      helpers: { kind: string; tokens: { input: number; cacheRead: number; output: number } }[]
    }
    expect(cost.helpers).toContainEqual(
      expect.objectContaining({
        kind: "cross-review",
        tokens: expect.objectContaining({ input: 200, cacheRead: 800, output: 50 }),
      }),
    )
    await Bun.sleep(5)
    expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
    expect(await openedAt()).toBe(first)

    // A gate the user answered with changes is a new moment: it opens at its own time.
    expect((await decide(server, (await row(server)).id, "changes")).status).toBe(200)
    await Bun.sleep(5)
    await repo.run(["gate", "open", "plan"])
    expect(await openedAt()).toBeGreaterThan(first as number)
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
    await fakeCodex("fail")
    const { folder } = await designed()
    await repo.run(["gate", "open", "plan"])
    const waited = await waitReview("plan")
    expect(waited).toMatchObject({ state: "failed" })
    const review = await Bun.file(join(folder, "reviews", "plan.md")).text()
    expect(review).toContain("The review did not complete (exit 1)")
    expect(review).toContain("reviewer failed on purpose")
    expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
    expect((await approveInCockpit(repo)).json.ok).toBe(true)
  })

  /** The Plan's project check is `bun test`: the build needs bun on its PATH. */
  async function bunOnPath(): Promise<void> {
    // Under `bun run test` this process can be npm's bun package, whose folder holds `bun.exe` and
    // no `bun`: link the running executable under the name the check calls.
    if (process.platform === "win32") {
      repo.env.PATH = `${dirname(process.execPath)}${delimiter}${repo.env.PATH}`
      return
    }
    const bunBin = join(repo.root, "bun-bin")
    await mkdir(bunBin, { recursive: true })
    await symlink(process.execPath, join(bunBin, "bun"))
    repo.env.PATH = `${bunBin}${delimiter}${repo.env.PATH}`
  }

  /** The review of the built change has read the change: its brief names it. */
  const verifyReviewStarted = () =>
    until(async () => {
      const brief = Bun.file(join(repo.root, "codex-brief.txt"))
      return (await brief.exists()) && (await brief.text()).includes("the built change")
    }, "the verify review to start")

  async function reachedVerify(trace: AgentTrace): Promise<void> {
    if (trace.final.json.ok !== true || trace.final.json.phase !== "verify") {
      console.error(
        "Cross-review producer stopped before Verify",
        JSON.stringify(
          trace.steps.slice(-12).map(({ command, result }) => ({
            command,
            code: result.code,
            phase: result.json.phase,
            decision: result.json.decision,
            error: JSON.stringify(result.json.error ?? result.json.errors ?? null).slice(0, 2048),
          })),
        ),
      )
      await reviewDiagnostics()
    }
    expect(trace.final.json).toMatchObject({ ok: true, phase: "verify" })
  }

  test("the Verify worker gives the reviewer the patch for an untracked-only change", async () => {
    await fakeCodex("instant", "APPROVE")
    await Bun.write(join(repo.repo, "baseline.ts"), "previous work\n")
    await repo.git(["add", "--", "baseline.ts"])
    await repo.git(["commit", "-qm", "baseline"])
    const { folder } = await designed(undefined, { risky: false })
    const head = await repo.git(["rev-parse", "HEAD"])
    await Bun.write(join(repo.repo, "src/new file.ts"), "export const added = true\n")
    const result = await repo.run(["review", "verify", "--by", "codex", "--model", "gpt-6.1-sol"])
    expect(result.json.ok).toBe(true)
    const brief = await Bun.file(join(repo.root, "codex-brief.txt")).text()
    expect(brief).toContain("reviews/verify-change.diff")
    const patch = await Bun.file(join(folder, "reviews/verify-change.diff")).text()
    expect(patch).toContain("+++ b/src/new file.ts")
    expect(patch).toContain("+export const added = true")
    expect(patch).not.toContain("baseline.ts")
    expect(await repo.git(["rev-parse", "HEAD"])).toBe(head)
  })

  test("at verify, the second opinion on the built change starts beside the judge", async () => {
    await fakeCodex("instant", "APPROVE")
    await bunOnPath()
    const trace = await runAgent(repo, "add a --version flag", {
      build: true,
      risky: true,
      stopAt: "verify",
    })
    await reachedVerify(trace)
    // The planning went through the Plan's review without the script asking for it: the draft
    // started it, and the gate opened beside it (a review already in needs no wait).
    expect(
      trace.steps.some((s) =>
        ((s.result.json.reviews ?? []) as { point: string }[]).some((r) => r.point === "plan"),
      ),
    ).toBe(true)
    // The judge starts at once; the second opinion on the built change started beside `check all`
    // (or beside the judge if still running), and wait confirms it finished.
    const judged = await buildHelpers(() => repo).assignJudge()
    expect(judged.helper).toMatchObject({ role: "judge" })
    const verifyReviews = [
      ...trace.steps.flatMap(
        (s) => (s.result.json.reviews ?? []) as { point: string; by: string }[],
      ),
      ...((judged.reviews ?? []) as { point: string; by: string }[]),
    ].filter((r) => r.point === "verify")
    expect(verifyReviews[0]).toMatchObject({
      point: "verify",
      by: "codex",
    })
    await verifyReviewStarted()
    expect(await waitReview("verify")).toMatchObject({ state: "done" })
  })

  test("an unavailable second opinion is recorded as failed without blocking the build handoff", async () => {
    // Codex is set up here but cannot start (exit 127, as a shell reports a command it cannot
    // run). A machine without any Codex gets no review at all (`installedAgents`), so the
    // stand-in keeps this case the same on a runner that has none.
    const bin = join(repo.root, "bin")
    await mkdir(bin, { recursive: true })
    fakeExecutable(bin, "codex", "process.exit(127)")
    repo.env.PATH = [bin, SYSTEM_PATH].join(delimiter)
    const trace = await runAgent(repo, "add a --version flag", { risky: true })
    expect(trace.final.json.stop).toBe("implement")
    const drafted = trace.steps.find((s) => s.result.json.drafted === true)
    expect(drafted?.result.json.reviews).toMatchObject([{ by: "codex", point: "plan" }])
    expect(await waitReview("plan")).toMatchObject({ state: "failed" })
    // At the Implement stop no review of the build is running yet.
    expect(await waitReview("verify")).toBeNull()
    expect(await Bun.file(join(repo.root, "codex-args.txt")).exists()).toBe(false)
  })

  test("with the second opinion off for the task, the gate starts no review and tracks none", async () => {
    await fakeCodex("instant")
    await designed("-second-opinion")
    const opened = await repo.run(["gate", "open", "plan"])
    expect(opened.json.ok).toBe(true)
    expect(opened.json.reviews).toBeUndefined()
  })

  test("a plan without risk gets no second opinion", async () => {
    await fakeCodex("instant")
    await designed(undefined, { risky: false })
    const opened = await repo.run(["gate", "open", "plan"])
    expect(opened.json.ok).toBe(true)
    expect(opened.json.reviews).toBeUndefined()
    expect((await approveInCockpit(repo)).json.ok).toBe(true)
  })

  test("the worker runs the review its gate chose and does not decide again from its own look", async () => {
    await fakeCodex("instant")
    // By the worker's own reading this Plan gets no second opinion; the gate that starts it has
    // already decided, and says so on the worker's command line.
    const { folder } = await designed(undefined, { risky: false })
    const own = await repo.run(["review", "plan"])
    expect(own.json.ok).toBe(false)
    expect(String(own.json.error ? (own.json.error as { message: string }).message : "")).toContain(
      "no review by the other agent is set for plan",
    )

    const told = await repo.run(["review", "plan", "--by", "codex", "--model", "gpt-6.1-sol"])
    expect(told.json).toMatchObject({ ok: true, state: "done", by: "codex" })
    expect(await Bun.file(join(folder, "reviews", "plan.md")).text()).toContain("REVISE: 2 items")
    const args = (await Bun.file(join(repo.root, "codex-args.txt")).text()).split("\n")
    expect(args.slice(0, 3)).toEqual(["exec", "-m", "gpt-6.1-sol"])

    await fakeCodex("instant", "APPROVE")
    const repeated = await repo.run(["review", "plan", "--by", "codex", "--model", "gpt-6.1-sol"])
    expect(repeated.json).toMatchObject({ ok: true, state: "done" })
    expect(await waitReview("plan")).toMatchObject({
      state: "done",
      findings: 0,
    })
    expect(await Bun.file(join(folder, "reviews", "plan.md")).text()).toContain("APPROVE")
  })

  test("a worker told to run a reviewer nobody knows refuses it by name", async () => {
    await fakeCodex("instant")
    await designed()
    const refused = await repo.run(["review", "plan", "--by", "unknown-reviewer", "--model", "x"])
    expect(refused.json.ok).toBe(false)
    expect((refused.json.error as { message: string }).message).toContain("--by")
  })
})
