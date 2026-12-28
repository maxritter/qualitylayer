// A review-only task through the executable, as an agent outside the App drives it: started on the
// current branch or a pull request, refused a save before a fresh reviewer ruled, saved with its readable
// file, and the comment posted only through `review post`. GitHub is a scripted gh answering as the real one.

import { expect, test } from "bun:test"
import { chmodSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { quotedBlock } from "../../src/core/quoted.ts"
import { replyInstructions } from "../helpers/brief.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const SESSION = { CODEX_THREAD_ID: "review-cli-owner" }

/** A gh that answers `pr view`, `api user`, the write-permission lookup and `pr comment` as GitHub does. */
function scriptedGh(repo: TmpRepo, permission: "read" | "write"): string {
  const bin = join(repo.root, "gh-bin")
  mkdirSync(bin, { recursive: true })
  const log = join(repo.root, "gh.log")
  const view = JSON.stringify({
    number: 431,
    title: "Usage export as CSV",
    url: "https://github.com/acme/platform/pull/431",
    author: { login: "dana-k", is_bot: false },
    headRefName: "feat/usage-export",
    baseRefName: "main",
    headRefOid: "9f3c2a1",
    commits: [{}, {}, {}, {}],
    additions: 312,
    deletions: 41,
    changedFiles: 9,
  })
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh
echo "$@" >> "${log}"
case "$1 $2" in
  "pr view") echo '${view}' ;;
  "api user") echo "max" ;;
  "pr comment") cat "$5" > "${join(repo.root, "posted.md")}"; echo "https://github.com/acme/platform/pull/431#issuecomment-1" ;;
  *) case "$2" in
       repos/acme/platform/collaborators/*/permission) echo "${permission}" ;;
       *) echo "unexpected gh call: $*" >&2; exit 1 ;;
     esac ;;
esac
`,
  )
  chmodSync(join(bin, "gh"), 0o755)
  return bin
}

async function recordReviewer(repo: TmpRepo, env: Record<string, string>) {
  const points = join(repo.root, "points.md")
  writeFileSync(points, "- P1 The export holds one row per meter and day\n")
  const started = await repo.run(["review", "independent", "--points", points], { env })
  expect(started.code).toBe(0)
  const helper = started.json.helper as { id: string; brief_file: string }
  const report = join(repo.root, "report.md")
  writeFileSync(report, "P1 holds (read). No findings.\n")
  const done = await repo.run(
    ["review", "independent", "--done", "--id", helper.id, "--report", report],
    { env },
  )
  expect(done.code).toBe(0)
  return helper
}

test("a branch review starts, refuses a save before its fresh reviewer, then saves and keeps the workflow's verbs out", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    await repo.git(["switch", "-qc", "feat/sum"])
    // No commits beyond its base: nothing to review, and no task is made.
    const empty = await repo.run(["task", "start", "--type", "review"], { env: SESSION })
    expect(empty.code).not.toBe(0)
    expect(String(empty.stdout + empty.stderr)).toContain("nothing to review")
    writeFileSync(join(repo.repo, "sum.js"), "export const sum = (a, b) => a + b\n")
    await repo.git(["add", "."])
    await repo.git(["commit", "-qm", "Add sum"])
    const started = await repo.run(["task", "start", "--type", "review"], { env: SESSION })
    expect(started.code).toBe(0)
    expect(started.json.type).toBe("review")
    expect(started.json.stage).toBe("chat")
    expect(started.json.start).toMatchObject({
      source: { kind: "branch", branch: "feat/sum" },
      stats: { commits: 1, files: 1 },
      mine: true,
    })
    expect(await replyInstructions(started.json)).toContain("qualitylayer review save")
    const slug = String(started.json.task)
    const dir = join(repo.repo, "docs", "plans", slug)
    const file = join(repo.root, "review.json")
    writeFileSync(
      file,
      JSON.stringify({
        why: "Adds a sum helper.",
        from: "from the branch's commits",
        points: [{ id: "P1", text: "sum adds two numbers", state: "holds", how: "ran" }],
        findings: [],
        checks: [{ name: "npm run test", result: "passed", detail: "ok" }],
      }),
    )
    const early = await repo.run(["review", "save", "--file", file], { env: SESSION })
    expect(early.code).not.toBe(0)
    expect(String(early.stdout)).toContain("review independent")
    await recordReviewer(repo, SESSION)
    const saved = await repo.run(["review", "save", "--file", file], { env: SESSION })
    expect(saved.code).toBe(0)
    expect(saved.json.summary).toBe("1 of 1 points hold; 0 findings.")
    const record = await Bun.file(join(dir, "review.json")).json()
    expect(record).toMatchObject({ independent: true, comment: null, mine: true })
    expect(await Bun.file(join(dir, "01-review.md")).text()).toContain(
      "✓ P1 sum adds two numbers (ran)",
    )
    // The workflow's own verbs refuse a review and name its verbs.
    const gate = await repo.run(["gate", "open", "plan"], { env: SESSION })
    expect(gate.code).not.toBe(0)
    expect(String(gate.stdout)).toContain("review brief | independent | save | post")
    const next = await repo.run(["next"], { env: SESSION })
    expect(next.code).toBe(0)
    expect((next.json.moves as { command: string }[]).map((m) => m.command)).toEqual([
      "qualitylayer review save --file <review.json>",
    ])
    const post = await repo.run(["review", "post"], { env: SESSION })
    expect(post.code).not.toBe(0)
  } finally {
    repo.cleanup()
  }
})

test("the agent that reads a review's brief joins the task: its turn's end reaches the task's live record", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    await repo.git(["switch", "-qc", "feat/sum"])
    writeFileSync(join(repo.repo, "sum.js"), "export const sum = (a, b) => a + b\n")
    await repo.git(["add", "."])
    await repo.git(["commit", "-qm", "Add sum"])
    // Started by something else (the App, a script): this agent's session is not the starter's.
    const started = await repo.run(["task", "start", "--type", "review"])
    expect(started.code).toBe(0)
    const slug = String(started.json.task)
    const agent = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "review-brief-reader" }
    const brief = await repo.run(["review", "brief", "--task", slug], { env: agent })
    expect(brief.code).toBe(0)
    const stop = JSON.stringify({
      session_id: "review-brief-reader",
      hook_event_name: "Stop",
      cwd: repo.repo,
      stop_hook_active: false,
    })
    const hooked = await repo.run(["hook", "live"], { env: agent, input: stop })
    expect(hooked.code).toBe(0)
    const rows = [
      ...new Bun.Glob(`**/tasks/${slug}/live/*/hook.json`).scanSync({
        cwd: join(repo.home, ".qualitylayer"),
        absolute: true,
      }),
    ]
    expect(rows.length).toBe(1)
    expect(await Bun.file(rows[0] as string).json()).toMatchObject({ event: "Stop" })
  } finally {
    repo.cleanup()
  }
})

test("a review's first check command leaves its checks mark; reading a test file does not", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    await repo.git(["switch", "-qc", "feat/sum"])
    writeFileSync(join(repo.repo, "sum.js"), "export const sum = (a, b) => a + b\n")
    await repo.git(["add", "."])
    await repo.git(["commit", "-qm", "Add sum"])
    const started = await repo.run(["task", "start", "--type", "review"])
    const slug = String(started.json.task)
    const agent = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "review-checker" }
    expect((await repo.run(["review", "brief", "--task", slug], { env: agent })).code).toBe(0)
    const bash = (command: string) =>
      JSON.stringify({
        session_id: "review-checker",
        hook_event_name: "PreToolUse",
        cwd: repo.repo,
        tool_name: "Bash",
        tool_use_id: command,
        tool_input: { command },
      })
    const marks = () => [
      ...new Bun.Glob(`**/tasks/${slug}/live/review-checks.json`).scanSync({
        cwd: join(repo.home, ".qualitylayer"),
        absolute: true,
      }),
    ]
    await repo.run(["hook", "live"], { env: agent, input: bash("cat test/sum.test.js") })
    expect(marks()).toEqual([])
    await repo.run(["hook", "live"], { env: agent, input: bash("cd app && bun test") })
    expect(marks().length).toBe(1)
    const first = await Bun.file(marks()[0] as string).json()
    await repo.run(["hook", "live"], { env: agent, input: bash("npx tsc --noEmit") })
    expect(await Bun.file(marks()[0] as string).json()).toEqual(first)
  } finally {
    repo.cleanup()
  }
})

test("with no separate reviewer, the review records that and says no fresh reviewer ruled", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    await repo.git(["switch", "-qc", "feat/one"])
    writeFileSync(join(repo.repo, "one.js"), "export const one = 1\n")
    await repo.git(["add", "."])
    await repo.git(["commit", "-qm", "Add one"])
    const started = await repo.run(["task", "start", "--type", "review"], { env: SESSION })
    expect(started.code).toBe(0)
    const dir = join(repo.repo, "docs", "plans", String(started.json.task))
    const points = join(repo.root, "points.md")
    writeFileSync(points, "- P1 one is 1\n")
    const reviewer = await repo.run(["review", "independent", "--points", points], { env: SESSION })
    // The reply says how to start it, and that writing the report yourself is no independent review.
    expect(String(reviewer.json.instructions)).toContain(
      "writing it yourself is not an independent review",
    )
    const noWhy = await repo.run(["review", "independent", "--unavailable"], { env: SESSION })
    expect(noWhy.code).not.toBe(0)
    const marked = await repo.run(
      ["review", "independent", "--unavailable", "--why", "no subagent tool in this session"],
      { env: SESSION },
    )
    expect(marked.code).toBe(0)
    const file = join(repo.root, "review.json")
    writeFileSync(
      file,
      JSON.stringify({
        why: "Adds one.",
        from: "from the branch's commits",
        points: [{ id: "P1", text: "one is 1", state: "holds", how: "read" }],
      }),
    )
    expect((await repo.run(["review", "save", "--file", file], { env: SESSION })).code).toBe(0)
    expect((await Bun.file(join(dir, "review.json")).json()).independent).toBe(false)
    expect(await Bun.file(join(dir, "01-review.md")).text()).toContain(
      "No fresh reviewer was available",
    )
  } finally {
    repo.cleanup()
  }
})

test("a pull request by someone who cannot write is read, not run, and its comment is posted only by review post", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    const bin = scriptedGh(repo, "read")
    const env = { ...SESSION, PATH: `${bin}:${repo.env.PATH}` }
    const unreadable = await repo.run(["task", "start", "--type", "review", "not a link"], { env })
    expect(unreadable.code).not.toBe(0)
    // A pull request of another repository than this checkout's is refused before any task exists.
    const elsewhere = await repo.run(
      ["task", "start", "--type", "review", "https://github.com/acme/platform/pull/431"],
      { env },
    )
    expect(elsewhere.code).not.toBe(0)
    expect(String(elsewhere.stdout + elsewhere.stderr)).toContain("no remote for acme/platform")
    await repo.git(["remote", "add", "origin", "git@github.com:acme/platform.git"])
    const started = await repo.run(
      ["task", "start", "--type", "review", "https://github.com/acme/platform/pull/431"],
      { env },
    )
    expect(started.code).toBe(0)
    expect(started.json.start).toMatchObject({
      source: {
        kind: "pull-request",
        number: 431,
        by: "dana-k",
        canWrite: false,
        // Its author's words: the agent gets them quoted.
        title: quotedBlock("Usage export as CSV"),
      },
      stats: { commits: 4, files: 9, additions: 312, deletions: 41 },
      mine: false,
    })
    const slug = String(started.json.task)
    expect(slug).toContain("usage-export-as-csv")
    const helper = await recordReviewer(repo, env)
    expect(await Bun.file(helper.brief_file).text()).toContain(
      "dana-k cannot write to this repository: do not run this change's code",
    )
    const file = join(repo.root, "review.json")
    const review = {
      why: "Finance can export usage as CSV.",
      from: "from the pull request",
      points: [{ id: "P1", text: "One row per meter and day", state: "holds", how: "read" }],
      findings: [],
      checks: [],
    }
    writeFileSync(file, JSON.stringify(review))
    const noComment = await repo.run(["review", "save", "--file", file], { env })
    expect(noComment.code).not.toBe(0)
    expect(String((noComment.json.error as { message: string }).message)).toContain(
      '"comment": the comment drafted for the pull request',
    )
    writeFileSync(file, JSON.stringify({ ...review, comment: "I reviewed 9f3c2a1. P1 holds." }))
    expect((await repo.run(["review", "save", "--file", file], { env })).code).toBe(0)
    const dir = join(repo.repo, "docs", "plans", slug)
    expect((await Bun.file(join(dir, "review.json")).json()).comment).toEqual({
      text: "I reviewed 9f3c2a1. P1 holds.",
      posted: null,
    })
    // Nothing reached the pull request yet; the person's post sends it as them.
    expect(await Bun.file(join(repo.root, "posted.md")).exists()).toBe(false)
    const posted = await repo.run(["review", "post"], { env })
    expect(posted.code).toBe(0)
    expect(posted.json.url).toBe("https://github.com/acme/platform/pull/431#issuecomment-1")
    expect(await Bun.file(join(repo.root, "posted.md")).text()).toBe(
      "I reviewed 9f3c2a1. P1 holds.",
    )
    expect((await Bun.file(join(dir, "review.json")).json()).comment.posted).toBe(
      "https://github.com/acme/platform/pull/431#issuecomment-1",
    )
    const again = await repo.run(["review", "post"], { env })
    expect(again.json.already).toBe(true)
    const calls = (await Bun.file(join(repo.root, "gh.log")).text()).split("\n")
    expect(calls.filter((line) => line.startsWith("pr comment"))).toHaveLength(1)
  } finally {
    repo.cleanup()
  }
})
