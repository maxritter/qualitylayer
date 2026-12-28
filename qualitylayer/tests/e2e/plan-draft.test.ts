// The Plan's review starts with the first full draft and the person is told once its findings are
// folded in: through the built binary, a scripted planner of a seven task writes a Plan with no
// slices, runs `qualitylayer plan draft` (which validates it and starts the review), opens the gate
// with Approve locked while the review runs, folds the findings in and opens it again. A stand-in `codex` or `claude` answers headless and
// read-only, and PATH is closed down to the stand-in and the system tools, so no real agent starts.

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { chmod, mkdir } from "node:fs/promises"
import { delimiter, dirname, join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { waitForReview } from "../../src/core/review/cross-runs.ts"
import { listTasks } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { approveInCockpit, type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { settleProcessesIn } from "../helpers/processTree.ts"
import { type AgentTrace, writePlanBody } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder, stopCockpitOf } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

async function waitPlanReview() {
  const ctx = realCtx({ cwd: repo.repo, env: repo.env })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const [task] = await listTasks(ctx, ref.data)
  if (!task) throw new Error("no task")
  return waitForReview(ctx, task, "plan")
}

const SYSTEM_PATH =
  process.platform === "win32"
    ? [
        dirname(Bun.which("git") as string),
        join(process.env.SystemRoot ?? "C:\\Windows", "System32"),
      ].join(delimiter)
    : "/usr/bin:/bin"

/** A repository as every test here starts it: PATH closed down to the system tools, planning in Claude Code. */
async function prepare(fresh: TmpRepo): Promise<void> {
  fresh.env.PATH = SYSTEM_PATH
  // Planning happens in Claude Code.
  fresh.env.CLAUDE_CODE_SESSION_ID = "test-session"
  await mkdir(join(fresh.home, ".claude"), { recursive: true })
  // These walks opt into Automatic; their Plan crosses an explicit trust boundary unless stated otherwise.
  await Bun.write(
    join(fresh.home, ".qualitylayer", "config.json"),
    JSON.stringify({ secondOpinion: { enabled: true } }),
  )
}

// The task at its Plan is the same for every test that writes a Plan: it is walked once and
// each test starts from a copy of it, then writes its own Plan.
const planning = ladder({ rungs: ["plan"], setup: prepare })

let repo: TmpRepo
let cockpit: Cockpit | null = null
let atThePlan: AgentTrace
beforeEach(async () => {
  const walked = await planning.at("plan")
  repo = walked.repo
  atThePlan = walked.trace
})
afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  // The Cockpit an approval started is ended first: the folder is not settled while it runs.
  await stopCockpitOf(repo)
  // A held stand-in reviewer waits for this file, and the review worker the binary detached keeps
  // writing into the folder until it has its answer: free it, let it finish, then remove the folder.
  await Bun.write(join(repo.root, "release"), "")
  await settleProcessesIn(repo.root)
  repo.cleanup()
})

// --- the stand-in reviewers ----------------------------------------------------------------

// The Windows stand-ins find their repository from where they stand (<root>/bin/<name>.exe), so a
// stand-in is the same program in every test and the run compiles it once, not once per test.
const STAND_IN_ROOT = [
  'import {dirname, join} from "node:path"',
  "const root = dirname(dirname(process.execPath))",
]

const FIRST_EVENT = `{"type":"item.started","item":{"type":"command_execution","command":"sed -n 1,40p 01-plan.md"}}`

type Mode = "instant" | "hold"

/** Both agents are set up on this machine: the other vendor can review. */
async function withCodex(): Promise<void> {
  await mkdir(join(repo.home, ".codex"), { recursive: true })
}

/**
 * A `codex` that records how it was started and answers like `codex exec --json -o`. `hold` waits
 * for the file `release` in the repository root before it answers.
 */
async function fakeCodex(mode: Mode, answer = "REVISE: 2 items\n\n1. A.\n2. B."): Promise<void> {
  const bin = join(repo.root, "bin")
  await mkdir(bin, { recursive: true })
  const root = repo.root
  if (process.platform === "win32") {
    fakeExecutable(
      bin,
      "codex",
      [
        'import {existsSync, readFileSync, writeFileSync, renameSync} from "node:fs"',
        ...STAND_IN_ROOT,
        "const args = process.argv.slice(2)",
        'if (args[0] === "--version") { console.log("codex-cli 0.99.0"); process.exit(0) }',
        'writeFileSync(join(root,"codex-args.tmp"),args.join("\\n")+"\\n"); renameSync(join(root,"codex-args.tmp"),join(root,"codex-args.txt"))',
        'writeFileSync(join(root,"codex-brief.tmp"),readFileSync(0)); renameSync(join(root,"codex-brief.tmp"),join(root,"codex-brief.txt"))',
        `console.log(${JSON.stringify(FIRST_EVENT)})`,
        ...(mode === "hold"
          ? ['while(!existsSync(join(root,"release"))) await Bun.sleep(50)']
          : []),
        `writeFileSync(args[args.indexOf("-o")+1],${JSON.stringify(`${answer}\n`)})`,
      ].join("\n"),
    )
  } else {
    const wait = mode === "hold" ? `while [ ! -f "${root}/release" ]; do sleep 0.05; done` : ""
    await Bun.write(
      join(bin, "codex"),
      `#!/bin/sh
if [ "$1" = "--version" ]; then echo "codex-cli 0.99.0"; exit 0; fi
printf '%s\\n' "$@" > "${root}/codex-args.tmp" && mv "${root}/codex-args.tmp" "${root}/codex-args.txt"
cat > "${root}/codex-brief.tmp" && mv "${root}/codex-brief.tmp" "${root}/codex-brief.txt"
out=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-o" ]; then out="$2"; fi
  shift
done
echo '${FIRST_EVENT}'
${wait}
printf '%b\\n' ${JSON.stringify(answer)} > "$out"
`,
    )
    await chmod(join(bin, "codex"), 0o755)
  }
  repo.env.PATH = `${bin}${delimiter}${SYSTEM_PATH}`
}

