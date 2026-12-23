// Only the task's own changes withdraw its pass (Max, 10 November 2026; verification.ts
// `movedByOthersOnly`), so the rule has to tell whose a change is, and keep the strict rule where
// its evidence cannot. The two real cases of that day come first: a finished task went through ten
// review rounds because every commit of unknown author withdrew its pass, and a session that
// commits by hand without `commit fix` must not keep a pass over code no reviewer read. Then the
// evidence itself (history rewritten, records expired or begun late, an uncommitted file's bytes),
// and what the task leaves uncommitted in its own files.

import { describe, expect, test } from "bun:test"
import { appendFile, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { open, readGate, record, reviewStanding } from "../../src/core/gate/gate.ts"
import { fileRevision } from "../../src/core/gate/revision.ts"
import { recordSliceCommit } from "../../src/core/git/build-start.ts"
import {
  clearOwnChanges,
  keepRestored,
  keptOwnChanges,
  noteCommitStart,
  noteToolHook,
  recordEdits,
  settleCommits,
} from "../../src/core/git/session-edits.ts"
import { compass, verifyVerbCmd } from "../../src/core/next.ts"
import { projectRuntimeDir, resolveRepo } from "../../src/core/paths.ts"
import { listTasks, loadTask, readEvents } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import {
  noteOwnChange,
  passStanding,
  prepareVerification,
  readAssignment,
} from "../../src/core/verification.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { taskDetail } from "../../src/server/api.ts"
import { cachingGit } from "../../src/server/git-cache.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"

/**
 * A small task in Verify after its combined review passed (mode `yours`, the page the person's), in
 * a real repository.
 */
async function reviewed() {
  const repo = await cachedRepo("pass-rule-own-change", async (fresh) => {
    await runAgent(fresh, "add a --version flag", { build: true, verify: [true], stopAt: "final" })
  })
  const bare = realCtx({ env: repo.env, cwd: repo.repo })
  const ctx: Ctx = { ...bare, git: cachingGit(bare, { trees: false }) }
  const found = await resolveRepo(ctx)
  if (!found.ok) throw Error(found.error.message)
  const row = (await listTasks(ctx, found.data)).find((task) => task.stage === "verify")
  if (!row) throw Error("fixture did not reach Verify")
  const task = await loadTask(ctx, found.data, row.slug)
  if (!task) throw Error("missing fixture task")
  if ((await readVerifyMode(ctx, task)) !== "yours")
    throw Error("the fixture's pass does not stand")
  const reload = async () => {
    const current = await loadTask(ctx, found.data, task.slug)
    if (!current) throw Error("task missing")
    return current
  }
  const edit = async (path: string, line: string) => {
    await mkdir(join(repo.repo, path, ".."), { recursive: true })
    await appendFile(join(repo.repo, path), line)
  }
  return { repo, ctx, task, repoRef: found.data, reload, edit }
}
type R = Awaited<ReturnType<typeof reviewed>>

const edits = (f: R) => join(projectRuntimeDir(f.ctx, f.task.repoId), "edits")
const stands = async (f: R) => (await reviewStanding(f.ctx, await f.reload())).passStands
const why = async (f: R) => (await reviewStanding(f.ctx, await f.reload())).why
/**
 * What the agent is told of Verify: `next` (read only) names Verify's mode, and `verify judge` while
 * the pass stands answers `already` (no round is started), which reads as `yours` here. `yours`
 * means the pass stands and the review is the person's; `rechecking` that the task's own change
 * reopened it.
 */
const phase = async (f: R, words: "" | "judge" = "") => {
  if (words === "judge") {
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw Error(reply.error.message)
    if (reply.data.already === true) return "yours"
    return String(reply.data.mode ?? reply.data.phase)
  }
  const reply = await compass(f.ctx)
  if (!reply.ok) throw Error(reply.error.message)
  return reply.data.mode
}
/** The Verify page's own answer: whether the review it shows still stands. */
const page = async (f: R) => {
  const shown = await taskDetail(f.ctx, `${f.task.repoId}~${f.task.slug}`, { proofFiles: false })
  if (!shown.ok) throw Error(shown.error.message)
  return shown.data.reviewEvidence?.current
}
/** When the passing round was recorded. */
async function judgedAt(f: R): Promise<number> {
  const assignment = await readAssignment(f.ctx, f.task)
  const passed = (await readEvents(f.ctx, f.task))
    .filter((e) => e.event === "verify_result" && e.passed === true)
    .filter((e) => e.iteration === assignment?.iteration)
    .pop()
  if (typeof passed?.ts !== "number") throw Error("no verify_result event")
  return passed.ts
}
/** A session's edit record, as its hook writes it, with the time of each edit. */
async function editRecord(f: R, key: string, slug: string, files: Record<string, number>) {
  await f.ctx.fs.mkdir(edits(f))
  await f.ctx.fs.writeFile(
    join(edits(f), `${key}.json`),
    `${JSON.stringify({ task: slug, files })}\n`,
  )
}
/** The task's own record: one edit, a minute before the pass. */
const ownRecordBeforePass = async (f: R) =>
  editRecord(f, "own-session", f.task.slug, { "src/version.ts": (await judgedAt(f)) - 60_000 })
/** Someone commits production code to a file the task names (src/main.ts). */
async function commitProduction(f: R, message: string) {
  await f.edit("src/main.ts", `// ${message}\n`)
  await f.repo.git(["add", "src/main.ts"])
  await f.repo.git(["commit", "--quiet", "-m", message])
  return (await f.repo.git(["rev-parse", "HEAD"])).trim()
}
/**
 * Whether the pass receipt says the task's sessions ran QualityLayer's hooks (`observed`): with it,
 * no record of an own change means there was none; without it (an older receipt, an agent without
 * hooks) the records must vouch for themselves, as before.
 */
async function observed(f: R, on: boolean) {
  const receipt = join(f.task.runtimeDir, "verification.json")
  const { observed: _was, ...rest } = JSON.parse(await f.ctx.fs.readFile(receipt))
  await f.ctx.fs.writeFile(receipt, `${JSON.stringify(on ? { ...rest, observed: true } : rest)}\n`)
}
/**
 * One shell call of the task's own session, as its two hooks see it: PreToolUse notes HEAD, the
 * command runs, PostToolUse records the commits it created, with the task as well as the session.
 * `ctx` is the hooks' own (a later clock makes every commit already there older than the call).
 */
async function ownShell(f: R, command: string, run: () => Promise<unknown>, ctx: Ctx = f.ctx) {
  const input = { command }
  await noteCommitStart(ctx, {
    repo: f.repoRef,
    key: "own-session",
    call: { tool: "Bash", input: input, id: command },
  })
  await run()
  const made = await settleCommits(ctx, f.repoRef, "own-session", f.task.slug, {
    call: {
      tool: "Bash",
      input: input,
      id: command,
    },
  }).then(({ made, gained }) => [...made, ...gained])
  await noteOwnChange(ctx, await f.reload(), { commits: made })
  return made
}
/** The same checkout read some days on. */
const daysOn = (f: R, days: number): Ctx => {
  const later = Date.now() + days * 24 * 3_600_000
  return { ...f.ctx, clock: { ...f.ctx.clock, now: () => later } }
}
/** Another task's session record that holds a commit it made by its own shell call. */
const claimedByAnotherTask = async (f: R, sha: string) => {
  await f.ctx.fs.mkdir(edits(f))
  await f.ctx.fs.writeFile(
    join(edits(f), "other-commits.json"),
    `${JSON.stringify({ task: "another-task", files: {}, commits: { [sha]: Date.now() } })}\n`,
  )
}
/**
 * Another task's session edits src/main.ts with its file tool (its hook records the bytes it left)
 * and commits the file: the commit holds exactly what that session wrote.
 */
async function otherTaskCommits(f: R, message: string) {
  await f.edit("src/main.ts", `// ${message}\n`)
  await recordEdits(f.ctx, {
    repo: f.repoRef,
    key: "other-session",
    task: "another-task",
    cwd: f.repo.repo,
    paths: ["src/main.ts"],
  })
  await f.repo.git(["add", "src/main.ts"])
  await f.repo.git(["commit", "--quiet", "-m", message])
  return (await f.repo.git(["rev-parse", "HEAD"])).trim()
}
const withFixture = (run: (f: R) => Promise<void>) => async () => {
  const f = await reviewed()
  try {
    await run(f)
  } finally {
    f.repo.cleanup()
  }
}

test(
  "registered new files share judged-tree queries without retaining authority across same-time reads",
  withFixture(async (f) => {
    await observed(f, true)
    const paths = Array.from({ length: 96 }, (_, n) => `src/batched/file-${n}.ts`)
    await mkdir(join(f.repo.repo, "src/batched"), { recursive: true })
    for (let round = 0; round < 2; round++) {
      await Promise.all(
        paths.map((path, n) =>
          Bun.write(join(f.repo.repo, path), `export const value = ${round * paths.length + n}\n`),
        ),
      )
      await f.repo.git(["add", "--", ...paths])
      await f.repo.git(["commit", "--quiet", "-m", `owned batch ${round}`])
      await recordSliceCommit(f.ctx, f.task, (await f.repo.git(["rev-parse", "HEAD"])).trim())
    }
    const calls: { args: string[]; fresh: boolean }[] = []
    const inner = f.ctx.git
    const at = f.ctx.clock.now()
    const ctx: Ctx = {
      ...f.ctx,
      clock: { ...f.ctx.clock, now: () => at },
      git: {
        ...inner,
        run: (cwd, args, options) => {
          calls.push({ args: [...args], fresh: options?.fresh === true })
          return inner.run(cwd, args, options)
        },
      },
    }
    for (let read = 0; read < 2; read++) {
      calls.length = 0
      const pass = await passStanding(ctx, await f.reload())
      expect(pass.stands).toBe(false)
      if (pass.stands) throw Error("The registered unjudged files kept the pass")
      expect(pass.moved.join(" ")).toContain("src/batched/file-0.ts")
      expect(
        calls.filter(
          ({ args }) => args[0] === "rev-parse" && /^[a-f0-9]{40,64}:/.test(args.at(-1) ?? ""),
        ),
      ).toHaveLength(0)
      const trees = calls.filter(({ args, fresh }) => args[0] === "ls-tree" && fresh)
      expect(trees).toHaveLength(1)
      expect(trees[0]?.args.slice(6).sort()).toEqual(
        paths.map((path) => `:(literal)${path}`).sort(),
      )
    }
    // A new commit at the same clock reading restores the judged absence of every added file.
    await f.repo.git(["rm", "--", ...paths])
    await f.repo.git(["commit", "--quiet", "-m", "restore judged absence"])
    await recordSliceCommit(f.ctx, f.task, (await f.repo.git(["rev-parse", "HEAD"])).trim())
    expect(await passStanding(ctx, await f.reload())).toEqual({ stands: true })
  }),
)

/**
 * The passing run as a checkout shared with other sessions records it: the judge read the whole
 * tree, so it names no source, only the HEAD it was pinned to.
 */
async function wholeTree(f: R) {
  const assignment = await readAssignment(f.ctx, f.task)
  if (assignment === null) throw Error("no assignment")
  const { source: _source, ...rest } = assignment
  await f.ctx.fs.writeFile(
    join(f.task.runtimeDir, "verification.json"),
    `${JSON.stringify({
      ...rest,
      source: null,
      head: assignment.head ?? (await f.repo.git(["rev-parse", "HEAD"])).trim(),
      note: "A commit no slice recorded changed the task's committed files. Read and run the current working tree in full.",
    })}\n`,
  )
  expect((await readAssignment(f.ctx, f.task))?.source).toBeNull()
}

describe.each([
  ["a run that names its own commits", false],
  ["a whole-tree run (source: null)", true],
] as const)("whose commit it was (10 November 2026), after %s", (_name, whole) => {
  test(
    "a session with no QualityLayer record commits production code to a file the task names: the pass stands",
    withFixture(async (f) => {
      if (whole) await wholeTree(f)
      // The task's sessions run the tool hooks, so a commit they did not record is not theirs.
      // (A receipt without the mark keeps the pass only for positively foreign changes: below.)
      await observed(f, true)
      const judged = await judgedAt(f)
      for (const name of await f.ctx.fs.readdir(edits(f)).catch(() => []))
        await f.ctx.fs.remove(join(edits(f), name))
      await editRecord(f, "own-session", f.task.slug, {
        "src/version.ts": judged - 120_000,
        "src/main.ts": judged - 60_000,
      })
      // A person, or a plain agent session: it commits by hand and leaves no record anywhere.
      await commitProduction(f, "other: production")
      expect(await f.ctx.fs.readdir(edits(f))).toEqual(["own-session.json"])
      expect(await stands(f)).toBe(true)
      expect(await page(f)).toBe(true)
      // Again and again, as an agent asks: no round is started for someone else's commit.
      for (const words of ["", "judge", ""] as const) expect(await phase(f, words)).toBe("yours")
      const task = await f.reload()
      expect((await open(f.ctx, task, "final")).ok).toBe(true)
      const gate = await readGate(f.ctx, task)
      const approved = await record(f.ctx, task, "approved", {
        by: "cockpit",
        ...(gate?.id !== undefined ? { gateId: gate.id } : {}),
        ...(gate?.revision !== undefined ? { revision: gate.revision } : {}),
      })
      expect(approved.ok).toBe(true)
    }),
  )

  test(
    "the task's own session commits by hand through its shell tool, unregistered: withdrawn",
    withFixture(async (f) => {
      if (whole) await wholeTree(f)
      await ownRecordBeforePass(f)
      // The edit went through the shell too, so no edit record names the file: the commit does.
      let sha = ""
      const made = await ownShell(
        f,
        "git add src/main.ts && git commit --quiet -m 'fix: by hand'",
        async () => {
          sha = await commitProduction(f, "fix: by hand")
        },
      )
      expect(made).toEqual([sha])
      expect(await stands(f)).toBe(false)
      expect(await page(f)).toBe(false)
      expect(await why(f)).toContain("src/main.ts")
      expect(await phase(f)).toBe("rechecking")
    }),
  )

  // One receipt form is enough here: the rule reads the commits' paths the same way in both.
  test.skipIf(!whole)(
    "its hand commit of only the reviewer's tests keeps the pass beside another session's commit",
    withFixture(async (f) => {
      await wholeTree(f)
      await observed(f, true)
      await ownRecordBeforePass(f)
      const made = await ownShell(f, "git commit --quiet -m 'test: by hand'", async () => {
        await f.edit("tests/version.test.ts", "// the reviewer's test\n")
        await f.repo.git(["add", "tests/version.test.ts"])
        await f.repo.git(["commit", "--quiet", "-m", "test: by hand"])
      })
      expect(made).toHaveLength(1)
      await commitProduction(f, "other: production")
      expect(await stands(f)).toBe(true)
    }),
  )
})

// Review finding 2: the commit is the task's own, so what it changed is the task's code, also a
// file no card named and no edit record holds (a generator wrote it).
describe.each([
  ["the receipt says the sessions were observed", true],
  ["an older receipt", false],
] as const)("an own shell commit outside the files the task names, when %s", (_name, marked) => {
  test(
    "new production code in it withdraws the pass; a commit of the plan folder alone does not",
    withFixture(async (f) => {
      await observed(f, marked)
      await ownRecordBeforePass(f)
      const notes = await ownShell(f, "git commit -m 'docs: plan notes'", async () => {
        await f.edit("docs/plans/notes-by-hand.md", "A note.\n")
        await f.repo.git(["add", "docs/plans/notes-by-hand.md"])
        await f.repo.git(["commit", "--quiet", "-m", "docs: plan notes"])
      })
      expect(notes).toHaveLength(1)
      expect(await stands(f)).toBe(true)
      const made = await ownShell(f, "bun run generate && git commit -m plugin", async () => {
        await f.edit("src/plugins/extra.ts", "export const plugin = 1\n")
        await f.repo.git(["add", "src/plugins/extra.ts"])
        await f.repo.git(["commit", "--quiet", "-m", "plugin"])
      })
      expect(made).toHaveLength(1)
      expect(await stands(f)).toBe(false)
      expect(await why(f)).toContain("src/plugins/extra.ts")
      expect(await phase(f)).toBe("rechecking")
    }),
  )
})

// Review finding 5: HEAD after a command is not that command's commit.
describe("a command of the task's session that created no commit", () => {
  // Review 7, N2: A starts a commit call, B commits through its own recorded call, A's call fails.
  test(
    "its commit call fails while another task's session commits and records that commit: not made by it, gained in its window, checked again",
    withFixture(async (f) => {
      await observed(f, true)
      await ownRecordBeforePass(f)
      const input = { command: "git commit -m 'nothing staged'" }
      await noteCommitStart(f.ctx, {
        repo: f.repoRef,
        key: "own-session",
        call: { tool: "Bash", input: input, id: "a1" },
      })
      const sha = await commitProduction(f, "another task's commit")
      await claimedByAnotherTask(f, sha)
      const settled = await settleCommits(f.ctx, f.repoRef, "own-session", f.task.slug, {
        call: {
          tool: "Bash",
          input,
          id: "a1",
          response: { stderr: "nothing to commit" },
          failed: true,
        },
      })
      // Review 8, F1 (the decision of 11 November 2026): the other task's record is inferred from
      // an overlap as well, so it is no proof of who wrote the commit. It appeared in this task's
      // open window: the task claims it and is checked again. One extra round is the accepted cost
      // (the seventh review's N2); a dropped claim could keep a pass over unread code.
      expect(settled).toEqual({ made: [], gained: [sha], unsure: false })
      await noteOwnChange(f.ctx, await f.reload(), {
        commits: settled.made,
        window: settled.gained,
        unsure: settled.unsure,
      })
      expect(await stands(f)).toBe(false)
      expect(await phase(f)).toBe("rechecking")
    }),
  )

  // Review 8, F1, the scenario itself: A's yielded command commits C while B's successful call
  // runs; B's hook runs first and records C as made. A's poll must still claim C: its pass is
  // withdrawn, because C is A's own unread code.
  test(
    "a yielded call's own commit, recorded first by another task's overlapping call, still withdraws the pass",
    withFixture(async (f) => {
      await observed(f, true)
      await ownRecordBeforePass(f)
      const input = { cmd: "sleep 60 && git commit -am later" }
      await noteCommitStart(f.ctx, {
        repo: f.repoRef,
        key: "own-session",
        call: { tool: "exec_command", input: input, id: "a1" },
      })
      await settleCommits(f.ctx, f.repoRef, "own-session", f.task.slug, {
        call: {
          tool: "exec_command",
          input,
          id: "a1",
          response: "Process running with session ID 3",
        },
      })
      // The yielded command commits; another task's overlapping call records that commit as made.
      const sha = await commitProduction(
        f,
        "fix: the task's own commit, made after its call returned",
      )
      await claimedByAnotherTask(f, sha)
      const polled = await settleCommits(f.ctx, f.repoRef, "own-session", f.task.slug, {
        call: {
          tool: "write_stdin",
          input: { session_id: 3, chars: "" },
          response: "Process exited with code 0",
        },
      })
      expect(polled).toEqual({ made: [], gained: [sha], unsure: false })
      await noteOwnChange(f.ctx, await f.reload(), { window: polled.gained })
      expect(await stands(f)).toBe(false)
      expect(await why(f)).toContain("src/main.ts")
      // The other task's record staying or going changes nothing, days on either.
      expect(await passStanding(daysOn(f, 9), await f.reload())).toMatchObject({ stands: false })
    }),
  )

  test(
    "a failed or rehearsed commit, and a fast-forward onto another session's commits, claim none of them",
    withFixture(async (f) => {
      await observed(f, true)
      await ownRecordBeforePass(f)
      await commitProduction(f, "other: production")
      // The commit failed (nothing staged), or was only rehearsed: HEAD is still the other session's.
      expect(await ownShell(f, "git commit -m nothing", async () => {})).toEqual([])
      expect(await ownShell(f, "git commit --dry-run -m nothing", async () => {})).toEqual([])
      // Another session's later commit, reached by a fast-forward of this session's.
      const line = (await f.repo.git(["rev-parse", "--abbrev-ref", "HEAD"])).trim()
      await f.repo.git(["checkout", "--quiet", "-b", "theirs"])
      const theirs = await commitProduction(f, "other: second")
      await f.repo.git(["checkout", "--quiet", line])
      const merged = await ownShell(
        f,
        "git merge --ff-only theirs",
        () => f.repo.git(["merge", "--quiet", "--ff-only", "theirs"]),
        // The hooks' clock runs ahead: every commit already made is older than this call.
        daysOn(f, 1 / 24),
      )
      expect((await f.repo.git(["rev-parse", "HEAD"])).trim()).toBe(theirs)
      expect(merged).toEqual([])
      // Also when the call's first hook never ran: HEAD is where the session's hooks last saw it.
      expect(
        await settleCommits(f.ctx, f.repoRef, "own-session", f.task.slug, {
          call: {
            tool: "Bash",
            input: {
              command: "git merge --ff-only theirs",
            },
          },
        }).then(({ made, gained }) => [...made, ...gained]),
      ).toEqual([])
      expect(await stands(f)).toBe(true)
      expect(await phase(f)).toBe("yours")
    }),
  )
})

// Review finding 7 (Max, 10 November 2026): a pass is never withdrawn because time passed or
// because someone else rewrote history. The receipt says the task's sessions were observed, and
// what they changed since is kept with the task, so "no record" reads as "no own change".
describe("a pass whose receipt says the task's sessions were observed", () => {
  test(
    "four days on, with another session's commit and nothing of the task's own: the pass stands",
    withFixture(async (f) => {
      await observed(f, true)
      await commitProduction(f, "other: production")
      const ctx = daysOn(f, 4)
      await editRecord(f, "own-session", f.task.slug, {
        "src/version.ts": ctx.clock.now() - 3_600_000,
      })
      expect(await passStanding(ctx, await f.reload())).toEqual({ stands: true })
      expect(await passStanding(daysOn(f, 400), await f.reload())).toEqual({ stands: true })
    }),
  )

  test(
    "another session rewrites the judged commit away (an amend, a rebase): the pass stands",
    withFixture(async (f) => {
      await observed(f, true)
      await ownRecordBeforePass(f)
      // Reworded only: the task's files hold what the judge read.
      await f.repo.git(["commit", "--quiet", "--amend", "-m", "reworded by another session"])
      expect(await stands(f)).toBe(true)
      // And with another session's change folded in: changed by others only.
      await f.edit("src/main.ts", "// folded into the judged commit\n")
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "--amend", "--no-edit"])
      expect(await stands(f)).toBe(true)
      expect(await phase(f)).toBe("yours")
    }),
  )

  test(
    "the task's own session amends its change into the judged commit: withdrawn",
    withFixture(async (f) => {
      await observed(f, true)
      await ownRecordBeforePass(f)
      const made = await ownShell(f, "git commit --amend --no-edit", async () => {
        await f.edit("src/main.ts", "// folded into the judged commit\n")
        await f.repo.git(["add", "src/main.ts"])
        await f.repo.git(["commit", "--quiet", "--amend", "--no-edit"])
      })
      expect(made).toHaveLength(1)
      expect(await stands(f)).toBe(false)
      expect(await why(f)).toContain("src/main.ts")
    }),
  )

  test(
    "an own change observed after the pass still withdraws it when the sessions' records are long gone",
    withFixture(async (f) => {
      await observed(f, true)
      // The hook saw the task's session edit the file; someone's commit then took it along.
      await f.edit("src/main.ts", "// the task's own unreviewed edit\n")
      await noteOwnChange(f.ctx, await f.reload(), { files: ["src/main.ts"] })
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "other: commits everything"])
      for (const name of await f.ctx.fs.readdir(edits(f)).catch(() => []))
        await f.ctx.fs.remove(join(edits(f), name))
      expect(await passStanding(daysOn(f, 30), await f.reload())).toMatchObject({ stands: false })
    }),
  )

  test(
    "a judge is marked observed when a session of the task ran both tool hooks, with no edit record left; it starts the kept changes again",
    withFixture(async (f) => {
      // Edit records alone say nothing of the hooks: none is left, and none is needed.
      for (const name of await f.ctx.fs.readdir(edits(f)).catch(() => []))
        await f.ctx.fs.remove(join(edits(f), name))
      await noteToolHook(f.ctx, f.task.runtimeDir, "own-session", "pre")
      const unseen = await prepareVerification(f.ctx, await f.reload())
      if (!unseen.ok) throw Error(unseen.error.message)
      expect(unseen.data.observed).toBeUndefined()
      await noteToolHook(f.ctx, f.task.runtimeDir, "own-session", "post")
      await noteOwnChange(f.ctx, await f.reload(), { files: ["src/main.ts"] })
      const handed = await prepareVerification(f.ctx, await f.reload())
      if (!handed.ok) throw Error(handed.error.message)
      expect(handed.data.observed).toBe(true)
      // The kept record starts again, under this judge's name.
      const kept = await keptOwnChanges(f.ctx, f.task.runtimeDir)
      expect([kept.files.size, kept.commits.size, kept.generation]).toEqual([0, 0, handed.data.id])
    }),
  )

  // Review 5, N1: an observer read the record under the old judge. A new judge is handed out
  // and passes, the task's session edits a file, and the old observer's note lands only now.
  // It is of another record: it must not end the new judge's own evidence.
  test(
    "a restoration observed under the old judge, written after the new judge's own edit, does not hide that edit once the sessions' records are gone",
    withFixture(async (f) => {
      const receipt = join(f.task.runtimeDir, "verification.json")
      const passing = JSON.parse(await f.ctx.fs.readFile(receipt))
      await noteOwnChange(f.ctx, await f.reload(), { files: ["src/version.ts"] })
      await noteOwnChange(f.ctx, await f.reload(), { files: ["src/main.ts"] })
      // The old observer reads the record, and the file at the judged bytes.
      const seen = await keptOwnChanges(f.ctx, f.task.runtimeDir)
      const file = join(f.repo.repo, "src/main.ts")
      const sampled = await fileRevision(f.ctx, file)
      // A new judge is handed out (the record starts again) and passes the same code.
      const handed = await prepareVerification(f.ctx, await f.reload())
      if (!handed.ok) throw Error(handed.error.message)
      await f.ctx.fs.writeFile(receipt, `${JSON.stringify({ ...passing, observed: true })}\n`)
      // The task's session writes production code no judge read; someone's commit takes it along.
      await f.edit("src/main.ts", "// production code no judge read\n")
      await noteOwnChange(f.ctx, await f.reload(), { files: ["src/main.ts"] })
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "other: commits everything"])
      // The old note arrives; its last read of the file's bytes was before that edit.
      await keepRestored(
        f.ctx,
        f.task.runtimeDir,
        {
          generation: seen.generation,
          judge: passing.id,
          upto: seen.count,
          asOf: seen.asOf,
          files: { "src/main.ts": sampled },
        },
        async () => sampled,
      )
      for (const name of await f.ctx.fs.readdir(edits(f)).catch(() => []))
        await f.ctx.fs.remove(join(edits(f), name))
      expect(await passStanding(daysOn(f, 4), await f.reload())).toMatchObject({ stands: false })
    }),
  )

  // Review 6, R2: a recorder read the OLD judge's receipt and paused. The new judge started its
  // record and passed other code C. The task puts the old bytes A back, someone commits them, and
  // the recorder resumes: A is "as judged" only by the receipt it holds, which is not this
  // record's judge. Its note must not land in the new judge's record.
  test(
    "a recorder holding the old judge's receipt cannot note a restoration in the new judge's record",
    withFixture(async (f) => {
      const receipt = join(f.task.runtimeDir, "verification.json")
      const file = join(f.repo.repo, "src/main.ts")
      // The old judge read A at this commit.
      const old = JSON.parse(await f.ctx.fs.readFile(receipt))
      const bytesA = await f.ctx.fs.readFile(file)
      const headA = (await f.repo.git(["rev-parse", "HEAD"])).trim()
      const oldReceipt = `${JSON.stringify({ ...old, id: "the-old-judge", head: headA, observed: true })}\n`
      // The new judge starts its record and passes C, committed on top.
      await f.edit("src/main.ts", "// C: what the new judge read\n")
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "C"])
      const headC = (await f.repo.git(["rev-parse", "HEAD"])).trim()
      await clearOwnChanges(f.ctx, f.task.runtimeDir, old.id)
      await f.ctx.fs.writeFile(
        receipt,
        `${JSON.stringify({ ...old, head: headC, observed: true })}\n`,
      )
      expect(await stands(f)).toBe(true)
      // The task's session puts A back (its hook records the edit); another session commits it.
      await f.ctx.fs.writeFile(file, bytesA)
      await noteOwnChange(f.ctx, await f.reload(), { files: ["src/main.ts"] })
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "other: commits everything"])
      // The old recorder resumes: the receipt it read is the old judge's.
      const resumed: Ctx = {
        ...f.ctx,
        fs: {
          ...f.ctx.fs,
          readFile: async (path) => (path === receipt ? oldReceipt : f.ctx.fs.readFile(path)),
        },
      }
      await noteOwnChange(resumed, await f.reload(), { files: ["src/version.ts"] })
      await noteOwnChange(resumed, await f.reload(), { files: ["src/main.ts"] })
      const kept = await keptOwnChanges(f.ctx, f.task.runtimeDir)
      expect(kept.generation).toBe(old.id)
      expect(kept.restored.has("src/main.ts")).toBe(false)
      // The sessions' records are gone: the kept record alone says the task changed the file.
      for (const name of await f.ctx.fs.readdir(edits(f)).catch(() => []))
        await f.ctx.fs.remove(join(edits(f), name))
      expect(await passStanding(daysOn(f, 4), await f.reload())).toMatchObject({ stands: false })
    }),
  )

  // Review 3, N4: the kept record binds to the change, not to the path for ever.
  test.each([
    ["by its own edit", true],
    ["in the working tree, by no tool the hooks see", false],
  ] as const)(
    "the task edits a file and puts the judged bytes back (%s); another session then commits to it: the pass stands",
    (_name, byEdit) =>
      withFixture(async (f) => {
        await observed(f, true)
        await ownRecordBeforePass(f)
        const file = join(f.repo.repo, "src/main.ts")
        const judged = await f.ctx.fs.readFile(file)
        const ownEdit = async () => {
          await recordEdits(f.ctx, {
            repo: f.repoRef,
            key: "own-session",
            task: f.task.slug,
            cwd: f.repo.repo,
            paths: ["src/main.ts"],
          })
          await noteOwnChange(f.ctx, await f.reload(), { files: ["src/main.ts"] })
        }
        await f.edit("src/main.ts", "// the task's own edit\n")
        await ownEdit()
        expect(await stands(f)).toBe(false)
        await f.ctx.fs.writeFile(file, judged)
        if (byEdit) await ownEdit()
        expect(await stands(f)).toBe(true)
        await commitProduction(f, "other: production")
        expect(await stands(f)).toBe(true)
        // A new own edit of the file counts again.
        await f.edit("src/main.ts", "// the task's own edit, once more\n")
        await ownEdit()
        await f.repo.git(["add", "src/main.ts"])
        await f.repo.git(["commit", "--quiet", "-m", "other: takes it along"])
        expect(await stands(f)).toBe(false)
      })(),
  )

  // Review 4, F1: a pass check reads the file back at the judged bytes; before it writes that
  // down, the task's session writes new production code and commits it. What the check saw is
  // older than that change and must not undo it.
  test(
    "a restoration read before the task's newer edit and commit, and written after them, does not erase them",
    withFixture(async (f) => {
      await observed(f, true)
      await ownRecordBeforePass(f)
      const file = join(f.repo.repo, "src/main.ts")
      const judged = await f.ctx.fs.readFile(file)
      const ownEdit = async () => {
        await recordEdits(f.ctx, {
          repo: f.repoRef,
          key: "own-session",
          task: f.task.slug,
          cwd: f.repo.repo,
          paths: ["src/main.ts"],
        })
        await noteOwnChange(f.ctx, await f.reload(), { files: ["src/main.ts"] })
      }
      await f.edit("src/main.ts", "// the task's own edit\n")
      await ownEdit()
      // Put back by no tool the hooks see.
      await f.ctx.fs.writeFile(file, judged)
      let interleaved = false
      const sessionWorks = async () => {
        if (interleaved) return
        interleaved = true
        await f.edit("src/main.ts", "// production code no judge read\n")
        await ownEdit()
        const made = await ownShell(f, "git commit -am 'unread'", async () => {
          await f.repo.git(["add", "src/main.ts"])
          await f.repo.git(["commit", "--quiet", "-m", "unread"])
        })
        expect(made).toHaveLength(1)
      }
      // The check has sampled the files (its comparison of the judged commit with HEAD is the
      // last of that); the session works before the check begins to write down what it saw.
      let sampled = false
      const paused: Ctx = {
        ...f.ctx,
        git: {
          ...f.ctx.git,
          run: async (cwd, args, options) => {
            const result = await f.ctx.git.run(cwd, args, options)
            if (args[0] === "diff" && args.includes("HEAD") && args.includes("--name-only"))
              sampled = sampled || args.some((arg) => /^[a-f0-9]{40}$/.test(arg))
            return result
          },
        },
        fs: {
          ...f.ctx.fs,
          mkdir: async (path, options) => {
            if (sampled && path === f.task.runtimeDir) await sessionWorks()
            return f.ctx.fs.mkdir(path, options)
          },
        },
      }
      await passStanding(paused, await f.reload())
      expect(interleaved).toBe(true)
      expect(await stands(f)).toBe(false)
      expect(await why(f)).toContain("src/main.ts")
    }),
  )

  // Review 3, old finding 7: what the pass knows of another task's unfinished edit is kept with
  // the pass. Neither the three days nor the other session's rewritten record takes it away.
  test(
    "another task's uncommitted edit stays another task's: days on, and after its session's record is gone",
    withFixture(async (f) => {
      await observed(f, true)
      await ownRecordBeforePass(f)
      await f.edit("src/main.ts", "// another task's unfinished edit\n")
      await recordEdits(f.ctx, {
        repo: f.repoRef,
        key: "other-session",
        task: "another-task",
        cwd: f.repo.repo,
        paths: ["src/main.ts"],
      })
      // First asked four days on: the claim has not expired for a standing pass.
      expect(await passStanding(daysOn(f, 4), await f.reload())).toEqual({ stands: true })
      await f.ctx.fs.remove(join(edits(f), "other-session.json"))
      expect(await passStanding(daysOn(f, 9), await f.reload())).toEqual({ stands: true })
      expect(await stands(f)).toBe(true)
      // Written again since, by a hand no record names: no longer what the other task left.
      await f.edit("src/main.ts", "// and one more line, unrecorded\n")
      expect(await stands(f)).toBe(false)
    }),
  )

  // Review 3, N2: the mark exempts a change only where the evidence covers it.
  test(
    "the hooks could not tell what the task's session committed: only bytes another task's session recorded keep the pass",
    withFixture(async (f) => {
      await observed(f, true)
      await ownRecordBeforePass(f)
      await noteOwnChange(f.ctx, await f.reload(), { unsure: true })
      // Nothing changed: the code is as the judge read it.
      expect(await stands(f)).toBe(true)
      // Another task's session wrote these bytes (its edit record holds their digest) and
      // committed them: content evidence, and no record of this task's matches them.
      await otherTaskCommits(f, "another task's change")
      expect(await stands(f)).toBe(true)
      // A commit whose bytes no session's edit record holds may be the task's own.
      const sha = await commitProduction(f, "whose is this?")
      expect(await stands(f)).toBe(false)
      expect(await phase(f)).toBe("rechecking")
      // Another task's record of the commit itself is no proof of who wrote it (it is inferred
      // from an overlap in time): the pass stays withdrawn.
      await claimedByAnotherTask(f, sha)
      expect(await stands(f)).toBe(false)
    }),
  )

  test(
    "a commit HEAD gained while a call of the task was open is the task's, also after another task's session recorded it",
    withFixture(async (f) => {
      await observed(f, true)
      await ownRecordBeforePass(f)
      const sha = await commitProduction(f, "made while the task's command still ran")
      await noteOwnChange(f.ctx, await f.reload(), { window: [sha] })
      expect(await stands(f)).toBe(false)
      // Review 8, F1: this used to release the commit. Another task's record of it comes from an
      // overlap in time too and is no proof of authorship: the claim stays.
      await claimedByAnotherTask(f, sha)
      expect(await stands(f)).toBe(false)
      await f.ctx.fs.remove(join(edits(f), "other-commits.json"))
      expect(await stands(f)).toBe(false)
    }),
  )
})

