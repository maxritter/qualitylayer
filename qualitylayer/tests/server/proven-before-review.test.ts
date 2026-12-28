// The final review turns to the person when everything the agents can prove is proven for the code as it
// stands. A round that changed only the page keeps the proof of the round before; one that changed the
// code tells the agent its next move, and the person is not called. Real files, git, gates and reads.

import { afterEach, describe, expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { commentsCmd } from "../../src/cli/commands/task-comments.ts"
import { verifyCmd } from "../../src/cli/commands/verify.ts"
import { writeConfig } from "../../src/core/config.ts"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { writeBaseline } from "../../src/core/gate/baseline.ts"
import { readComments } from "../../src/core/gate/comments.ts"
import { readGate } from "../../src/core/gate/gate.ts"
import { approvalFields, documentRevision } from "../../src/core/gate/revision.ts"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import { runStep } from "../../src/core/next/steps.ts"
import { brief } from "../../src/core/next.ts"
import { readPendingWakes } from "../../src/core/run/pending-wake.ts"
import {
  appendEvent,
  patchReadme,
  readEvents,
  readmeFrontmatter,
} from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { taskSummary } from "../../src/server/api.ts"
import { putComments } from "../../src/server/api-comments.ts"
import { taskDetail } from "../../src/server/api-detail.ts"
import { homeNeedsYou } from "../../src/ui/model.ts"
import { stageView } from "../../src/ui/steps/stage-view.ts"
import { stopMeta } from "../../src/ui/steps/stop/stop-meta.ts"
import { writeCardsFile } from "../helpers/cardFiles.ts"
import { cleanFactoryTasks, taskOf } from "../helpers/factoryTask.ts"
import { draw, HTML, unwrap } from "../helpers/stopWorld.ts"
import { replaceBody, TASK_CARDS, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { pointsBlock } from "../helpers/verifyFixture.ts"

afterEach(cleanFactoryTasks)

type Data = Record<string, unknown>
/** Then the checks this machine has no tool for. */
const PROVEN = expect.stringMatching(/^2 of 2 proven\b/)
const soon = () => Date.now() + 3_000

/** A built change at its first Verify, its two Done means steps proven on the code as it stands. */
async function built(
  factory: string,
  options: { plan?: string; review?: "off"; profile?: "full" } = {},
) {
  const at = await taskOf(factory, options.review ? ["--param", "independentReview=off"] : [])
  await writeConfig(at.ctx, { securityScans: { enabled: false } })
  const { dir } = await at.load()
  const plan = join(dir, "01-plan.md")
  await writeFile(plan, replaceBody(await at.ctx.fs.readFile(plan), options.plan ?? TASK_PLAN))
  await writeFile(
    join(dir, "agents/01-plan.md"),
    TASK_PLAN_AGENTS.replace("**Project checks:** `bun test`", "**Project checks:** `true`"),
  )
  await at.toVerify()
  await writeCardsFile(join(dir, "agents/02-implement.md"), TASK_CARDS.replaceAll("- [ ]", "- [x]"))
  // The Plan and its cards stand approved as they read, the way the gate leaves them.
  await patchReadme(at.ctx, await at.load(), { profile: options.profile ?? "small" })
  const approved = await at.load()
  await patchReadme(at.ctx, approved, {
    status: "approved",
    approved: true,
    review_digest: await documentRevision(at.ctx, approved, "01-plan.md"),
    ...(await approvalFields(at.ctx, approved, "01-plan.md")),
  })
  await writeBaseline(at.ctx, await at.load())
  await appendEvent(at.ctx, approved, { event: "gate_approved", from: "plan", to: "implement" })
  const edit = (text: string) => writeFile(join(at.cwd, "src/main.ts"), `${text}\n`)
  const prove = async (...steps: string[]) => {
    for (const step of steps) unwrap(await runStep(at.ctx, await at.load(), step, "true"))
  }
  await at.ctx.fs.mkdir(join(at.cwd, "src"))
  await edit("export const one = 1")
  await at.ctx.fs.mkdir(join(at.cwd, "tests"))
  await writeFile(join(at.cwd, "tests/version.test.ts"), "// the version test\n")
  await prove("A1", "A2")
  const verify = async (...args: string[]) =>
    unwrap(await verifyCmd(at.ctx, args.length > 0 ? args : ["--no-formal"])) as Data
  /** The agent runs what a reply names, and a fresh reviewer passes each round it is handed. */
  const judged = { rounds: 0 }
  const judge = async (reply: Data, during?: () => Promise<void>): Promise<Data> => {
    if (typeof reply.assignment !== "string") throw new Error(JSON.stringify(reply).slice(0, 600))
    judged.rounds++
    const n = Number(reply.iteration)
    const shown = `evidence/it${n}-runtime.txt`
    await at.ctx.fs.mkdir(String(reply.evidence))
    await writeFile(join(String(reply.evidence), `it${n}-runtime.txt`), "exit 0\n")
    const block = pointsBlock(n)
      .replace("observed on the built binary", `observed on the built binary — \`${shown}\``)
      .replace("unknown flag exits 1", `unknown flag exits 1 — \`${shown}\``)
      .replace(
        `### Iteration ${n}\n`,
        `### Iteration ${n}\n\n**Assignment:** ${reply.assignment}\n`,
      )
    const record = String(reply.record_in)
    await writeFile(
      record,
      appendToSection(await at.ctx.fs.readFile(record), "Verification", block),
    )
    await during?.()
    return verify("judge")
  }
  const app = async () => {
    const detail = unwrap(await taskDetail(at.ctx, at.id))
    const view = stageView(detail, "verify")
    if (view === null) throw new Error("No Verify page")
    const row = unwrap(await taskSummary(at.ctx, at.id))
    return {
      state: detail.stops?.verify?.state,
      facts: detail.stops?.verify?.facts?.words,
      moved: detail.stops?.verify?.facts?.moved,
      points: detail.stops?.verify?.proof.map(({ state }) => state),
      line: stopMeta(detail, view, { callsLeft: 0, idle: false }),
      called: homeNeedsYou(row, soon()) || resolveTaskAttention(detail, soon()) !== null,
    }
  }
  /** The person sends the review back with a comment on the page and one on a line of the code. */
  const sendBack = async () => {
    const task = await at.load()
    await putComments(at.ctx, at.id, { doc: "final", comments: [{ quote: "", remark: "Say who" }] })
    const path = join(task.runtimeDir, "comments.json")
    const drafts = JSON.parse(await at.ctx.fs.readFile(path)) as object[]
    const line = { anchor: { file: "src/main.ts", side: "new", line: 1 }, quote: "", created: 1 }
    await writeFile(
      path,
      JSON.stringify([...drafts, { id: "c9", doc: "final", remark: "And this", ...line }]),
    )
    await at.decide("changes")
  }
  /** The agent answers them and draws the page again. */
  const answers = async () => {
    unwrap(await commentsCmd(at.ctx, ["take"]))
    const ids = (await readComments(at.ctx, await at.load())).map(({ id }) => id)
    unwrap(await commentsCmd(at.ctx, ["resolve", ...ids, "--answer", "Done."]))
    await draw(await at.load(), "verify", HTML("Result, again"), Date.now() + 5_000)
  }
  const mode = async () => readVerifyMode(at.ctx, await at.load())
  const page = async () => draw(await at.load(), "verify", HTML("Result"), Date.now() + 5_000)
  return { ...at, judged, edit, prove, verify, judge, app, sendBack, answers, mode, page }
}

/** The small change up to its first final review. */
async function reviewed(options: Parameters<typeof built>[1] = {}) {
  const at = await built("ql/standard", options)
  await at.page()
  const reply = await at.verify()
  expect(reply).toMatchObject({ ok: true, next: "qualitylayer gate open final" })
  expect(reply.unproven).toBeUndefined()
  expect(await at.app()).toMatchObject({
    facts: PROVEN,
    line: "ready for your review",
    called: true,
  })
  return at
}

describe("a small change, proven by its checks", () => {
  test("sent back and only its page redrawn, it comes back proven with no step run again", async () => {
    const at = await reviewed()
    await at.sendBack()
    expect(await at.walk()).toEqual(["plan", "implement", "verify", "verify"])
    await at.answers()
    const reply = await at.verify()
    expect(reply.unproven).toBeUndefined()
    expect(reply.next).toBe("qualitylayer gate open final")
    unwrap(await gateCmd(at.ctx, ["open", "final"]))
    expect(await at.app()).toMatchObject({
      facts: PROVEN,
      line: "ready for your review",
      called: true,
      state: "open",
    })
  })

  test("sent back and its code changed, the agent proves it again before anyone is called", async () => {
    const at = await reviewed()
    await at.sendBack()
    await at.answers()
    await at.edit("export const one = 2")
    const reply = await at.verify()
    expect(reply.unproven).toEqual(["A1", "A2"])
    expect(String(reply.next)).toStartWith("qualitylayer check step A1 --")
    expect(JSON.stringify(reply)).not.toContain("gate open final")
    expect(await at.mode()).toBe("rechecking")
    expect((await gateCmd(at.ctx, ["open", "final"])).ok).toBe(false)
    const during = await at.app()
    expect(during).toMatchObject({ called: false, state: "working" })
    expect(during.line).not.toContain("ready for your review")
    // Every verb names the same move, and none opens the review.
    for (const verb of ["judge", "recheck"]) {
      const again = await at.verify(verb)
      expect(again).toMatchObject({ phase: "verify", unproven: ["A1", "A2"] })
      expect(again.then_do).toBe("qualitylayer verify judge")
    }
    expect((await at.next()).message).toContain("No green check proves A1 and A2 on this code")

    await at.prove("A1")
    expect(await at.verify("judge")).toMatchObject({ phase: "verify", unproven: ["A2"] })
    await at.prove("A2")
    await at.page()
    expect((await at.verify("judge")).phase).toBe("final")
    expect(await at.app()).toMatchObject({
      facts: PROVEN,
      line: "ready for your review",
      called: true,
      state: "open",
    })
  })

  test("code changed under an open review and nobody checks it again: still called, and Approve saves", async () => {
    const at = await reviewed()
    const ready = async () =>
      (await readEvents(at.ctx, await at.load())).filter(({ event }) => event === "verify_ready")
    const before = await ready()
    await at.edit("export const one = 3")
    expect(await at.mode()).toBe("rechecking")
    const app = await at.app()
    expect(app).toMatchObject({ called: true, state: "open", moved: true })
    expect(app.line).toBe("changed since the review")
    expect(await ready()).toHaveLength(before.length)
    expect((await gateCmd(at.ctx, ["open", "final"])).ok).toBe(false)
    await at.decide("approved")
    expect((await at.load()).stage).toBe("shipped")
  })

  test("a step that went red after the review opened withdraws it", async () => {
    const at = await reviewed()
    unwrap(await runStep(at.ctx, await at.load(), "A2", "false"))
    expect(await at.mode()).toBe("rechecking")
    expect((await at.app()).line).toBe("changed since the review")
  })

  test("a point only the person can judge holds nothing back, and stands as theirs", async () => {
    const theirs = `${TASK_PLAN.replace(
      "## Scope",
      "### 3. The wording suits you.\n\nBy you: read the version line.\n\n| Step | Action | Expected |\n|---|---|---|\n| A3 | Read the line | it reads well |\n\n## Scope",
    )}`
    const at = await built("ql/standard", { plan: theirs })
    await at.page()
    const reply = await at.verify()
    expect(reply.unproven).toBeUndefined()
    const { points, line } = await at.app()
    expect(line).toBe("ready for your review")
    expect(points).toEqual(["proven", "proven", "yours"])
  })

  test("the request reads as taken up once the agent has it", async () => {
    const at = await reviewed()
    await at.sendBack()
    const waiting = async () =>
      (await readPendingWakes(at.ctx, await at.load())).map(({ trigger }) => trigger.kind)
    expect(await waiting()).toContain("gate-changes")
    unwrap(await commentsCmd(at.ctx, ["take"]))
    expect(await waiting()).toEqual([])
  })
})

describe("with the independent review off", () => {
  test("the brief is the author's: it opens no review, and `verify judge` does", async () => {
    const at = await built("ql/standard", { review: "off", profile: "full" })
    expect((await at.verify()).ok).toBe(true)
    const author = unwrap(await brief(at.ctx, "verify"))
    expect(author).toMatchObject({ phase: "verify", command: "qualitylayer verify --json" })
    expect(author.then_do).toBe("qualitylayer verify judge")
    const text = `${author.instructions} ${author.instructions_ref ?? ""}`
    const file = /`([^`]+\.md)`/.exec(text)?.[1] ?? ""
    expect(await at.ctx.fs.readFile(file)).toContain("Draw the page")
    expect(await readGate(at.ctx, await at.load())).toBeNull()
    expect((await at.verify("judge")).phase).toBe("final")
  })
})

describe("a change a fresh reviewer judges", () => {
  test.each(["ql/bugfix", "ql/migration-zero-downtime"])(
    "%s: back through its own stages, the pass stands while the code does",
    async (factory) => {
      const at = await built(factory)
      await at.page()
      await at.verify()
      const first = await at.judge(await at.verify("judge"))
      expect(first.phase, JSON.stringify(first).slice(0, 900)).toBe("final")
      expect(await at.app()).toMatchObject({ line: "ready for your review", called: true })

      // Only the page is drawn again: no new reviewer, and the proof of the round before.
      await at.sendBack()
      await at.answers()
      await at.toVerify()
      expect((await at.app()).called).toBe(false)
      await at.verify()
      expect((await at.verify("judge")).phase).toBe("final")
      expect(at.judged.rounds).toBe(1)
      const again = await at.app()
      expect(again.facts).toStartWith("2 of 2 proven")
      expect(again.line).toBe("ready for your review")

      // The code changed: the reviewer rechecks it first.
      await at.sendBack()
      await at.edit("export const one = 4")
      await at.answers()
      await at.toVerify()
      await at.verify()
      const recheck = await at.verify("judge")
      expect(recheck.phase).toBe("verify")
      expect(recheck.assignment).toBeString()
      expect((await at.app()).called).toBe(false)
      expect((await at.judge(recheck)).phase).toBe("final")
      expect((await at.app()).facts).toStartWith("2 of 2 proven")
    },
  )

  test("code changed while the reviewer read it: its pass asks for a recheck, never for the person", async () => {
    const at = await built("ql/bugfix")
    await at.page()
    await at.verify()
    const moved = await at.judge(await at.verify("judge"), () => at.edit("export const one = 5"))
    expect(moved.phase).toBe("verify")
    expect(moved.then_do).toBe("qualitylayer verify recheck")
    expect(String(moved.message)).toContain("changed")
    expect(await at.mode()).toBe("checking")
    expect((await at.app()).called).toBe(false)
    expect(String((await readmeFrontmatter(at.ctx, await at.load())).gate)).not.toBe("final")
    await at.verify()
    const recheck = await at.verify("recheck")
    expect(recheck.assignment).toBeString()
    expect((await at.judge(recheck)).phase).toBe("final")
  })
})
