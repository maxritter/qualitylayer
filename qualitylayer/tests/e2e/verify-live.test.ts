// Verify's list through the real binary: a judge's `verdict` calls fill the checklist the server
// returns, a point only the person can confirm never fails a round, and an attestation after a
// passed round does not run checking again.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { buildHelpers } from "../helpers/buildSuite.ts"
import { approveInCockpit, type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { fillVerify, type ScriptedAgentOptions, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { carryOn, ladder } from "../helpers/walkedRepo.ts"

let repo: TmpRepo
let cockpit: Cockpit | null = null

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  repo?.cleanup()
})

// The scripted walks the tests start from, each paid for once and restored as a copy: `plain` is
// an ordinary task, `unchecked` one whose Independent review is switched off.
const plain = ladder({ rungs: ["implement", "verify"] })
const unchecked = ladder({
  rungs: ["final"],
  setup: (fresh) =>
    Bun.write(
      join(fresh.home, ".qualitylayer/config.json"),
      JSON.stringify({ independentReview: { enabled: false }, secondOpinion: { enabled: false } }),
    ).then(() => undefined),
})

/** The task as the scripted agent left it at Verify's stop, in a repository of this test's own. */
async function atVerify() {
  const walked = await plain.at("verify")
  repo = walked.repo
  return walked.trace
}

/** The task whose judge left a point only the person can confirm, with the final gate open and left. */
async function atTheFinalGateLeft() {
  const walked = await plain.derive("final-gate-left", "verify", {
    build: true,
    onlyYou: true,
    gate: (target) => (target === "final" ? "leave" : "approve"),
  })
  repo = walked.repo
  return walked.trace
}

/** The task carried on from Verify's stop with `options`: the judge's verdicts among them. */
async function fromVerify(options: ScriptedAgentOptions) {
  const trace = await atVerify()
  return carryOn(repo, trace, { build: true, ...options })
}

type Row = {
  id: string
  label: string
  state: string
  who?: string
  text?: string
  carried?: boolean
}
type Detail = {
  id: string
  stage: string
  changesRequested?: { notes: { id: string }[] } | null
  checklist: {
    groups: { id: string; rows: Row[] }[]
    total: number
    passed: number
    failed: number
    user: Row[]
    agents?: number
    recheck?: { rerun: string[]; carried: string[]; files: string[] }
  } | null
  items?: {
    id: string
    kind: string
    step: string
    state: string
    blocking: boolean
    what: string
    why?: string
    details?: string
  }[]
  verifyMode?: string | null
}

async function detail(server: Cockpit): Promise<Detail> {
  const listed = (await server.json("/api/tasks")).tasks as { id: string }[]
  const id = encodeURIComponent(listed[0]?.id ?? "")
  return (await server.json(`/api/tasks/${id}`)).task as Detail
}

const rows = (d: Detail) =>
  Object.fromEntries((d.checklist?.groups ?? []).flatMap((g) => g.rows).map((r) => [r.id, r]))

/** Read the event stream until an event of `type` arrives, or fail after `ms`. */
async function eventOf(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  type: string,
  ms = 8_000,
): Promise<void> {
  const decoder = new TextDecoder()
  const until = Date.now() + ms
  let seen = ""
  while (Date.now() < until) {
    const chunk = await Promise.race([
      reader.read(),
      Bun.sleep(Math.max(1, until - Date.now())).then(() => null),
    ])
    if (chunk === null || chunk.done) break
    seen += decoder.decode(chunk.value)
    if (seen.includes(`"type":"${type}"`)) return
  }
  throw new Error(`no ${type} event on the stream; saw: ${seen.slice(0, 200)}`)
}