// --- a seven task at its Plan -----------------------------------------------------------------

/**
 * The Plan of a feature (TASK_PLAN: the summary with its Size and Trust boundary, the
 * acceptance test, contracts and checks), with the boundary it names. A new local endpoint is a
 * trust boundary, so Automatic reads it; "none" is calm.
 */
const PLAN = (boundary = "a new local endpoint the App calls") =>
  TASK_PLAN.replace("**Trust boundary:** none", `**Trust boundary:** ${boundary}`)

/** The task at its Plan (the Plan asked for) with the Plan and its agents' file written. */
async function atPlan(plan: string = PLAN()): Promise<{ slug: string; folder: string }> {
  expect(atThePlan.final.json).toMatchObject({ ok: true, phase: "plan" })
  const slug = atThePlan.taskSlug
  const folder = join(repo.repo, "docs", "plans", slug)
  // The Plan is two files: what people read, and the agents' file, which holds how to start and
  // test. The Plan's frontmatter (the task's identity) stays as the CLI wrote it.
  await writePlanBody(repo.repo, slug, plan, TASK_PLAN_AGENTS)
  return { slug, folder }
}

type Row = {
  id: string
  action: string | null
  gate: { locked?: string | null; opened?: number; reviewedBefore?: true } | null
  helpers: { id: string; kind?: string; label?: string; state?: string; line: string | null }[]
}

async function row(server: Cockpit): Promise<Row> {
  return ((await server.json("/api/tasks")).tasks as Row[])[0] as Row
}

describe("the gate after the draft", () => {
  test("opens at once with Approve locked while the review runs, tells the person they can read, and unlocks when the findings are processed", async () => {
    await withCodex()
    await fakeCodex("hold")
    cockpit = await startCockpit(repo)
    const server = cockpit
    const { slug, folder } = await atPlan()
    await repo.run(["plan", "draft"])

    // The planner opens the gate before the review is in: it opens, locked; the person may read it
    // now, and is told so, but nothing is theirs to decide yet.
    const opened = await repo.run(["gate", "open", "plan"])
    expect(opened.json.ok).toBe(true)
    expect((opened.json.reviews as { state: string }[])[0]?.state).toBe("running")
    expect(String(opened.json.message)).toContain("the person can read it now")
    expect(String(opened.json.message)).toContain("review it in the QualityLayer App")
    const locked = await row(server)
    expect(locked.gate?.locked).toStartWith("Approve unlocks when the Codex review is in (running ")
    expect(locked.action).toBeNull()
    const early = await approveInCockpit(repo, { slug })
    expect(early.json.ok).toBe(false)
    expect((early.json.error as { code: string }).code).toBe("review_pending")

    // The review comes in: its findings still wait for the planner.
    await Bun.write(join(repo.root, "release"), "")
    const waited = await waitPlanReview()
    expect(waited).toMatchObject({ state: "done", findings: 2 })
    const file = join(folder, "reviews", "plan.md")
    expect(file).toEndWith(join("reviews", "plan.md"))
    expect(folder).toBeString()
    await repo.run(["gate", "open", "plan"])
    expect((await row(server)).action).toBeNull()
    expect((await approveInCockpit(repo, { slug })).json.ok).toBe(false)

    // The findings are answered, the gate opens again, and now the person is told.
    await Bun.write(
      file,
      (await Bun.file(file).text())
        .replace("1. A.", "1. A.\n   Answer: Taken · added to the Plan.")
        .replace("2. B.", "2. B.\n   Answer: Kept · the shape stays."),
    )
    const reopened = await repo.run(["gate", "open", "plan"])
    expect(reopened.json.ok).toBe(true)
    const told = await row(server)
    expect(told.gate?.locked).toBeNull()
    expect(told.action).toBe("review")
    expect((await approveInCockpit(repo, { slug })).json.ok).toBe(true)
  })
})

describe("the settings of the second opinion", () => {
  test("a task that asks for no second opinion on the Plan gets none, whatever the setting says", async () => {
    await withCodex()
    await fakeCodex("instant")
    await atPlan()
    expect((await repo.run(["task", "override", "-second-opinion:plan"])).json.ok).toBe(true)
    const drafted = await repo.run(["plan", "draft"])
    expect(drafted.json.reviews).toEqual([])
    const opened = await repo.run(["gate", "open", "plan"])
    expect(opened.json.reviews).toBeUndefined()
  })
})