// Review 4, row 7 (Max, 10 November 2026): no receipt is withdrawn because time passed or because
// someone rewrote the history. A receipt without the mark (no hooks saw the task's sessions)
// follows one rule that knows no clock: a changed file of the task withdraws the pass unless it
// holds the bytes the judge read or is positively another task's.
describe("a receipt without the mark: content and positive attribution decide, never time", () => {
  test(
    "the judged commit rewritten away keeps the pass while the files hold the judged bytes; folded-in bytes keep it only when another task's session recorded them",
    withFixture(async (f) => {
      await observed(f, false)
      await ownRecordBeforePass(f)
      // Reworded: the judged commit is no ancestor of HEAD any more, the bytes are as judged.
      await f.repo.git(["commit", "--quiet", "--amend", "-m", "reworded by another session"])
      expect(await stands(f)).toBe(true)
      expect(await passStanding(daysOn(f, 30), await f.reload())).toEqual({ stands: true })
      // A change folded in by a hand no record names: it may be the task's own. Another task's
      // record of the commit is no proof of who wrote it.
      await f.edit("src/main.ts", "// folded into the judged commit\n")
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "--amend", "--no-edit"])
      expect(await stands(f)).toBe(false)
      await claimedByAnotherTask(f, (await f.repo.git(["rev-parse", "HEAD"])).trim())
      expect(await stands(f)).toBe(false)
      // Another task's session is known to have written exactly those bytes: its edit record
      // holds their digest. That is content evidence, and it keeps the pass.
      await recordEdits(f.ctx, {
        repo: f.repoRef,
        key: "other-session",
        task: "another-task",
        cwd: f.repo.repo,
        paths: ["src/main.ts"],
      })
      expect(await stands(f)).toBe(true)
    }),
  )

  test(
    "the task's records begin after the pass: they cannot say what it did in between",
    withFixture(async (f) => {
      await observed(f, false)
      // An unrelated record survives; whatever the task did to src/main.ts is not in it.
      await editRecord(f, "own-session", f.task.slug, {
        "src/version.ts": (await judgedAt(f)) + 1,
      })
      await commitProduction(f, "other: production")
      expect(await stands(f)).toBe(false)
      // Observed sessions leave no such gap: what they changed since the judge is kept with the task.
      await observed(f, true)
      expect(await stands(f)).toBe(true)
    }),
  )

  test(
    "the same answer today and days on: bytes another task's session recorded never withdraw, bytes nobody recorded always do",
    withFixture(async (f) => {
      await observed(f, false)
      await ownRecordBeforePass(f)
      const later = async (days: number) =>
        (await passStanding(daysOn(f, days), await f.reload())).stands
      expect([await stands(f), await later(4), await later(400)]).toEqual([true, true, true])
      await otherTaskCommits(f, "another task's change")
      expect([await stands(f), await later(4), await later(400)]).toEqual([true, true, true])
      const sha = await commitProduction(f, "whose is this?")
      expect([await stands(f), await later(4), await later(400)]).toEqual([false, false, false])
      // A record of the commit, by another task, changes nothing.
      await claimedByAnotherTask(f, sha)
      expect([await stands(f), await later(4), await later(400)]).toEqual([false, false, false])
    }),
  )
})