describe("the live checklist", () => {
  // The Verify file no longer carries a "checked without a judge" disclosure of its own: the
  // Verify page says so on the Independent review line (the next test). What this guards is that the
  // document the person approves is the one that ships, whatever the gate or the agent did to it.
  test("with Independent review off, the Verify file is approved as the agent wrote it and unchanged after approval", async () => {
    const walking = performance.now()
    const walked = await unchecked.at("final")
    console.log(
      `verify-live: the scripted walk to the final approval took ${Math.round(performance.now() - walking)} ms`,
    )
    repo = walked.repo
    const trace = walked.trace
    const path = String(trace.final.json.description_file)
    await fillVerify(trace.final.json)
    const agentText = await Bun.file(path).text()
    const opened = await repo.run(["gate", "open", "final"])
    expect(opened.json.ok).toBe(true)
    const opening = await Bun.file(path).text()
    expect(opening).toContain("The CLI could not say which build runs")
    await repo.run(["gate", "open", "final"])
    expect(await Bun.file(path).text()).toBe(opening)
    // An agent's rewrite of the document is what the gate hashes when it opens again: nothing of
    // QualityLayer's is added to it, so the approval is of the text the agent wrote.
    await Bun.write(path, agentText)
    expect((await repo.run(["gate", "open", "final"])).json.ok).toBe(true)
    const beforeApproval = await Bun.file(path).text()
    expect(beforeApproval).toBe(agentText)
    expect((await approveInCockpit(repo, { slug: trace.taskSlug })).status).toBe(200)
    expect((await repo.run(["gate", "open", "final"])).json.ok).toBe(false)
    // Only QualityLayer's own ship line moved with the approval; every other word is as it was.
    const withoutShip = (text: string) =>
      text.replace(
        /<!-- ql:ship -->[\s\S]*?<!-- \/ql:ship -->/,
        "<!-- ql:ship -->\n<!-- /ql:ship -->",
      )
    expect(withoutShip(await Bun.file(path).text())).toBe(withoutShip(beforeApproval))
    const closed = await repo.run(["ship", "--task", trace.taskSlug])
    expect(closed.json.phase).toBe("ship")
    expect(closed.json.done).toBe(true)
    // The pull request's body is the Verify file's export: the approved text.
    expect(String(closed.json.description)).toBe(
      await Bun.file(String(closed.json.description_file)).text(),
    )
    expect(String(closed.json.description)).toContain("The CLI could not say which build runs")
    expect(trace.steps.some((step) => step.result.json.assignment !== undefined)).toBe(false)
  })
  test("Independent review off reaches the final approval with the checks recorded, without assigning a judge or approving the final gate", async () => {
    // The configuration is written through the public file shape in the isolated HOME.
    const walked = await unchecked.at("final")
    repo = walked.repo
    const trace = walked.trace
    expect(trace.final.json.phase).toBe("final")
    expect(trace.final.json.independent_review).toBe("off")
    expect(trace.steps.some((s) => s.result.json.assignment !== undefined)).toBe(false)
    const folder = taskFolder(repo.repo, trace.taskSlug)
    // The Verify page says on the Independent review line that no judge ran.
    expect(await Bun.file(join(folder, "03-verify.md")).text()).toContain(
      "Independent review · Not run · off in Settings",
    )
    // The final gate is open: outside the App the agent waits for the person with `gate wait`.
    expect(trace.final.json.then_do).toBe("qualitylayer gate wait")
    expect(trace.final.json.wait).toBe("qualitylayer gate wait")
  })
  test("a judge's verdict calls fill the list step by step, and the server streams the change", async () => {
    const trace = await atVerify()
    // Follow the final source/check mode that the current admission selected.
    const assigned = await buildHelpers(() => repo).assignJudge()
    const assignment = String(assigned.assignment)
    expect(assignment).not.toBe("undefined")
    cockpit = await startCockpit(repo)

    // An assignment is queued until the judge reports actual work.
    const queued = await detail(cockpit)
    expect(rows(queued)["done:1"]?.state).toBe("waiting")
    expect(rows(queued)["done:2"]?.state).toBe("waiting")
    const judges = (assigned.helpers ?? [assigned.helper]) as { id?: string }[]
    const judge = judges[0]?.id
    if (judge === undefined) throw new Error("no assigned judge helper")
    expect(
      (await repo.run(["progress", "checking the first point", "--agent", judge])).json.ok,
    ).toBe(true)

    // Before any verdict: every check is listed; the reporting judge is on the first one.
    const before = await detail(cockpit)
    expect(before.stage).toBe("verify")
    expect(rows(before)["done:1"]).toMatchObject({ state: "running", who: "Checking" })
    expect(rows(before)["done:2"]?.state).toBe("waiting")
    expect(rows(before).review?.state).toBe("waiting")
    const passedBefore = before.checklist?.passed ?? 0

    // The page is told when a verdict lands: the stream carries a task-changed event for it.
    const stream = await cockpit.api("/stream")
    const reader = (stream.body as ReadableStream<Uint8Array>).getReader()
    await eventOf(reader, "hello")

    const evidence = join(taskFolder(repo.repo, trace.taskSlug), "evidence")
    await Bun.write(join(evidence, "it1-s1.txt"), "ran --version: 1.0.0\n")
    // Point 1 is proved through its acceptance step A1: the step's verdict passes the point.
    const said = await repo.run([
      "verdict",
      assignment,
      "acceptance",
      "A1",
      "pass",
      "prints the package version",
      "--evidence",
      "evidence/it1-s1.txt",
    ])
    expect(said.json.ok).toBe(true)
    await eventOf(reader, "task-changed")
    await reader.cancel()
    const one = await detail(cockpit)
    expect(rows(one)["done:1"]).toMatchObject({
      state: "passed",
      text: "A1: prints the package version",
    })
    // The same count, with the numbers in the failure: it was off by one on a Windows attempt and the
    // licensed assertion names no values.
    if (one.checklist?.passed !== passedBefore + 1)
      throw new Error(
        `the list counts ${one.checklist?.passed} passed after one verdict, expected ${passedBefore + 1}; rows: ${JSON.stringify(rows(one))}`,
      )
    expect(one.checklist?.passed).toBe(passedBefore + 1)

    const failed = await repo.run([
      "verdict",
      assignment,
      "done:2",
      "fail",
      "the help text omits the flag",
    ])
    expect(failed.json.ok).toBe(true)
    const two = await detail(cockpit)
    expect(rows(two)["done:2"]).toMatchObject({ state: "failed" })
    expect(two.checklist?.failed).toBe(1)

    // A verdict for an assignment that is not the current one is refused.
    const wrong = await repo.run(["verdict", "not-the-assignment", "review", "pass", "fine"])
    expect(wrong.json.ok).toBe(false)
  }, 180_000)
})

