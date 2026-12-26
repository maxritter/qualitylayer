// Verify's agents and the person's review ask one question, "does the counted pass cover this task
// as it is?", and answer it with one function (gate.ts `reviewStanding`, over verification.ts
// `passStanding`). A real run (a small feature, three cards never ticked) went Review -> Verify ->
// Review on every `next`, `next judge` handed out no reviewer, `next rerun` changed nothing and the
// App's Approve was refused 39 times: Verify advanced a pass Review would not keep, because Verify
// read less than Review (the open cards, a deviation added after the pass). Each case below moves
// the task after a passing round and asserts that every reader agrees where it is (the reply's
// phase: `final` is the person's review, `verify` the agents' work), that the standing names what
// moved, and that the move named is accepted. The person's own Approve is never refused.

import { describe, expect, test } from "bun:test"
import { appendFile, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { open, readGate, record, reviewStanding } from "../../src/core/gate/gate.ts"
import { recordSliceCommit } from "../../src/core/git/build-start.ts"
import { recordEdits } from "../../src/core/git/session-edits.ts"
import { recordNeed } from "../../src/core/need/need.ts"
import { verifyBrief } from "../../src/core/next/verify.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { projectRuntimeDir, resolveRepo } from "../../src/core/paths.ts"
import { listTasks, loadTask, readEvents, type Task } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { readAssignment } from "../../src/core/verification.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { taskDetail } from "../../src/server/api.ts"
import { cachingGit } from "../../src/server/git-cache.ts"
import { cardsPath } from "../helpers/cardFiles.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { verifyFixture, writeAgentVerify as writeAgentReview } from "../helpers/verifyFixture.ts"

type Reply = Awaited<ReturnType<typeof verifyVerbCmd>>
const data = (reply: Reply) => {
  if (!reply.ok) throw new Error(`${reply.error.code}: ${reply.error.message}`)
  return reply.data
}

type F = Awaited<ReturnType<typeof verifyFixture>>

/** Verify's reply as it stands (`brief verify`'s payload). */
const verifyNow = async (f: { ctx: Ctx; reload: () => Promise<Task> }): Promise<Reply> =>
  verifyBrief(f.ctx, await f.reload())

/** A task in the person's review after a passing round, its Verify description written. */
async function inReview(): Promise<F> {
  const f = await verifyFixture()
  await f.judge()
  await writeAgentReview(f)
  expect(await readVerifyMode(f.ctx, await f.reload())).toBe("yours")
  return f
}

/**
 * The App's Approve: the gate as displayed, answered with its id and revision. The person's
 * approval always saves (Max, 10 November 2026), whatever moved since the judge ruled.
 */
async function approve(ctx: Ctx, task: Task) {
  const opened = await open(ctx, task, "final")
  if (!opened.ok) return opened
  const gate = await readGate(ctx, task)
  return record(ctx, task, "approved", {
    by: "cockpit",
    ...(gate?.id !== undefined ? { gateId: gate.id } : {}),
    ...(gate?.revision !== undefined ? { revision: gate.revision } : {}),
  })
}

/** What Review and Verify both say moved: the words of the one standing every reader shares. */
async function standingWhy(f: { ctx: Ctx; reload: () => Promise<Task> }): Promise<string> {
  const standing = await reviewStanding(f.ctx, await f.reload())
  expect(standing.settled, "the pass still stands").toBe(false)
  return standing.why
}

/** The `brief verify` / `verify judge` pair an agent runs, over and over: the phase each replies with. */
async function phasesAfter(f: F, rounds = 5): Promise<string[]> {
  const phases: string[] = []
  for (let i = 0; i < rounds; i++) {
    const reply = data(i % 2 === 0 ? await verifyNow(f) : await verifyVerbCmd(f.ctx, "judge"))
    phases.push(String(reply.phase))
  }
  return phases
}

/** Un-tick (or tick) one card, as a lead that never ticked its boxes leaves them. */
async function tick(f: F, card: string, ticked: boolean) {
  const outline = cardsPath((await f.reload()).dir)
  const text = await f.ctx.fs.readFile(outline)
  await f.ctx.fs.writeFile(
    outline,
    ticked
      ? text.replace(new RegExp(`- \\[ \\] ${card}\\b`), `- [x] ${card}`)
      : text.replace(new RegExp(`- \\[x\\] ${card}\\b`), `- [ ] ${card}`),
  )
}

describe("a card left unticked after the pass (the run that could not move)", () => {
  test("every reader names the card, Verify stays put, and ticking it opens the person's review", async () => {
    const f = await inReview()
    await tick(f, "T2", false)
    const standing = await reviewStanding(f.ctx, await f.reload())
    expect(standing).toMatchObject({ passStands: true, settled: false, recheck: true })
    // The App's Approve names what is open and the command, not "something is still open".
    const refused = await standingWhy(f)
    expect(refused).toContain("T2 is not ticked in the task cards")
    // The agent follows it: Verify says the same thing as the refusal, with the command that passes
    // from there. No reviewer is handed out for it.
    const first = data(await verifyNow(f))
    expect(first.phase).toBe("verify")
    expect(String(first.message)).toContain("T2 is not ticked in the task cards")
    expect(first.then_do).toBe("qualitylayer verify judge")
    // `verify judge` agrees with the brief: the same words, no assignment, no flip to the review.
    const judged = data(await verifyVerbCmd(f.ctx, "judge"))
    expect(judged.phase).toBe("verify")
    expect(judged.assignment).toBeUndefined()
    expect(judged.message).toBe(first.message)
    expect(await phasesAfter(f)).toEqual(Array(5).fill("verify"))
    // The named move is accepted: tick the card, run the named command, and Approve is accepted.
    await tick(f, "T2", true)
    expect(data(await verifyNow(f)).phase).toBe("final")
    expect(await reviewStanding(f.ctx, await f.reload())).toMatchObject({ settled: true })
    expect((await approve(f.ctx, await f.reload())).ok).toBe(true)
  })

  // Plan §3.6b: a standing pass is rechecked, not re-judged. The agent's recheck reopens the review
  // (recorded), and with nothing of the task's moved the pass stands again: no reviewer is handed out.
  test("`verify recheck` with nothing moved keeps the standing pass and hands out no reviewer", async () => {
    const f = await inReview()
    const rechecked = data(await verifyVerbCmd(f.ctx, "recheck"))
    expect(rechecked.assignment).toBeUndefined()
    expect(rechecked.phase).toBe("final")
    expect(
      (await readEvents(f.ctx, await f.reload())).filter((e) => e.event === "verify_reopened"),
    ).toHaveLength(1)
    expect(await readVerifyMode(f.ctx, await f.reload())).toBe("yours")
  })
})

describe("a Plan or deviation change after the pass", () => {
  test("the review and Verify both ask for a fresh reviewer, and its pass is accepted", async () => {
    const f = await inReview()
    const path = join((await f.reload()).dir, "agents/02-implement.md")
    await f.ctx.fs.writeFile(
      path,
      appendToSection(
        await f.ctx.fs.readFile(path),
        "Notes",
        "- T1 (tactical): kept the first form",
      ),
    )
    const refused = await standingWhy(f)
    expect(refused).toContain("A deviation was added")
    expect(data(await verifyNow(f)).phase).toBe("verify")
    // Verify agrees with the review: the pass no longer stands, so the recheck hands out the
    // reviewer (it used to send the task back to Review, which sent it back, for ever).
    const handed = data(await verifyVerbCmd(f.ctx, "recheck"))
    expect(typeof handed.assignment).toBe("string")
    expect((await f.reload()).stage).toBe("verify")
    const reviewed = data(await f.judge())
    expect(reviewed.phase).toBe("final")
    expect((await approve(f.ctx, await f.reload())).ok).toBe(true)
  })
})

describe("a source commit after the pass", () => {
  test("the standing names the code, the fresh round passes, and Approve is accepted", async () => {
    const f = await inReview()
    f.touch("src/main.ts")
    f.commitCode()
    const refused = await standingWhy(f)
    expect(refused).toContain("The code changed after the judge ruled")
    expect(data(await verifyNow(f)).phase).toBe("verify")
    await verifyVerbCmd(f.ctx, "recheck")
    expect(data(await f.judge()).phase).toBe("final")
    expect((await approve(f.ctx, await f.reload())).ok).toBe(true)
  })
})

describe("the person's own Approve", () => {
  test("saves while the pass does not stand", async () => {
    const f = await inReview()
    await tick(f, "T2", false)
    expect((await reviewStanding(f.ctx, await f.reload())).settled).toBe(false)
    expect((await approve(f.ctx, await f.reload())).ok).toBe(true)
    const gate = await readGate(f.ctx, await f.reload())
    expect(gate?.decision).toBe("approved")
    expect(gate?.by).toBe("cockpit")
  })
})

describe("something only the person can settle", () => {
  test("the review stays the person's, and the standing names what is open", async () => {
    const f = await inReview()
    const task = await f.reload()
    const need = await recordNeed(f.ctx, task, {
      for: "T2",
      kind: "account",
      words: "A private test account. Only its owner can create it.",
    })
    expect(need.ok).toBe(true)
    expect(await reviewStanding(f.ctx, task)).toMatchObject({ passStands: true, recheck: false })
    expect(await phasesAfter(f)).toEqual(Array(5).fill("final"))
    expect(await readVerifyMode(f.ctx, await f.reload())).toBe("yours")
    expect(await standingWhy(f)).toContain("Still open: T2")
  })
})

// The same moves in a real repository, where tests and docs are told apart from source: a small
// task's independent reviewer also adds the missing tests, so what it adds after it ruled does not
// undo its pass (verification.ts `combinedCodeCurrent`).
async function reviewed() {
  const repo = await cachedRepo("reviewed-agree", async (fresh) => {
    await runAgent(fresh, "add a --version flag", { build: true, verify: [true], stopAt: "final" })
  })
  const bare = realCtx({ env: repo.env, cwd: repo.repo })
  const ctx: Ctx = { ...bare, git: cachingGit(bare, { trees: false }) }
  const found = await resolveRepo(ctx)
  if (!found.ok) throw Error(found.error.message)
  const row = (await listTasks(ctx, found.data)).find((task) => task.stage === "verify")
  if (!row) throw Error("fixture did not reach the person's review")
  const task = await loadTask(ctx, found.data, row.slug)
  if (!task) throw Error("missing fixture task")
  const reload = async () => {
    const current = await loadTask(ctx, found.data, task.slug)
    if (!current) throw Error("task missing")
    return current
  }
  const run = async (...args: string[]) => {
    const result = await repo.run(args)
    const json = result.json as Record<string, unknown>
    return ((json.data as Record<string, unknown> | undefined) ?? json) as Record<string, unknown>
  }
  const edit = async (path: string, line: string) => {
    await mkdir(join(repo.repo, path, ".."), { recursive: true })
    await appendFile(join(repo.repo, path), line)
  }
  return { repo, ctx, task, repoRef: found.data, reload, run, edit }
}

describe("a commit by the lead after a passing round, in a real repository", () => {
  const settled = async (f: Awaited<ReturnType<typeof reviewed>>) =>
    (await reviewStanding(f.ctx, await f.reload())).settled

  test("tests only (`commit fix`) and docs only keep the pass: every reader agrees, Approve is accepted", async () => {
    const f = await reviewed()
    try {
      await f.edit("tests/version.test.ts", "// the lead's test\n")
      await f.repo.git(["add", "tests/version.test.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "test: the lead's test"])
      await f.edit("README.md", "A line of docs.\n")
      await f.repo.git(["add", "README.md"])
      await f.repo.git(["commit", "--quiet", "-m", "docs: a line"])
      expect(await settled(f)).toBe(true)
      // No reviewer: the project checks run again on the final source, then the person reviews.
      expect((await f.run("check", "all")).passed).toBe(true)
      expect((await f.run("brief", "verify")).phase).toBe("final")
      // The judge verb agrees: the pass stands and the person reviews.
      expect((await f.run("verify", "judge")).already).toBe(true)
      expect((await f.run("brief", "verify")).phase).toBe("final")
      expect(await readVerifyMode(f.ctx, await f.reload())).toBe("yours")
      expect((await approve(f.ctx, await f.reload())).ok).toBe(true)
    } finally {
      f.repo.cleanup()
    }
  })

  test("the reviewer's own added tests, registered as a slice commit, keep the pass", async () => {
    const f = await reviewed()
    try {
      await f.edit("tests/version.test.ts", "// the reviewer's test\n")
      await f.repo.git(["add", "tests/version.test.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "test: the reviewer's boundary"])
      const sha = (await f.repo.git(["rev-parse", "HEAD"])).trim()
      await recordSliceCommit(f.ctx, f.task, sha)
      expect(await settled(f)).toBe(true)
      expect((await f.run("brief", "verify")).phase).toBe("final")
      expect((await approve(f.ctx, await f.reload())).ok).toBe(true)
    } finally {
      f.repo.cleanup()
    }
  })

  test("source code: the standing names the code, and the named command ends in a reviewer", async () => {
    const f = await reviewed()
    try {
      await f.edit("src/main.ts", "// a production change\n")
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "fix: production"])
      const sha = (await f.repo.git(["rev-parse", "HEAD"])).trim()
      await recordSliceCommit(f.ctx, f.task, sha)
      expect(await settled(f)).toBe(false)
      const refused = await standingWhy(f)
      expect(refused).toContain("The code changed after the judge ruled")
      expect(refused).toContain("src/main.ts")
      // The command the refusal names: Review hands the task to Verify, which asks for the checks
      // and then hands out the reviewer; it never sends the task back to Review unchanged.
      expect((await f.run("brief", "verify")).phase).toBe("verify")
      expect((await f.run("check", "all")).passed).toBe(true)
      const handed = await f.run("verify", "recheck")
      expect(handed.phase).toBe("verify")
      expect(typeof handed.assignment).toBe("string")
    } finally {
      f.repo.cleanup()
    }
  })
})

// In a checkout shared with other sessions the judge reads the whole tree: its run is recorded
// with `source: null` and pinned to the HEAD it read. A real task stopped there: after the pass the
// agent committed the reviewer's added tests, as Verify tells it to, and every reader said
// "recheck" although only tests moved. The judged commit stands in for the missing source, so
// tests-only commits keep the pass and production changes do not; Verify, Approve and the page
// give the same answer.
describe("a whole-tree pass (source: null) in a shared checkout", () => {
  type R = Awaited<ReturnType<typeof reviewed>>
  /** The run as a shared checkout records it: no source, the note, pinned to the HEAD it read. */
  async function wholeTree(f: R, head?: string) {
    const assignment = await readAssignment(f.ctx, f.task)
    if (assignment === null) throw Error("no assignment")
    expect(assignment.combined).toBe(true)
    const { source: _source, ...rest } = assignment
    await f.ctx.fs.writeFile(
      join(f.task.runtimeDir, "verification.json"),
      `${JSON.stringify({
        ...rest,
        source: null,
        head: head ?? assignment.head ?? (await f.repo.git(["rev-parse", "HEAD"])).trim(),
        note: "A commit no slice recorded changed the task's committed files. Read and run the current working tree in full.",
      })}\n`,
    )
    expect((await readAssignment(f.ctx, f.task))?.source).toBeNull()
  }

  const commitTest = async (f: R) => {
    await f.edit("tests/version.test.ts", "// the reviewer's test\n")
    await f.repo.git(["add", "tests/version.test.ts"])
    await f.repo.git(["commit", "--quiet", "-m", "test: the reviewer's boundary"])
    await recordSliceCommit(f.ctx, f.task, (await f.repo.git(["rev-parse", "HEAD"])).trim())
  }

  /** The Review page's own answer. */
  const page = async (f: R) => {
    const shown = await taskDetail(f.ctx, `${f.task.repoId}~${f.task.slug}`, { proofFiles: false })
    if (!shown.ok) throw Error(shown.error.message)
    return shown.data.reviewEvidence?.current
  }

  test("a commit of only the reviewer's tests keeps the pass: current, the person's review, Approve accepted", async () => {
    const f = await reviewed()
    try {
      await wholeTree(f)
      await commitTest(f)
      expect(await reviewStanding(f.ctx, await f.reload())).toMatchObject({
        passStands: true,
        settled: true,
        recheck: false,
      })
      expect(await page(f)).toBe(true)
      expect(data(await verifyNow(f)).phase).toBe("final")
      expect((await approve(f.ctx, await f.reload())).ok).toBe(true)
    } finally {
      f.repo.cleanup()
    }
  })

  test("a commit of production code: not current, the standing names the move, Verify rechecks", async () => {
    const f = await reviewed()
    try {
      await wholeTree(f)
      await commitTest(f)
      await f.edit("src/main.ts", "// a production change\n")
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "fix: production"])
      await recordSliceCommit(f.ctx, f.task, (await f.repo.git(["rev-parse", "HEAD"])).trim())
      expect((await reviewStanding(f.ctx, await f.reload())).passStands).toBe(false)
      expect(await page(f)).toBe(false)
      const refused = await standingWhy(f)
      expect(refused).toContain("The code changed after the judge ruled")
      expect(data(await verifyNow(f)).phase).toBe("verify")
    } finally {
      f.repo.cleanup()
    }
  })

  test("after a tests-only commit, an uncommitted change to a production file is not covered", async () => {
    const f = await reviewed()
    try {
      await wholeTree(f)
      await commitTest(f)
      await f.edit("src/main.ts", "// a local production edit\n")
      expect((await reviewStanding(f.ctx, await f.reload())).passStands).toBe(false)
      expect(await page(f)).toBe(false)
    } finally {
      f.repo.cleanup()
    }
  })

  // Only the task's own changes withdraw its pass (verification.ts `movedByOthersOnly`): the
  // sessions' edit records say whose change a commit or an uncommitted edit is.
  const judgedAt = async (f: R) => {
    const assignment = await readAssignment(f.ctx, f.task)
    const passed = (await readEvents(f.ctx, f.task))
      .filter((e) => e.event === "verify_result" && e.passed === true)
      .filter((e) => e.iteration === assignment?.iteration)
      .pop()
    if (typeof passed?.ts !== "number") throw Error("no verify_result event")
    return passed.ts
  }
  /** A session's edit record, as its hook writes it, with the time of each edit. */
  const editRecord = async (f: R, key: string, slug: string, files: Record<string, number>) => {
    const dir = join(projectRuntimeDir(f.ctx, f.task.repoId), "edits")
    await f.ctx.fs.mkdir(dir)
    await f.ctx.fs.writeFile(join(dir, `${key}.json`), `${JSON.stringify({ task: slug, files })}\n`)
  }
  /** Another session commits production code to a file the task names (src/main.ts). */
  const otherCommit = async (f: R) => {
    await f.edit("src/main.ts", "// another session's production change\n")
    await f.repo.git(["add", "src/main.ts"])
    await f.repo.git(["commit", "--quiet", "-m", "other: production"])
  }
  const stands = async (f: R) => (await reviewStanding(f.ctx, await f.reload())).passStands

  test("another session's commit to a file the task names, the task's own edits all older than the pass: the pass stands", async () => {
    const f = await reviewed()
    try {
      await wholeTree(f)
      // The task's sessions ran the tool hooks, and the receipt says so (`observed`): a commit
      // they did not record is not theirs. A receipt without the mark keeps the pass only for a
      // positively foreign change (pass-rule-own-change.test.ts).
      const receipt = join(f.task.runtimeDir, "verification.json")
      await f.ctx.fs.writeFile(
        receipt,
        `${JSON.stringify({ ...JSON.parse(await f.ctx.fs.readFile(receipt)), observed: true })}\n`,
      )
      const judged = await judgedAt(f)
      await editRecord(f, "own-session", f.task.slug, { "src/version.ts": judged - 60_000 })
      await otherCommit(f)
      expect(await stands(f)).toBe(true)
      expect(await page(f)).toBe(true)
      expect(data(await verifyNow(f)).phase).toBe("final")
      expect(await readVerifyMode(f.ctx, await f.reload())).toBe("yours")
    } finally {
      f.repo.cleanup()
    }
  })

  test("the same commit, but the task's session edited that file after the pass: withdrawn", async () => {
    const f = await reviewed()
    try {
      await wholeTree(f)
      const judged = await judgedAt(f)
      await editRecord(f, "own-session", f.task.slug, { "src/main.ts": judged + 60_000 })
      await otherCommit(f)
      expect(await stands(f)).toBe(false)
      expect(data(await verifyNow(f)).phase).toBe("verify")
    } finally {
      f.repo.cleanup()
    }
  })

  test("a commit the task registered after the judged commit: withdrawn", async () => {
    const f = await reviewed()
    try {
      await wholeTree(f)
      const judged = await judgedAt(f)
      await editRecord(f, "own-session", f.task.slug, { "src/version.ts": judged - 60_000 })
      await otherCommit(f)
      await recordSliceCommit(f.ctx, f.task, (await f.repo.git(["rev-parse", "HEAD"])).trim())
      expect(await stands(f)).toBe(false)
    } finally {
      f.repo.cleanup()
    }
  })

  test("a task with no edit records at all: withdrawn (the strict rule)", async () => {
    const f = await reviewed()
    try {
      await wholeTree(f)
      await otherCommit(f)
      expect(await stands(f)).toBe(false)
    } finally {
      f.repo.cleanup()
    }
  })

  test("an uncommitted production edit no other task claims: withdrawn; claimed by another task's record: stands", async () => {
    const f = await reviewed()
    try {
      await wholeTree(f)
      const judged = await judgedAt(f)
      await f.edit("tests/version.test.ts", "// the reviewer's test\n")
      await f.repo.git(["add", "tests/version.test.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "test: unregistered"])
      await editRecord(f, "own-session", f.task.slug, { "src/version.ts": judged - 60_000 })
      await f.edit("src/main.ts", "// an uncommitted production edit\n")
      expect(await stands(f)).toBe(false)
      await recordEdits(f.ctx, {
        repo: f.repoRef,
        key: "other-session",
        task: "another-task",
        cwd: f.repo.repo,
        paths: ["src/main.ts"],
      })
      expect(await stands(f)).toBe(true)
      expect(await page(f)).toBe(true)
    } finally {
      f.repo.cleanup()
    }
  })

  // The cases that tell whose a change was, and where the evidence cannot say, are in
  // pass-rule-own-change.test.ts.

  test("a judged commit that cannot be resolved is not covered", async () => {
    const f = await reviewed()
    try {
      await wholeTree(f, "deadbeef".repeat(5))
      await commitTest(f)
      expect((await reviewStanding(f.ctx, await f.reload())).passStands).toBe(false)
      expect(await page(f)).toBe(false)
    } finally {
      f.repo.cleanup()
    }
  })
})