// --- a Plan review that cannot run (D19) ------------------------------------------------------

/**
 * A `codex` or `claude` that counts its starts in `<name>-attempts.txt` and refuses (a launcher
 * guard that exits 127, say) for its first `refusals` starts, then answers like the real one.
 */
async function fakeFlaky(
  name: "codex" | "claude",
  refusals: number,
  code = 127,
  answer = "REVISE: 1 items\n\n1. The size is off.",
): Promise<void> {
  const bin = join(repo.root, "bin")
  await mkdir(bin, { recursive: true })
  const root = repo.root
  const result = JSON.stringify({ type: "result", result: answer })
  if (process.platform === "win32") {
    // The same program as the script below, compiled: Windows starts no `#!/bin/sh` file.
    fakeExecutable(
      bin,
      name,
      [
        'import {appendFileSync, readFileSync, writeFileSync} from "node:fs"',
        ...STAND_IN_ROOT,
        "const args = process.argv.slice(2)",
        `if (args[0] === "--version") { console.log(${JSON.stringify(`${name} 0.99.0`)}); process.exit(0) }`,
        `const attempts = join(root, ${JSON.stringify(`${name}-attempts.txt`)})`,
        'appendFileSync(attempts, "start\\n")',
        'const n = readFileSync(attempts, "utf8").trim().split("\\n").length',
        "readFileSync(0)",
        `if (n <= ${refusals}) { console.error(${JSON.stringify(`${name} launch refused`)}); process.exit(${code}) }`,
        ...(name === "codex"
          ? [`writeFileSync(args[args.indexOf("-o") + 1], ${JSON.stringify(`${answer}\n`)})`]
          : [`console.log(${JSON.stringify(result)})`]),
      ].join("\n"),
    )
    repo.env.PATH = `${bin}${delimiter}${SYSTEM_PATH}`
    return
  }
  const reply =
    name === "codex"
      ? `out=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-o" ]; then out="$2"; fi
  shift
done
printf '%b\\n' ${JSON.stringify(answer)} > "$out"`
      : `printf '%s\\n' '${result}'`
  await Bun.write(
    join(bin, name),
    `#!/bin/sh
if [ "$1" = "--version" ]; then echo "${name} 0.99.0"; exit 0; fi
echo start >> "${root}/${name}-attempts.txt"
n=$(wc -l < "${root}/${name}-attempts.txt")
cat > /dev/null
if [ "$n" -le ${refusals} ]; then echo "${name} launch refused" >&2; exit ${code}; fi
${reply}
`,
  )
  await chmod(join(bin, name), 0o755)
  repo.env.PATH = `${bin}${delimiter}${SYSTEM_PATH}`
}

const attemptsOf = async (name: string): Promise<number> => {
  const file = Bun.file(join(repo.root, `${name}-attempts.txt`))
  return (await file.exists()) ? (await file.text()).trim().split("\n").length : 0
}

const reviewedBy = (plan: string): string =>
  plan.slice(plan.indexOf("<!-- ql:reviews -->"), plan.indexOf("<!-- /ql:reviews -->"))

describe("a Plan review that cannot run", () => {
  test("when the retry fails too, the Plan says so on Reviewed by, the gate reply tells the agent to say so, and nothing passes silently", async () => {
    await withCodex()
    await fakeFlaky("codex", 99)
    await fakeFlaky("claude", 99, 1)
    const { slug, folder } = await atPlan()
    await repo.run(["plan", "draft"])
    const waited = await waitPlanReview()
    expect(waited).toMatchObject({ state: "failed" })
    // The other vendor was tried, then the fallback reviewer: two starts, no more.
    expect(await attemptsOf("codex")).toBe(1)
    expect(await attemptsOf("claude")).toBe(1)
    const reason = String(waited?.reason)
    expect(reason).toBe("Codex could not be started; then Opus 5.6 stopped with an error")

    // The details stay in the review file, with the exit codes the lead line leaves out.
    const review = await Bun.file(join(folder, "reviews", "plan.md")).text()
    expect(review).toContain("The review did not complete (exit 127)")
    expect(review).toContain("The review did not complete (exit 1)")
    expect(reason).not.toMatch(/exit|127/)

    // The gate opens, Approve is not held back, and the reply says what the person must hear.
    const opened = await repo.run(["gate", "open", "plan"])
    expect(opened.json.ok).toBe(true)
    expect(String(opened.json.message)).toStartWith(`The Plan review could not run: ${reason}.`)
    expect(String(opened.json.message)).toContain("Tell the person so in one plain line")
    expect((opened.json.reviews as { state: string }[])[0]?.state).toBe("failed")
    const reviewed = reviewedBy(await Bun.file(join(folder, "01-plan.md")).text())
    expect(reviewed).toContain(`**The Plan review could not run:** ${reason}.`)
    expect((await approveInCockpit(repo, { slug })).json.ok).toBe(true)
  })
})
