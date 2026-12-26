// The pull request's life after the approval, through the built binary and the App's server, with a
// scripted `gh` that changes what GitHub says between steps: a task ships with its pull request
// open; the server's poll (given a short cadence by the test, standing for its minute) finds two
// threads, a request for changes and a failing check, and the task is back under what waits on
// the person; the agent's `next --task` on the shipped task triages them, builds the fix, has it
// re-checked and stops at "push the fix in the App"; the person's click pushes to a local bare
// origin and nothing before it does; and a merge closes the task, once.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { existsSync } from "node:fs"
import { delimiter, join } from "node:path"
import { recordEdits } from "../../src/core/git/session-edits.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { QUOTED } from "../../src/core/quoted.ts"
import type { PrFix } from "../../src/core/ship/pr-words.ts"
import { realCtx } from "../../src/ctx.ts"
import { type Cockpit, decideInCockpit, startCockpit } from "../helpers/cockpit.ts"
import { type FakeGh, installFakeGh } from "../helpers/fakeGh.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(240_000)

type Waiting = {
  threads: number
  failing: number
  changes: boolean
  fixReady: boolean
  left: boolean
}
type Row = {
  id: string
  slug: string
  stage: string
  closing: { how?: string } | null
  pullRequest?: {
    state: string
    waiting: Waiting
    checks: { name: string; result: string }[]
    fix?: PrFix
  }
}

let repo: TmpRepo
let gh: FakeGh
let server: Cockpit
let slug = ""

const remoteHeads = () => repo.git(["ls-remote", "--heads", "origin"])

async function row(): Promise<Row> {
  const listed = await server.json("/api/tasks")
  return (listed.tasks as Row[])[0] as Row
}

