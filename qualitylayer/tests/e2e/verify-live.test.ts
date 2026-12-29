// Verify's list through the real binary: a judge's `verdict` calls fill the checklist the server
// returns, and a point only the person can confirm stays unconfirmed after the approval.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { buildHelpers } from "../helpers/buildSuite.ts"
import { approveInCockpit, type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder } from "../helpers/walkedRepo.ts"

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

// The scripted walk the tests start from, paid for once and restored as a copy.
const plain = ladder({ rungs: ["implement", "verify"] })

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
  stops?: Record<
    string,
    {
      proof: unknown[]
      facts: { points: unknown; notRun: { name: string; why?: string }[] } | null
    }
  >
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
  test("a judge's verdict calls fill the list step by step, and no finding is lost on the way", async () => {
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
    // The agent's own passes are no result: nothing says "0 of 2 proven" before the reviewer ruled.
    expect(before.stops?.verify?.proof).toEqual([])
    expect(before.stops?.verify?.facts?.points ?? null).toBeNull()
    const passedBefore = before.checklist?.passed ?? 0

    // The page is told when a verdict lands: the stream carries a task-changed event for it.
    const stream = await cockpit.api("/stream")
    const reader = (stream.body as ReadableStream<Uint8Array>).getReader()
    await eventOf(reader, "hello")

    const evidence = join(taskFolder(repo.repo, trace.taskSlug), "evidence")
    await Bun.write(join(evidence, "it1-s1.png"), "ran --version: 1.0.0\n")
    // Point 1 is proved through its acceptance step A1: the step's verdict passes the point.
    const said = await repo.run([
      "verdict",
      assignment,
      "acceptance",
      "A1",
      "pass",
      "prints the package version",
      "--evidence",
      "evidence/it1-s1.png",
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

    // A finding whose line was refused holds the record until it is recorded again or withdrawn.
    const say = (...words: string[]) => repo.run(["verdict", assignment, ...words])
    const finish = () => repo.run(["verdict", "finish", assignment])
    expect((await say("done:2", "pass", "the help text names the flag")).json.ok).toBe(true)
    expect((await say("review", "pass", "docs: no doc impact")).json.ok).toBe(true)
    expect((await say("finding 1", "fail", "an empty file crashes it")).json.ok).toBe(false)
    expect((await say("review", "[FAIL] a second run loses rows")).json.ok).toBe(false)
    const held = JSON.stringify((await finish()).json)
    expect(held).toContain("an empty file crashes it")
    expect(held).toContain("a second run loses rows")
    await say("review", "note", "an empty file crashes it")
    expect(JSON.stringify((await finish()).json)).not.toContain("an empty file crashes it")
    await say("acceptance", "A2", "fail", "the flag prints nothing")
    await say("review", "fail", "a second run loses rows")
    expect((await finish()).json).toMatchObject({ ok: true, result: "fail" })
    await repo.run(["progress", "done", "--agent", judge])
    await say("review", "fail", "rows are written twice")
    // Sent after the record was written: the record is not read before it holds them.
    const early = JSON.stringify((await repo.run(["verify", "judge"])).json)
    expect(early).toContain(`verdict finish ${assignment}`)
    expect((await finish()).json).toMatchObject({ ok: true, result: "fail" })

    // Its fix is there before the agent reads the record: one recheck counts it and asks a fresh judge.
    const built = join(repo.repo, "src/main.ts")
    await Bun.write(built, `${await Bun.file(built).text()}// keeps its rows\n`)
    const again = (await repo.run(["verify", "recheck"])).json
    expect(again.assignment).toBeString()
    expect(again.assignment).not.toBe(assignment)

    // The picture's link leads there from the file it stands in.
    const record = join(taskFolder(repo.repo, trace.taskSlug), "agents/03-verify.md")
    const text = await Bun.file(record).text()
    expect(text).toContain("](../evidence/it1-s1.png)")
    // A security review that was skipped is one check that did not run, with its reason.
    await repo.run(["task", "override", "+security"])
    const skipped = "**Result:** unverified\n\n**Not checked:** No session was free."
    await Bun.write(
      record,
      text.replace("## Security\n", `## Security\n\n### Security\n\n${skipped}\n`),
    )
    const { facts, proof } = (await detail(cockpit)).stops?.verify ?? {}
    expect(proof).not.toEqual([])
    expect(facts?.notRun.filter(({ name }) => name.startsWith("Security review"))).toEqual([
      { name: "Security review", why: "No session was free" },
    ])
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
