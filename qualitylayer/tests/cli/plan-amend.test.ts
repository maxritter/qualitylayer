// `plan amend --for` names the tasks a change belongs to: repeated, or comma separated. Only the
// Plan (01-plan.md) is amended; a card is the build session's to change. Each amendment gets one
// decision line under Notes in the build record (agents/02-implement.md).

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { inboxCmd } from "../../src/cli/commands/inbox.ts"
import { planCmd } from "../../src/cli/commands/plan.ts"
import { requireTask } from "../../src/cli/commands/shared.ts"
import { changesMessage } from "../../src/core/artifact/page-changes.ts"
import { agentFileOf, folderDoc } from "../../src/core/docs/names.ts"
import { recordRequestComment } from "../../src/core/gate/comment-round.ts"
import { addComment, resolveComments } from "../../src/core/gate/comments.ts"
import { answerQuestion, askQuestion } from "../../src/core/task/question.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { atTerminal } from "../helpers/processesAbove.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { startBuild } from "./build-session.ts"

beforeAll(async () => {
  await ensureBuilt()
})

let repo: TmpRepo
let folder = ""
beforeEach(async () => {
  // The same started build for every test: walked once, restored after each cleanup.
  repo = await cachedRepo("started-build", async (fresh) => {
    folder = (await startBuild(fresh, "add a --version flag")).dir
  })
})
afterEach(() => repo.cleanup())

/** Change the wording of the approved Plan's Approach, as an agent adding to its plan would. */
async function editPlan(): Promise<void> {
  const path = join(folder, folderDoc("plan"))
  const plan = await Bun.file(path).text()
  expect(plan).toContain("passes it in as a define.")
  expect(plan).toContain("answers `--version` before any subcommand.")
  await Bun.write(
    path,
    plan
      .replace("passes it in as a define.", "passes it in as one define.")
      .replace(
        "answers `--version` before any subcommand.",
        "answers `--version` before any subcommand, as its first branch.",
      ),
  )
}

/** The text of the build record. */
const build = () => Bun.file(join(folder, agentFileOf("implement"))).text()

/** The build record checked as the build log's own check reads it. */
const validated = () => repo.run(["validate", agentFileOf("implement")])