/** The list until `ok` holds for the task, within the poll's cadence (200 ms in this suite). */
async function until(what: string, ok: (r: Row) => boolean, ms = 15_000): Promise<Row> {
  const end = Date.now() + ms
  for (;;) {
    const r = await row()
    if (ok(r)) return r
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(r.pullRequest ?? null)}`)
    await Bun.sleep(100)
  }
}

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  await repo.git(["switch", "--quiet", "-c", "feature/version"])
  await repo.git(["init", "--bare", "--quiet", join(repo.root, "remote.git")])
  await repo.git(["remote", "add", "origin", join(repo.root, "remote.git")])
  gh = installFakeGh(repo.root)
  repo.env.PATH = `${gh.bin}${delimiter}${repo.env.PATH}`
  // The server's poll runs on this cadence instead of its minute.
  repo.env.QUALITYLAYER_TEAM_POLL_MS = "200"
  server = await startCockpit(repo)
  const trace = await runAgent(repo, "add a --version flag to the cli", {
    build: true,
    gate: (target) => (target === "final" ? "external" : "approve"),
    onExternalGate: async () => {
      for (let i = 0; i < 200; i++) {
        const r = await row()
        if (r?.slug !== undefined && r.stage === "verify") break
        await Bun.sleep(50)
      }
      const decided = await decideInCockpit(repo, "approved", { ship: "pull-request" })
      expect(decided.status).toBe(200)
    },
  })
  slug = trace.taskSlug
  expect(trace.final.json.done).toBe(true)
})

afterAll(async () => {
  await server?.kill()
  repo?.cleanup()
})

test("the task ships with its pull request open and stays under Open now; nothing waits yet", async () => {
  const r = await row()
  expect(r.stage).toBe("shipped")
  expect(r.pullRequest).toMatchObject({
    state: "open",
    waiting: { threads: 0, failing: 0, changes: false, fixReady: false },
  })
  expect(existsSync(join(repo.root, "gh-state", "created"))).toBe(true)
})

// Since 12.9 the closing record stays on disk (ship/closing-record.ts): the pull request opens from
// the branch as built, whichever of the click and the agent's wait applied the approval.
test("the pull request opened from the branch as built, whichever of the click and the agent's wait applied the approval", async () => {
  const remote = await Bun.file(join(gh.state, "created-remote")).text()
  const head = remote.match(/^([0-9a-f]{40,64})\trefs\/heads\/feature\/version$/m)?.[1]
  expect(head).toBeDefined()
  expect(head).toBe((await repo.git(["rev-parse", "feature/version"])).trim())
  expect((await repo.git(["log", "-1", "--format=%s", head as string])).trim()).not.toBe(
    `ship: ${slug}`,
  )
})

test("the poll finds two threads, a request for changes and a failing check by itself", async () => {
  gh.pull({
    reviewDecision: "CHANGES_REQUESTED",
    checks: [
      { name: "CI · Linux", conclusion: "SUCCESS" },
      {
        name: "CI · macOS shard 2",
        conclusion: "FAILURE",
        detailsUrl: "https://github.com/acme/web/actions/runs/9001/job/3",
      },
    ],
  })
  gh.threads([
    {
      id: "T1",
      path: "src/main.ts",
      line: 4,
      comments: [{ id: "C1", by: "anna", body: "Why a second constant?" }],
    },
    {
      id: "T2",
      path: "src/main.ts",
      line: 9,
      comments: [{ id: "C2", by: "ben", body: "This reads the version twice." }],
    },
  ])

  // One poll may read the pull request just before the fixture changes it and the threads just
  // after, so wait for the whole picture, not for the threads alone.
  const r = await until(
    "the threads and the failing check arrive",
    (x) => x.pullRequest?.waiting.threads === 2 && x.pullRequest?.waiting.failing === 1,
  )

  // The closing commit the approval made can still lack on the remote, made within the same second
  // as this read: it is no fix, whatever its time says.
  expect(r.pullRequest?.waiting).toMatchObject({
    threads: 2,
    failing: 1,
    left: false,
    fixReady: false,
  })
  expect(r.pullRequest?.checks.map((c) => c.result)).toEqual(["passed", "failed"])
})

test("`ship --task` on the shipped task hands out the triage, with the failing check as an item to fix", async () => {
  let reply = await repo.run(["ship", "--task", slug])
  if (reply.json.phase === "ship") reply = await repo.run(["ship", "--task", slug])

  expect(reply.json).toMatchObject({ phase: "review-triage", open_threads: 2 })
  expect(String(reply.json.instructions)).toContain("Leave fixes uncommitted")
  expect(String(reply.json.instructions)).not.toMatch(/and commit\.|commit the\s+named files/i)
  const failing = reply.json.failing_checks as { name: string; log_command: string }[]
  expect(failing).toHaveLength(1)
  expect(failing[0]).toMatchObject({
    name: "CI · macOS shard 2",
    log_command: "gh run view 9001 --log-failed",
  })
})

test("the decisions come back as the fix round: the agreed thread and the failing check, for the session to fix", async () => {
  const answered = await repo.run([
    "review",
    "decide",
    "pr:T1",
    "--task",
    slug,
    "--as",
    "answer",
    "--note",
    "The second constant keeps the build define apart.",
  ])
  expect(answered.json, answered.stderr).toMatchObject({ ok: true })
  const fix = await repo.run([
    "review",
    "decide",
    "pr:T2",
    "--task",
    slug,
    "--as",
    "fix",
    "--note",
    "read it once",
  ])
  expect(fix.json, fix.stderr).toMatchObject({ ok: true })

  const reply = await repo.run(["ship", "--task", slug])

  // The whole reply shows on a failure: the stop at *Push the fix* is a review-fix too.
  if (reply.json.phase !== "review-fix" || !Array.isArray(reply.json.fixes))
    throw new Error(`not the fix round: ${JSON.stringify(reply.json)}`)
  const subjects = (reply.json.fixes as { thread?: string; check?: string }[]).map(
    (f) => f.thread ?? f.check,
  )
  expect(subjects).toEqual(["pr:T2", "CI · macOS shard 2"])
  // The reviewers' words come quoted.
  expect(String((reply.json.fixes as { said?: string }[])[0]?.said)).toStartWith(QUOTED)
  // The build session fixes them itself; pushing and replying stay the author's.
  expect(reply.json.helper).toBeUndefined()
  expect(String(reply.json.instructions)).toContain("push nothing and reply to no one")
  // Both threads are settled with the agent: only the failing check still waits.
  const r = await until("the threads leave", (x) => x.pullRequest?.waiting.threads === 0)
  expect(r.pullRequest?.waiting).toMatchObject({ threads: 0, failing: 1 })
})

test("after the fix is committed and re-checked, `next` stops at pushing it in the App; nothing is pushed before the click", async () => {
  const before = await remoteHeads()
  const changed = join(repo.repo, "src/main.ts")
  await Bun.write(changed, `${await Bun.file(changed).text()}\n// the requested pull-request fix\n`)
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const project = await resolveRepo(ctx)
  if (!project.ok) throw new Error("Missing pull-request fixture repository")
  await recordEdits(ctx, {
    repo: project.data,
    key: "build-session",
    task: slug,
    cwd: repo.repo,
    paths: ["src/main.ts"],
  })
  await repo.git(["add", "src/main.ts"])
  await repo.git(["commit", "-m", "the requested pull-request fix"])
  const head = await repo.git(["rev-parse", "HEAD"])
  gh.pull({
    head: before.split("\t")[0] ?? "",
    reviewDecision: "CHANGES_REQUESTED",
    checks: [{ name: "CI · macOS shard 2", conclusion: "FAILURE" }],
  })
  await until("the fix is ready to push", (x) => x.pullRequest?.waiting.fixReady === true)

  // The fix round's re-check: until the project checks pass on the new code, `next` asks for them.
  const recheck = await repo.run(["ship", "--task", slug])
  expect(recheck.json).toMatchObject({
    phase: "review-recheck",
    check_command: `qualitylayer check all --task ${slug}`,
  })
  expect(recheck.json.changed_files).toContain("src/main.ts")
  const checked = await repo.run(["check", "all", "--task", slug])
  expect(checked.json, checked.stderr).toMatchObject({ passed: true })

  const stop = await repo.run(["ship", "--task", slug])
  expect(stop.json.stop).toBe("push the fix in the App")
  expect(await remoteHeads()).toBe(before)

  const shown = await row()
  expect(shown.pullRequest?.fix?.commits[0]?.sha).toBe(head)
  const pushed = await server.api(`/api/tasks/${encodeURIComponent(shown.id)}/push`, {
    method: "POST",
    body: JSON.stringify(shown.pullRequest?.fix),
  })
  expect(pushed.status).toBe(200)
  expect(await remoteHeads()).toContain(head)
})