describe("an unresolved environment blocker", () => {
  test("an environment blocker keeps the task at Verify with the failed check and one question for the person", async () => {
    const trace = await fromVerify({
      verify: [false],
      environmentBlocker: "the fixture service is unreachable",
    })
    // Review opens only when every point passes: Verify ends at its exit, with no mid-build stop.
    expect(trace.final.json.phase).toBe("verify")
    expect(trace.phases).not.toContain("final")
    expect(trace.phases).not.toContain("capped")
    const exit = trace.final.json.exit as {
      reason: string
      rounds: { done: number }
      open: { text: string }[]
    }
    expect(exit).toMatchObject({ reason: "environment", rounds: { done: 0 } })
    // What stays open is named once, with the failed check.
    expect(
      exit.open.filter(({ text }) => text.includes("the fixture service is unreachable")),
    ).toHaveLength(1)
    const question = trace.final.json.question as { choices: { label: string }[] }
    expect(question.choices.map((choice) => choice.label)).toContain("Change the agreed result")
    // `next` reads the same place until the person answers: Verify, asking.
    const again = await repo.run(["next"])
    expect(again.json).toMatchObject({ step: "verify", mode: "asked" })
    cockpit = await startCockpit(repo)
    expect((await detail(cockpit)).stage).toBe("verify")
  }, 240_000)
})