// After Implement the build's revision is its commits alone, so a change left uncommitted moved
// nothing in it: the working tree of the task's own files is read before the pass is kept.
describe("a change left uncommitted, with every commit as the judge read it", () => {
  test(
    "an edit to a production file the task owns: withdrawn, and the standing names the file",
    withFixture(async (f) => {
      expect(await stands(f)).toBe(true)
      await f.edit("src/main.ts", "// an unreviewed production edit\n")
      expect(await stands(f)).toBe(false)
      expect(await page(f)).toBe(false)
      expect(await why(f)).toContain("The code changed after the judge ruled")
      expect(await why(f)).toContain("src/main.ts")
      expect(await phase(f)).toBe("rechecking")
    }),
  )

  test(
    "a new production file the task's session wrote: withdrawn",
    withFixture(async (f) => {
      await f.edit("src/extra.ts", "export const extra = 1\n")
      await recordEdits(f.ctx, {
        repo: f.repoRef,
        key: "own-session",
        task: f.task.slug,
        cwd: f.repo.repo,
        paths: ["src/extra.ts"],
      })
      expect(await stands(f)).toBe(false)
      expect(await why(f)).toContain("src/extra.ts")
    }),
  )

  // No circling: the judge reads the working tree, so a file that was uncommitted when it was
  // handed out is what it ruled on. Its pass is not withdrawn for that same file the moment it lands.
  test(
    "a file the judge was handed out with, unchanged since, keeps the pass; changed or gone, it does not",
    withFixture(async (f) => {
      const receipt = join(f.task.runtimeDir, "verification.json")
      const passing = JSON.parse(await f.ctx.fs.readFile(receipt))
      await f.edit("src/main.ts", "// uncommitted when the reviewer starts\n")
      const handed = await prepareVerification(f.ctx, await f.reload())
      if (!handed.ok) throw Error(handed.error.message)
      expect(handed.data.loose).toMatch(/^[a-f0-9]{64}$/)
      // The passing round, as it is recorded when the judge was handed out over that file.
      await f.ctx.fs.writeFile(
        receipt,
        `${JSON.stringify({ ...passing, loose: handed.data.loose })}\n`,
      )
      expect(await stands(f)).toBe(true)
      await f.edit("src/main.ts", "// changed after the pass\n")
      expect(await stands(f)).toBe(false)
      await f.repo.git(["checkout", "--", "src/main.ts"])
      expect(await stands(f)).toBe(false)
    }),
  )

  // Review finding 6: the judge read these bytes while they were uncommitted. Committing them, by
  // whoever, changes where they are kept, not the code.
  test.each([
    ["the receipt says the sessions were observed", true],
    ["an older receipt", false],
  ] as const)(
    "the bytes the judge read uncommitted are committed as they are: the pass stands (%s)",
    (_name, marked) =>
      withFixture(async (f) => {
        const receipt = join(f.task.runtimeDir, "verification.json")
        const passing = JSON.parse(await f.ctx.fs.readFile(receipt))
        await f.edit("src/main.ts", "// uncommitted when the reviewer starts\n")
        const handed = await prepareVerification(f.ctx, await f.reload())
        if (!handed.ok) throw Error(handed.error.message)
        expect(Object.keys(handed.data.looseFiles ?? {})).toEqual(["src/main.ts"])
        await f.ctx.fs.writeFile(
          receipt,
          `${JSON.stringify({ ...passing, loose: handed.data.loose, looseFiles: handed.data.looseFiles })}\n`,
        )
        await observed(f, marked)
        expect(await stands(f)).toBe(true)
        // Another session commits exactly those bytes; the working file is untouched.
        await f.repo.git(["add", "src/main.ts"])
        await f.repo.git(["commit", "--quiet", "-m", "other: commits the judged bytes"])
        expect(await stands(f)).toBe(true)
        expect(await page(f)).toBe(true)
        expect(await phase(f)).toBe("yours")
      })(),
  )

  test(
    "the task's own session commits the bytes the judge read uncommitted: the pass stands",
    withFixture(async (f) => {
      const receipt = join(f.task.runtimeDir, "verification.json")
      const passing = JSON.parse(await f.ctx.fs.readFile(receipt))
      await f.edit("src/main.ts", "// uncommitted when the reviewer starts\n")
      const handed = await prepareVerification(f.ctx, await f.reload())
      if (!handed.ok) throw Error(handed.error.message)
      await f.ctx.fs.writeFile(
        receipt,
        `${JSON.stringify({ ...passing, loose: handed.data.loose, looseFiles: handed.data.looseFiles })}\n`,
      )
      // The receipt put back is the passing judge's: its record is started under that judge too
      // (a real pass keeps the assignment it was handed out with, and so the same name).
      await clearOwnChanges(f.ctx, f.task.runtimeDir, passing.id)
      const made = await ownShell(f, "git commit -am 'the judged code'", async () => {
        await f.repo.git(["add", "src/main.ts"])
        await f.repo.git(["commit", "--quiet", "-m", "the judged code"])
      })
      expect(made).toHaveLength(1)
      expect(await stands(f)).toBe(true)
      // Review 3, N4: that commit moved nothing the judge had not read, so another session's
      // later commit to the same file is not the task's change (the kept record says so; a
      // receipt without the mark would still need the sessions' records to vouch).
      await observed(f, true)
      await f.edit("src/main.ts", "// another session's later change\n")
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "other: later"])
      expect(await stands(f)).toBe(true)
      // One more line in that commit's file, by the same session, is a change.
      const more = await ownShell(f, "git commit -am 'one more line'", async () => {
        await f.edit("src/main.ts", "// not read by the judge\n")
        await f.repo.git(["add", "src/main.ts"])
        await f.repo.git(["commit", "--quiet", "-m", "one more line"])
      })
      expect(more).toHaveLength(1)
      expect(await stands(f)).toBe(false)
    }),
  )

  // Review 4, F5: the same through QualityLayer's own commit path. A registered commit of bytes
  // the judge already read claims nothing once the file was seen back at those bytes.
  test(
    "a registered commit of the bytes the judge read uncommitted, then another session's commit to that file: the pass stands",
    withFixture(async (f) => {
      const receipt = join(f.task.runtimeDir, "verification.json")
      const passing = JSON.parse(await f.ctx.fs.readFile(receipt))
      await f.edit("src/main.ts", "// uncommitted when the reviewer starts\n")
      const handed = await prepareVerification(f.ctx, await f.reload())
      if (!handed.ok) throw Error(handed.error.message)
      await f.ctx.fs.writeFile(
        receipt,
        `${JSON.stringify({ ...passing, loose: handed.data.loose, looseFiles: handed.data.looseFiles })}\n`,
      )
      await observed(f, true)
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "fix: the judged code"])
      const own = (await f.repo.git(["rev-parse", "HEAD"])).trim()
      await recordSliceCommit(f.ctx, await f.reload(), own)
      expect(await stands(f)).toBe(true)
      await f.edit("src/main.ts", "// another session's later change\n")
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "other: later"])
      expect(await stands(f)).toBe(true)
      // A registered commit made after the file was seen back still is the task's change.
      await f.edit("src/main.ts", "// the task's own registered fix\n")
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "fix: one more"])
      await recordSliceCommit(
        f.ctx,
        await f.reload(),
        (await f.repo.git(["rev-parse", "HEAD"])).trim(),
      )
      expect(await stands(f)).toBe(false)
    }),
  )

  // Review 5, N6: the same with nobody looking in between. Whether a registered commit claims a
  // file is read off what the commit itself holds, not off a check that happened to run.
  test(
    "a registered commit of the judged bytes, another session's commit right after, and no check in between: the pass stands",
    withFixture(async (f) => {
      const receipt = join(f.task.runtimeDir, "verification.json")
      const passing = JSON.parse(await f.ctx.fs.readFile(receipt))
      await f.edit("src/main.ts", "// uncommitted when the reviewer starts\n")
      const handed = await prepareVerification(f.ctx, await f.reload())
      if (!handed.ok) throw Error(handed.error.message)
      await f.ctx.fs.writeFile(
        receipt,
        `${JSON.stringify({ ...passing, loose: handed.data.loose, looseFiles: handed.data.looseFiles, observed: true })}\n`,
      )
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "fix: the judged code"])
      await recordSliceCommit(
        f.ctx,
        await f.reload(),
        (await f.repo.git(["rev-parse", "HEAD"])).trim(),
      )
      await f.edit("src/main.ts", "// another session's later change\n")
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "other: later"])
      // The first look at the pass comes only now.
      expect(await stands(f)).toBe(true)
      // A registered commit that holds other bytes than the judge read is the task's change.
      await f.edit("src/main.ts", "// the task's own registered fix\n")
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "fix: one more"])
      await recordSliceCommit(
        f.ctx,
        await f.reload(),
        (await f.repo.git(["rev-parse", "HEAD"])).trim(),
      )
      expect(await stands(f)).toBe(false)
    }),
  )

  // Review 6, R4: the same for a file the judge read committed. Another session changes it, the
  // task's registered fix puts exactly the judged bytes back, and another session commits again
  // before anyone looks: the fix held nothing the judge had not read.
  test(
    "a registered fix that restores exactly the committed bytes the judge read claims nothing of another session's later commit",
    withFixture(async (f) => {
      await observed(f, true)
      await ownRecordBeforePass(f)
      const file = join(f.repo.repo, "src/main.ts")
      const judged = await f.ctx.fs.readFile(file)
      await commitProduction(f, "other: changes the file")
      await f.ctx.fs.writeFile(file, judged)
      await f.repo.git(["add", "src/main.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "fix: back to the judged code"])
      await recordSliceCommit(
        f.ctx,
        await f.reload(),
        (await f.repo.git(["rev-parse", "HEAD"])).trim(),
      )
      await commitProduction(f, "other: changes it again")
      // The first look at the pass comes only now.
      expect(await stands(f)).toBe(true)
    }),
  )

  test(
    "uncommitted tests and docs of a combined review keep the pass",
    withFixture(async (f) => {
      await f.edit("tests/version.test.ts", "// the reviewer's test, not committed yet\n")
      await f.edit("README.md", "A line of docs.\n")
      expect(await stands(f)).toBe(true)
      expect(await phase(f)).toBe("yours")
    }),
  )

  test(
    "an uncommitted edit is another task's by the bytes its record holds, not by its claim alone",
    withFixture(async (f) => {
      await ownRecordBeforePass(f)
      await f.edit("src/main.ts", "// another task's unfinished edit\n")
      await recordEdits(f.ctx, {
        repo: f.repoRef,
        key: "other-session",
        task: "another-task",
        cwd: f.repo.repo,
        paths: ["src/main.ts"],
      })
      // Positively another task's: so also for a receipt without the mark.
      expect(await stands(f)).toBe(true)
      await observed(f, true)
      // Beside another session's commit too: every difference is someone else's.
      await f.edit("src/version.ts", "// another session's committed change\n")
      await f.repo.git(["add", "src/version.ts"])
      await f.repo.git(["commit", "--quiet", "-m", "other: production"])
      expect(await stands(f)).toBe(true)
      // Written again since, by a hand no record names: no longer what the other task left.
      await f.edit("src/main.ts", "// and one more line, unrecorded\n")
      expect(await stands(f)).toBe(false)
    }),
  )
})