test("the pushed fix passes: the pull request quiets down, and a merge closes the task once", async () => {
  const head = await repo.git(["rev-parse", "HEAD"])
  gh.pull({ head, checks: [{ name: "CI · macOS shard 2", conclusion: "SUCCESS" }] })
  gh.threads([])
  const quiet = await until(
    "nothing waits",
    (x) => x.pullRequest?.waiting.failing === 0 && x.pullRequest.waiting.fixReady === false,
  )
  expect(quiet.pullRequest?.waiting).toMatchObject({ threads: 0, failing: 0, changes: false })

  gh.pull({
    state: "MERGED",
    head,
    checks: [{ name: "CI · macOS shard 2", conclusion: "SUCCESS" }],
  })
  // The poll records the merged pull request, then the task's closing line: wait for both writes.
  const merged = await until(
    "the merge",
    (x) => x.pullRequest?.state === "merged" && (x.closing?.how ?? "").startsWith("merged"),
  )
  expect(merged.closing?.how).toStartWith("merged")
  await Bun.sleep(700)
  const events = await Bun.file(
    join(
      repo.home,
      ".qualitylayer",
      "projects",
      merged.id.split("~")[0] ?? "",
      "tasks",
      slug,
      "events.ndjson",
    ),
  )
    .text()
    .catch(() => "")
  expect(events.split("\n").filter((l) => l.includes('"task_merged"'))).toHaveLength(1)

  const after = await repo.run(["ship", "--task", slug])
  expect(after.json).toMatchObject({ done: true, merged: true })
})