describe("plan amend --for", () => {
  test("a path-like phrase is kept as written, and the amendment is recorded", async () => {
    await editPlan()
    const amended = await repo.run([
      "plan",
      "amend",
      "--by",
      "agent",
      "--for",
      "T2",
      "--note",
      "the Files/Feedback/sidebar journey preserves the draft",
    ])
    expect(amended.json.ok).toBe(true)
    expect(await build()).toContain(
      "- T2 (amended): the Files/Feedback/sidebar journey preserves the draft",
    )
    expect((await validated()).json).toMatchObject({ ok: true })
  })

  test("a repeated --for records one entry that names every task, in the log and in its amendment block", async () => {
    await editPlan()
    const amended = await repo.run([
      "plan",
      "amend",
      "--by",
      "agent",
      "--for",
      "T2",
      "--for",
      "t3",
      "--note",
      "the flag parses first and the usage line names it",
    ])
    expect(amended.json.ok).toBe(true)

    const log = await build()
    expect(log).toContain("- T2, T3 (amended): the flag parses first and the usage line names it")
    // The amendment is written once: one decision line under Notes, no repeating block.
    expect(log.match(/^- T2, T3 \(amended\): the flag parses first/gm)).toHaveLength(1)
    expect(log).not.toContain("· amended")
    expect(amended.json.lines).toEqual([
      "- T2, T3 (amended): the flag parses first and the usage line names it",
    ])
    expect(String(amended.json.message)).toContain("T2, T3")
    // The line is one the build log's own check accepts.
    expect((await validated()).json).toMatchObject({ ok: true })
  })

  test("a comma separated list works the same, and a task named twice is recorded once", async () => {
    await editPlan()
    const amended = await repo.run([
      "plan",
      "amend",
      "--by",
      "agent",
      "--for",
      "T2,T3",
      "--for",
      "T3",
      "--note",
      "both changed",
    ])
    expect(amended.json.ok).toBe(true)
    const log = await build()
    expect(log.match(/^- .*\(amended\).*$/gm)).toEqual(["- T2, T3 (amended): both changed"])
    expect(log).not.toContain("· amended")
  })

  // The build log's check allows a decision line of at most 200 characters, task names included.
  const forThree = ["--for", "T1", "--for", "T2", "--for", "T3"]
  const prefix = "- T1, T2, T3 (amended): "
  const noteOf = (length: number) =>
    `the version flag is parsed before any command ${"and the usage line names it ".repeat(8)}`
      .slice(0, length - 1)
      .trimEnd()
      .padEnd(length - 1, "x")
      .concat(".")

  test("a long note is recorded as written", async () => {
    await editPlan()
    const note = noteOf(200 - prefix.length + 1)
    const amended = await repo.run(["plan", "amend", "--by", "agent", ...forThree, "--note", note])
    expect(amended.json.ok).toBe(true)
    expect(await build()).toContain(`${prefix}${note}`)
    expect((await validated()).json).toMatchObject({ ok: true })
  })

  test("one task that is not a card refuses the whole amend and records nothing", async () => {
    await editPlan()
    const refused = await repo.run([
      "plan",
      "amend",
      "--by",
      "agent",
      "--for",
      "T2",
      "--for",
      "T99",
      "--note",
      "oops",
    ])
    expect(refused.json.ok).toBe(false)
    expect(JSON.stringify(refused.json)).toContain("T99")
    expect(await build()).not.toContain("(amended)")
  })

  // A Done means step written for the Plan as approved can name what the cards changed since.
  test("an amend flags the Done means steps that no longer match the cards", async () => {
    // T1's test moves to another file in its card: the build session's own change, no amendment.
    const cards = join(folder, agentFileOf("implement"))
    await Bun.write(
      cards,
      (await Bun.file(cards).text())
        .replace(
          "`src/version.ts`, `tests/version.test.ts`",
          "`src/version.ts`, `tests/versions.test.ts`",
        )
        .replace(
          "**Test first:** `tests/version.test.ts`",
          "**Test first:** `tests/versions.test.ts`",
        ),
    )
    // A step added under the first point still opens the old file, and names a slice the cards lack.
    const plan = join(folder, folderDoc("plan"))
    await Bun.write(
      plan,
      (await Bun.file(plan).text()).replace(
        "| A1 | Run the built binary with `--version` | it prints exactly the version in package.json and exits 0 |",
        "| A1 | Run the built binary with `--version` | it prints exactly the version in package.json and exits 0 |\n| A3 | Open `tests/version.test.ts` after slice 3 | it holds the flag |",
      ),
    )
    const amended = await repo.run([
      "plan",
      "amend",
      "--by",
      "agent",
      "--for",
      "T2",
      "--note",
      "the dispatch names the flag first",
    ])
    expect(amended.json.ok).toBe(true)
    const stale = amended.json.stale_steps as { step: string; problem: string }[]
    expect(stale).toContainEqual(
      expect.objectContaining({
        step: "A3",
        problem: expect.stringContaining("tests/version.test.ts"),
      }),
    )
    expect(stale).toContainEqual(
      expect.objectContaining({ step: "A3", problem: expect.stringContaining("slice 3") }),
    )
    expect(String(amended.json.message)).toContain("step A3")
  })

  test("without --for the entry belongs to the plan", async () => {
    await editPlan()
    const amended = await repo.run(["plan", "amend", "--by", "agent", "--note", "wording"])
    expect(amended.json.ok).toBe(true)
    expect(await build()).toContain("- Plan (amended): wording")
  })

  test("amending again with nothing changed is a quiet success that changes nothing", async () => {
    await editPlan()
    const first = await repo.run([
      "plan",
      "amend",
      "--by",
      "agent",
      "--for",
      "T2",
      "--for",
      "T3",
      "--note",
      "both",
    ])
    expect(first.json.ok).toBe(true)
    const again = await repo.run([
      "plan",
      "amend",
      "--by",
      "agent",
      "--for",
      "T1",
      "--note",
      "one more",
    ])
    expect(again.json.ok).toBe(true)
    expect(again.json.changed).toEqual([])
    expect(String(again.json.message)).toContain("Nothing in the approved Plan changed")
    expect((await build()).match(/\(amended\)/g)).toHaveLength(1)
  })

  test("a card changed alone is no amendment, and --add-file is gone", async () => {
    const cards = join(folder, agentFileOf("implement"))
    await Bun.write(
      cards,
      (await Bun.file(cards).text()).replace(
        "Add one usage line.",
        "Add one usage line for the flag.",
      ),
    )
    const amended = await repo.run(["plan", "amend", "--by", "agent", "--note", "wording"])
    expect(amended.json.ok).toBe(true)
    expect(amended.json.changed).toEqual([])
    expect(String(amended.json.message)).toContain("A card is yours to change")
    const removed = await repo.run([
      "plan",
      "amend",
      "--by",
      "agent",
      "--for",
      "T3",
      "--add-file",
      "docs/guide.md",
      "--note",
      "the guide names the flag",
    ])
    expect(removed.json.ok).toBe(false)
  })
})