describe("a point only the person can confirm", () => {
  test("never fails the round; it remains nonblocking evidence, and a genuine attestation does not rerun checking", async () => {
    const trace = await fromVerify({ onlyYou: true, stopAt: "final" })
    // The round passed with a [USER] line: the review is the person's, no second judge was assigned.
    expect(trace.final.json.phase).toBe("final")
    expect(trace.phases.filter((p) => p === "capped")).toHaveLength(0)
    cockpit = await startCockpit(repo)
    const review = await detail(cockpit)
    expect(review.stage).toBe("verify")
    const confirm = review.items?.find((i) => i.kind === "confirm")
    expect(confirm).toMatchObject({ id: "verify:confirm:done:1", blocking: false, state: "open" })
    expect(review.checklist?.failed).toBe(0)
    expect(review.checklist?.user.map((r) => r.id)).toEqual(["done:1"])

    // The agent records what the person said: outside the build log, so nothing is judged again.
    // What the test guards: the attestation writes nothing of its own into the build's record.
    const log = join(taskFolder(repo.repo, trace.taskSlug), "agents", "02-implement.md")
    const before = await Bun.file(log).text()
    const attested = await repo.run(["attest", "done", "1", "Max made the live call: 7 days"])
    expect(attested.json.ok).toBe(true)
    expect(await Bun.file(log).text()).toBe(before)
    const after = await detail(cockpit)
    expect(after.stage).toBe("verify")
    expect(after.items?.find((i) => i.kind === "confirm")).toMatchObject({ state: "settled" })
    const again = await repo.run(["next"])
    expect(again.json).toMatchObject({ step: "verify", mode: "yours" })
  }, 180_000)
})

describe("a human-only outcome in the final chat handoff", () => {
  test("asks for one approval and keeps the unchecked outcome unconfirmed after approval", async () => {
    await atTheFinalGateLeft()
    const opened = await repo.run(["gate", "open", "final"])
    const review = opened.json.chat_review as { item?: string; question: string }[]
    expect(review).toHaveLength(1)
    expect(review[0]?.question).toBe("Approve the change?")
    expect(review[0]?.item).toBeUndefined()
    expect((await approveInCockpit(repo)).status).toBe(200)
    cockpit = await startCockpit(repo)
    const shipped = await detail(cockpit)
    expect(shipped.stage).toBe("shipped")
    expect(shipped.checklist?.user.map((row) => row.id)).toEqual(["done:1"])
    expect(shipped.items?.find((item) => item.id === "verify:confirm:done:1")?.state).not.toBe(
      "settled",
    )
    const attestations = await Array.fromAsync(
      new Bun.Glob("projects/*/tasks/*/attestations.json").scan({
        cwd: join(repo.home, ".qualitylayer"),
      }),
    )
    expect(attestations).toEqual([])
  }, 180_000)
})

describe("a failed check being fixed", () => {
  test("the task stays in Verify while it is fixed, and the App gets the checklist with what the fix will check again", async () => {
    await fromVerify({ verify: [false], stopAt: "fix" })
    cockpit = await startCockpit(repo)
    const fixing = await detail(cockpit)
    expect(fixing.stage).toBe("verify")
    expect(fixing.verifyMode).toBe("fixing")
    expect(fixing.checklist?.failed).toBeGreaterThanOrEqual(1)
    expect(rows(fixing)["dod:T2"]).toMatchObject({ state: "failed" })
    // The sidebar reads the list, not the task page: the flag is in each row there too.
    const listed = (await cockpit.json("/api/tasks")).tasks as {
      id: string
      stage: string
      verifyMode?: string | null
    }[]
    expect(listed.find((t) => t.id === fixing.id)).toMatchObject({
      stage: "verify",
      verifyMode: "fixing",
    })
    // And the checklist says how many agents checked, for "2 agents that did not write the code".
    expect(fixing.checklist?.agents).toBeGreaterThanOrEqual(1)
  }, 180_000)

  test("a build that never reached a judge has no Verify list and no Verify mode", async () => {
    repo = (await plain.at("implement")).repo
    cockpit = await startCockpit(repo)
    const building = await detail(cockpit)
    expect(building.checklist ?? null).toBeNull()
    expect(building.verifyMode ?? null).toBeNull()
  }, 180_000)
})

