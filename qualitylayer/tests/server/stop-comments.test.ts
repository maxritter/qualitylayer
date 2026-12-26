import { afterEach, expect, test } from "bun:test"
import { join } from "node:path"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { stageGateHold } from "../../src/core/factory-runtime/stage-hold.ts"
import { type Comment, readComments } from "../../src/core/gate/comments.ts"
import {
  ensureFinalReview,
  open,
  readGate,
  record,
  saveDecision,
  settle,
} from "../../src/core/gate/gate.ts"
import { recordBuildStart, recordSliceCommit } from "../../src/core/git/build-start.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { readPendingWakes } from "../../src/core/run/pending-wake.ts"
import { pullRequestNote } from "../../src/core/ship/pr-notes.ts"
import { readStopPage } from "../../src/core/stop/page.ts"
import { advance } from "../../src/core/task/machine.ts"
import { appendEvent, loadTask, patchReadme, registerProject } from "../../src/core/task/store.ts"
import { type Result, realCtx } from "../../src/ctx.ts"
import { postBuildComment, putComments } from "../../src/server/api-comments.ts"
import { taskDetail } from "../../src/server/api-detail.ts"
import { postGate } from "../../src/server/api-gates.ts"
import { postArtifactComment } from "../../src/server/artifacts.ts"
import { createHandler } from "../../src/server/serve.ts"
import { decideStageGate } from "../../src/server/stage-decisions.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { type FixtureApi, sendComments } from "../release/page-feedback.ts"

let repo: TmpRepo
afterEach(() => repo?.cleanup())
function value<T>(res: Result<T>): T {
  if (!res.ok) throw new Error(res.error.message)
  return res.data
}

async function fixture(factory: string, stop: string) {
  repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = value(await resolveRepo(ctx))
  await registerProject(ctx, ref)
  const { task: slug } = value(
    await startTaskCmd(ctx, ["Round trip", "--factory", `ql/${factory}`, "--app"]),
  ) as { task: string }
  const id = `${ref.id}~${slug}`
  const load = async () => {
    const task = await loadTask(ctx, ref, slug)
    if (!task) throw new Error("Missing task")
    return task
  }
  const task = await load()
  const run = async () => {
    const pin = await readTaskFactoryRun(ctx, task.runtimeDir)
    if (!pin) throw new Error("Missing run")
    return pin
  }
  const plan = join(task.dir, "01-plan.md")
  await Bun.write(plan, replaceBody(await ctx.fs.readFile(plan), TASK_PLAN))
  await Bun.write(join(task.dir, "agents/01-plan.md"), TASK_PLAN_AGENTS)
  await patchReadme(ctx, task, { base: await repo.git(["rev-parse", "HEAD"]) })
  const file = `artifacts/page-${stop}${stop === "findings" ? "/index.html" : ".html"}`
  const draw = async (words: string) =>
    Bun.write(join(task.dir, file), `<main><h1>${words}</h1></main>`)
  await draw("Limits")
  const complete = async () => {
    const pin = await run()
    const active = pin.attempts.at(-1)
    if (!active) throw new Error("Missing stage")
    const { attemptId, surface } = active
    const fact =
      surface === "checks" ? "suite.passed" : surface === "reviews" ? "reviews.clear" : undefined
    const result = await advance(ctx, await load(), {
      expectedRevision: pin.revision,
      inputId: `finish:${attemptId}`,
      event: { type: "stage.completed", attemptId, ...(fact ? { fact } : {}) },
    })
    if (!result.ok) throw new Error(result.message)
    return result.run
  }
  if (factory === "standard" && stop === "verify") {
    value(await open(ctx, await load(), "01-plan.md"))
    value(await record(ctx, await load(), "approved", { by: "cockpit", force: true }))
    expect((await load()).stage).toBe("implement")
  }
  for (let n = 0; (await run()).executingStageId !== stop; n++) {
    if (n > 10) throw new Error(`Missing stop ${stop}`)
    const pin = await complete()
    const attempt = pin.attempts.at(-1)
    const gate = attempt?.gates.find((g) => g.state === "pending")
    if (attempt && gate && pin.status === "waiting-human") {
      const res = await advance(ctx, await load(), {
        expectedRevision: pin.revision,
        inputId: `pass:${attempt.attemptId}`,
        event: {
          type: "gate.decided",
          decision: "approved",
          decidedBy: "app",
          gateKey: {
            runId: pin.runId,
            attemptId: attempt.attemptId,
            gateId: gate.gateId,
            revisionDigest: gate.revisionDigest,
            candidateDigest: null,
          },
        },
      })
      if (!res.ok) throw new Error(res.message)
    }
  }
  if (stop === "plan") value(await open(ctx, await load(), "01-plan.md"))
  else {
    await recordBuildStart(ctx, await load())
    await Bun.write(join(repo.repo, "src/main.ts"), "export function total() { return 7 }\n")
    await repo.git(["add", "src/main.ts"])
    await repo.git(["commit", "-qm", "step"])
    await recordSliceCommit(ctx, await load(), await repo.git(["rev-parse", "HEAD"]))
    if (stop === "verify") {
      await appendEvent(ctx, await load(), { event: "verify_result", passed: true, iteration: 1 })
      expect((await ensureFinalReview(ctx, await load()))?.decision).toBe("pending")
    } else await complete()
  }
  const cli = async (...args: string[]) => {
    const result = await repo.run([...args, "--task", slug])
    if (result.code !== 0)
      throw new Error(`${args.join(" ")} ${result.stdout.slice(0, 1200)}${result.stderr}`)
    return result.json
  }
  const own = stageGateHold(await run())
  const gate = await readGate(ctx, task)
  const pin = await run()
  /** As the App decides: with the page on the screen, the current one unless another is given. */
  const decide = async (approve = false, seen?: string) => {
    const pageDigest = seen ?? (await readStopPage(ctx, task, stop))?.digest ?? null
    if (!own)
      return postGate(ctx, id, {
        gateId: gate?.id,
        decision: approve ? "approved" : "changes",
        pageDigest,
        force: true,
      })
    return decideStageGate(ctx, await load(), {
      expectedRevision: pin.revision,
      inputId: "decision",
      pageDigest,
      wake: true,
      decidedBy: "app",
      decision: approve ? "approved" : "changes-requested",
      gateKey: {
        runId: pin.runId,
        attemptId: own.attempt.attemptId,
        gateId: own.gate.gateId,
        revisionDigest: own.gate.revisionDigest,
        candidateDigest: null,
      },
    })
  }
  const token = "test-round"
  const handler = signedIn(createHandler(admitted(ctx), { port: 41976, token }, new Hub()), token)
  const origin = "http://127.0.0.1:41976"
  const api: FixtureApi = (path, init) =>
    handler(
      new Request(origin + path, {
        ...init,
        headers: {
          host: "127.0.0.1:41976",
          origin,
          "x-qualitylayer-token": token,
          "content-type": "application/json",
        },
      }),
    )
  return { ctx, task, id, load, run, cli, decide, file, draw, api, own }
}