describe("plan amend --by user", () => {
  const NOTE = ["amend", "--by", "user", "--note", "widen the scope"]
  const SAID = "Yes, send the version to our telemetry too"

  const widenScope = async () => {
    const path = join(folder, folderDoc("plan"))
    const plan = await Bun.file(path).text()
    await Bun.write(path, plan.replace("- One help line.", "- One help line.\n- Telemetry."))
  }
  const agent = (messages: string[] = ["Build it"]) => agentChat(repo.root, repo.repo, messages)
  const amend = async (ctx: Awaited<ReturnType<typeof agent>>, asked?: string) => {
    const reply = await planCmd(ctx, [...NOTE, ...(asked === undefined ? [] : ["--asked", asked])])
    return reply.ok ? "amended" : `${reply.error.code}: ${reply.error.message}`
  }
  const taskOf = async (ctx: Awaited<ReturnType<typeof agent>>) => {
    const found = await requireTask(ctx)
    if (!found.ok) throw new Error(found.error.message)
    return found.data
  }

  test("an agent without the person's words changes nothing and is told how to pass them on", async () => {
    await widenScope()
    const ctx = await agent()
    expect(await amend(ctx)).toBe(
      'not_owner: Only the person changes what they approved. Once they ask you to in this chat, run it again with --asked "<their exact words>".',
    )
    expect(await amend(ctx, SAID)).toStartWith("not_owner: ")
    expect(await build()).not.toContain("(agreed)")
  })

  test("the person's words from the chat change it", async () => {
    await widenScope()
    expect(await amend(await agent(["Build it", SAID]), SAID)).toBe("amended")
    expect(await build()).toContain("- Plan (agreed): widen the scope")
  })

  test("an answer in the App changes it, in the choice's words or the person's own", async () => {
    await widenScope()
    const ctx = await agent()
    const task = await taskOf(ctx)
    const asked = await askQuestion(ctx, task, {
      question: "May the scope grow?",
      choices: [{ label: "Add telemetry" }, { label: "Keep the scope" }],
      recommended: 1,
      why: "The team asked for it.",
    })
    expect(asked).toMatchObject({ ok: true })
    expect(await amend(ctx, "Add telemetry")).toStartWith("not_owner: ")
    const answered = await answerQuestion(ctx, task, "Add telemetry", { via: "app", note: SAID })
    expect(answered).toMatchObject({ ok: true })
    expect(await amend(ctx, "Keep the scope")).toStartWith("not_owner: ")
    expect(await amend(ctx, SAID)).toBe("amended")
    await widenScope()
    expect(await amend(ctx, "Add telemetry")).toBe("amended")
  })

  test("a comment written in the App changes it; one an agent wrote by command does not", async () => {
    await widenScope()
    const ctx = await agent()
    await inboxCmd(ctx, ["comment", "--text", SAID])
    expect(await amend(ctx, SAID)).toStartWith("not_owner: ")
    await addComment(ctx, await taskOf(ctx), { doc: folderDoc("plan"), remark: SAID })
    expect(await amend(ctx, SAID)).toBe("amended")
  })

  test("what went out with the approval changes it: a comment, and a text edited on the page", async () => {
    await widenScope()
    const ctx = await agent()
    const task = await taskOf(ctx)
    const early = { ...ctx, clock: { ...ctx.clock, now: () => 1000 } }
    const doc = folderDoc("plan")
    const answered = await addComment(early, task, { doc, remark: "Send it to nobody" })
    await resolveComments(early, task, [answered.id], "It goes nowhere")
    expect(await amend(ctx, "Send it to nobody")).toStartWith("not_owner: ")
    await addComment(early, task, { doc, remark: SAID })
    const edit = { under: "Scope", before: "Print it. Say hello.", after: "Print it and send it." }
    const remark = changesMessage([edit], { file: "page-plan.html", document: doc })
    await addComment(early, task, { doc: "page-plan.html", remark })
    for (const [words, reply] of [
      ["Say hello.", "not_owner: "],
      [`Bring ${doc} in line where it says the same or decides it.`, "not_owner: "],
      [SAID, "amended"],
    ] as const)
      expect(await amend(ctx, words)).toStartWith(reply)
    await widenScope()
    expect(await amend(ctx, edit.after)).toBe("amended")
  })

  test("before the approval, only an open note on the Plan went along with it", async () => {
    await widenScope()
    const ctx = await agent()
    const task = await taskOf(ctx)
    const early = { ...ctx, clock: { ...ctx.clock, now: () => 1000 } }
    await addComment(early, task, { doc: "page-reproduce.html", remark: "Send it to the vendor" })
    expect(await amend(ctx, "Send it to the vendor")).toStartWith("not_owner: ")
    // What went back with Request changes was asked of the Plan they approved afterwards.
    await recordRequestComment(early, task, "round-1", folderDoc("plan"), "Send it to the team")
    expect(await amend(ctx, "Send it to the team")).toStartWith("not_owner: ")
  })

  test("the person at a terminal of their own needs no words", async () => {
    await widenScope()
    const ctx = await agentChat(repo.root, repo.repo, [], {
      CLAUDECODE: "",
      CLAUDE_CODE_SESSION_ID: "",
    })
    expect(await atTerminal(() => amend(ctx))).toBe("amended")
  })
})