describe("Explicit feedback in words", () => {
  test("explicit feedback preserves the person's words for a separate genuine attestation", async () => {
    const trace = await atTheFinalGateLeft()
    cockpit = await startCockpit(repo)
    const listed = (await cockpit.json("/api/tasks")).tasks as { id: string }[]
    const id = encodeURIComponent(listed[0]?.id ?? "")
    await cockpit.api(`/api/tasks/${id}/comments`, {
      method: "PUT",
      body: JSON.stringify({
        doc: "final",
        comments: [
          {
            item: "verify:confirm:done:1",
            kind: "record",
            quote: "the live call",
            remark: "I called it, 7 days left",
          },
        ],
      }),
    })
    const sent = await cockpit.api(`/api/tasks/${id}/gate`, {
      method: "POST",
      body: JSON.stringify({ decision: "changes" }),
    })
    expect(((await sent.json()) as { decision: string }).decision).toBe("changes")

    const briefed = await repo.run(["brief", "verify"])
    expect(briefed.json.ok).toBe(true)
    const commentId = (await detail(cockpit)).changesRequested?.notes[0]?.id ?? ""
    expect(commentId).not.toBe("")
    const [commentsFile] = await Array.fromAsync(
      new Bun.Glob("projects/*/tasks/*/comments.json").scan({
        cwd: join(repo.home, ".qualitylayer"),
      }),
    )
    const storedComments = (await Bun.file(
      join(repo.home, ".qualitylayer", commentsFile ?? ""),
    ).json()) as { id: string; remark: string }[]
    expect(storedComments.find((c) => c.id === commentId)?.remark).toContain(
      "I called it, 7 days left",
    )

    // What the test guards: the attestation writes nothing of its own into the build's record.
    const log = join(taskFolder(repo.repo, trace.taskSlug), "agents", "02-implement.md")
    const before = await Bun.file(log).text()
    const attested = await repo.run(["attest", "done", "1", "I called it, 7 days left"])
    expect(attested.json.ok).toBe(true)
    expect(await Bun.file(log).text()).toBe(before)
    const after = await detail(cockpit)
    expect(after.items?.find((i) => i.kind === "confirm")).toMatchObject({ state: "settled" })

    // Nothing in the answers changes the code: the final review reopens without a new checking
    // round (no assignment, no judge).
    const projects = join(repo.home, ".qualitylayer", "projects")
    const [project] = await Array.fromAsync(
      new Bun.Glob("*").scan({ cwd: projects, onlyFiles: false }),
    )
    const verification = join(projects, project ?? "", "tasks", trace.taskSlug, "verification.json")
    const judgedBefore = await Bun.file(verification).text()
    // Reading the next move does not reopen the gate or start another checking round.
    await repo.run(["comments", "resolve", commentId, "--answer", "recorded"])
    const next = await repo.run(["next"])
    expect(next.json.step).toBe("verify")
    expect(next.json.comments).toBeUndefined()
    expect(next.json.helper).toBeUndefined()
    expect(next.json.assignment).toBeUndefined()
    expect(await Bun.file(verification).text()).toBe(judgedBefore)
    // Recheck is the explicit write: the recorded pass stands because no code changed.
    const reopened = await repo.run(["verify", "recheck"])
    expect(reopened.json).toMatchObject({ ok: true, phase: "final" })
    const reopenedGate = await repo.run(["gate", "open", "final"])
    expect(reopenedGate.json).toMatchObject({ ok: true })
    // Opening it again made no assignment: the judge's record is the one from before.
    expect(await Bun.file(verification).text()).toBe(judgedBefore)
    expect(reopened.json.helper).toBeUndefined()
    expect(reopened.json.assignment).toBeUndefined()
  }, 180_000)
})