const spot = { x: 2, y: 4, section: "Limits", target: { id: "total", text: "Seven" } }
async function drafts(at: Awaited<ReturnType<typeof fixture>>, stop: string) {
  const { ctx, task, id, own, file, api } = at
  const doc = own ? `stage:${stop}` : stop === "plan" ? "01-plan.md" : "03-verify.md"
  const saved = value(
    await putComments(ctx, id, {
      doc,
      comments: [{ remark: "Explain overflow", quote: "Upper bound" }],
    }),
  )
  if (stop === "verify" || stop === "findings") {
    await sendComments(api, id, saved.comments, file, spot, "Explain rounding")
  } else
    value(await postArtifactComment(ctx, "task", id, file, { spot, remark: "Explain rounding" }))
  value(
    await postBuildComment(ctx, id, {
      kind: "diff",
      id: "other.ts",
      line: 12,
      hold: true,
      remark: "Handle zero",
    }),
  )
  return readComments(ctx, task)
}

function checkOnce(payload: unknown, comments: Comment[]) {
  const text = JSON.stringify(payload)
  for (const c of comments) {
    expect(text.split(c.id).length - 1, `${c.id} in ${text.slice(0, 650)}`).toBe(1)
    expect(text).toContain(c.remark)
    expect(text).toContain(c.build?.id || c.anchor?.file || c.quote)
  }
}

test.each([
  ["standard", "plan", "plan"],
  ["standard", "verify", "verify"],
  ["bugfix", "reproduce", "reproduce"],
  ["bugfix", "verify", "fix"],
  ["pr-review-triage", "findings", "findings"],
])("%s %s sends one round to %s", async (factory, stop, target) => {
  const at = await fixture(factory, stop)
  const { ctx, id, task, cli } = at
  const comments = await drafts(at, stop)
  expect(comments.length).toBe(stop === "verify" || stop === "findings" ? 4 : 3)
  expect(comments.every((c) => !c.delivered)).toBe(true)
  expect((await cli("comments", "take")).comments).toEqual([])
  if (stop === "plan")
    expect(
      (await readPendingWakes(ctx, task)).some((w) => w.trigger.kind === "feedback-batch"),
    ).toBe(true)
  else expect(JSON.stringify(await cli("next"))).not.toContain("Explain rounding")
  const previous = await readStopPage(ctx, task, stop)
  await at.draw("Redrawn limits")
  if (at.own) {
    expect(previous?.digest).toBeTruthy()
    expect(await at.decide(true, previous?.digest)).toMatchObject({
      ok: false,
      code: "conflict",
    })
    expect((await readComments(ctx, task)).some((c) => c.delivered)).toBe(false)
    expect((await cli("comments", "list")).comments).toEqual([])
  }
  // The comments were made on the version before the redraw: they go back all the same.
  const back = () => at.decide(false, previous?.digest)
  const replies = await Promise.all([back(), back()])
  expect(replies.some((reply) => reply.ok)).toBe(true)
  expect((await at.run()).executingStageId).toBe(target)
  const detail = value(await taskDetail(ctx, id))
  expect(detail.comments).toHaveLength(comments.length)
  expect(new Set(detail.comments.map((c) => c.round?.id)).size).toBe(1)
  for (const c of comments)
    expect(detail.comments.find((row) => row.id === c.id)?.delivered).toBe(true)
  for (const args of [
    ["next"],
    ["brief"],
    ["gate", "wait", "--wait-seconds", "1"],
    ["comments", "take"],
  ])
    checkOnce(await cli(...args), comments)
  const page = comments.find((c) => c.spot)
  if (!page) throw new Error("Missing pin")
  await cli("comments", "resolve", page.id, "--answer", "Rounded up")
  expect(value(await taskDetail(ctx, id)).comments.find((c) => c.id === page.id)).toMatchObject({
    spot,
    answer: "Rounded up",
  })
  expect(JSON.stringify(await cli("next"))).not.toContain(page.id)
  expect(JSON.stringify(await cli("comments", "list"))).not.toContain(page.id)
  await cli("comments", "resolve", "all", "--answer", "Done")
  expect((await cli("comments", "take")).comments).toEqual([])
})

test("replaying a cut-off settle releases only the captured drafts, even after an answer", async () => {
  const at = await fixture("bugfix", "verify")
  const { ctx, task, id } = at
  const comments = await drafts(at, "verify")
  const saved = await at.load()
  const file = join(task.runtimeDir, "comments.json")
  const before = await ctx.fs.readFile(file)
  value(await saveDecision(ctx, saved, "changes", { by: "cockpit", remark: "One more thing" }))
  const gate = await readGate(ctx, task)
  if (!gate) throw new Error("Missing decision")
  await ctx.fs.writeFile(file, before)
  const settled = value(await settle(ctx, saved, gate, { app: true }))
  if (settled.decision !== "changes") throw new Error("Not sent back")
  expect(settled.comments).toHaveLength(comments.length + 1)
  const ids = settled.comments.map((c) => c.id)
  expect(ids).toEqual(expect.arrayContaining(comments.map((c) => c.id)))
  await at.cli("comments", "resolve", "all", "--answer", "Handled")
  value(await putComments(ctx, id, { doc: "final", comments: [{ remark: "Next round" }] }))
  const again = value(await settle(ctx, await at.load(), gate, { app: true }))
  expect(again).toMatchObject({ comments: [] })
  const records = await readComments(ctx, task)
  expect(records).toHaveLength(ids.length + 1)
  expect(records.at(-1)?.delivered).not.toBe(true)
})

test.each([
  ["standard", "plan"],
  ["standard", "verify"],
  ["bugfix", "reproduce"],
  ["pr-review-triage", "findings"],
])("%s %s approves with notes on the original marks", async (factory, stop) => {
  const at = await fixture(factory, stop)
  const comments = await drafts(at, stop)
  expect(await at.decide(true)).toMatchObject({ ok: true })
  const records = await readComments(at.ctx, at.task)
  expect(records).toHaveLength(comments.length)
  for (const c of comments)
    expect(records.find((r) => r.id === c.id)).toMatchObject({
      ...c,
      delivered: true,
      round: { decision: "approved" },
    })
  // At the final approval what stands on lines of the code is the pull request's, never work.
  const final = stop === "verify"
  const onCode = (c: Comment) => final && (c.anchor ?? c.build) !== undefined
  const forAgent = comments.filter((c) => !onCode(c))
  expect(forAgent.length).toBe(final ? comments.length - 2 : comments.length)
  expect(records.filter(pullRequestNote).map((c) => c.id)).toEqual(
    expect.arrayContaining(comments.filter(onCode).map((c) => c.id)),
  )
  const heard = (payload: unknown) => {
    checkOnce(payload, forAgent)
    for (const c of comments.filter(onCode)) expect(JSON.stringify(payload)).not.toContain(c.id)
  }
  heard(await at.cli("gate", "wait", "--wait-seconds", "1"))
  heard(await at.cli("comments", "take"))
  // Answering everything the agent has leaves the notes open for the pull request.
  if (final) {
    await at.cli("comments", "resolve", "all", "--answer", "Noted")
    expect((await readComments(at.ctx, at.task)).filter(pullRequestNote)).toHaveLength(2)
  }
  if (!at.own) {
    const gate = await readGate(at.ctx, at.task)
    if (!gate) throw new Error("Missing approval")
    const outcome = value(await settle(at.ctx, await at.load(), gate, { app: true }))
    expect(outcome.decision).toBe("approved")
    if (!final) checkOnce(outcome, comments)
  }
})

test("the planner gets a page comment at once, and the same open ID goes with a chat decision", async () => {
  const at = await fixture("standard", "plan")
  const { ctx, task, file, id, cli } = at
  const { comment } = value(
    await postArtifactComment(ctx, "task", id, file, { spot, remark: "Use the lower limit" }),
  )
  checkOnce(await cli("next"), [comment])
  checkOnce(await cli("gate", "wait", "--wait-seconds", "1"), [comment])
  expect((await readGate(ctx, task))?.decision).toBe("pending")
  const sent = await cli("gate", "decide", "changes")
  expect(sent.decision).toBe("changes")
  checkOnce(await cli("comments", "take"), [comment])
})
