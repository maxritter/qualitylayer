// The App round trip through the real binary: a gate the agent is blocked
// on is decided over HTTP, exactly as the browser does it. The server only ever
// writes files, so every case also holds with the server gone.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { pidAlive } from "../../src/core/self.ts"
import {
  approveInCockpit,
  type Cockpit,
  lockFile,
  readLockFile,
  startCockpit,
} from "../helpers/cockpit.ts"
import { leaveAtPlan, SCRIPTED_PLAN, waitForGateDecision } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type RunResult, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { carryOn, ladder } from "../helpers/walkedRepo.ts"

const PROBLEM = "add a --version flag to the cli"

// The task's start is the same for every case that decides the Plan's gate: the task is walked
// to the stop where the Plan is asked for once, and each case restores it and writes its own Plan.
const toThePlan = ladder({ problem: PROBLEM, rungs: ["plan"] })

/** The scripted Plan with one engineering decision the person can agree with: its item is `plan:decision:d1`. */
const DECISION_PLAN = SCRIPTED_PLAN.concat(
  `
## Engineering decisions

### The version is one build-time constant

The build passes it in and nothing reads package.json at runtime.

<!-- ql:decide d1 -->
<!-- /ql:decide -->
`,
)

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

type TaskRow = { id: string; slug: string; action: string | null; stage: string }

async function onlyTask(server: Cockpit): Promise<TaskRow> {
  const listed = await server.json("/api/tasks")
  const tasks = listed.tasks as TaskRow[]
  expect(tasks).toHaveLength(1)
  return tasks[0] as TaskRow
}

/** Poll until the Cockpit shows the task waiting for a review. */
async function untilReview(server: Cockpit): Promise<TaskRow> {
  for (let i = 0; i < 100; i++) {
    const listed = await server.json("/api/tasks")
    const waiting = (listed.tasks as TaskRow[]).find((t) => t.action === "review")
    if (waiting !== undefined) return waiting
    await Bun.sleep(50)
  }
  throw new Error("no task reached a review gate")
}

describe("comments outside a gate", () => {
  test("a comment written during the Plan reaches the agent with the user's next answer", async () => {
    repo = await tmpRepo()
    repo.env.CLAUDE_CODE_SESSION_ID = "comment-outside-gate"
    cockpit = await startCockpit(repo)
    await repo.run(["task", "start", PROBLEM, "--title", "Version flag"])
    const task = await onlyTask(cockpit)
    const put = await cockpit.api(`/api/tasks/${encodeURIComponent(task.id)}/comments`, {
      method: "PUT",
      body: JSON.stringify({
        doc: "01-plan.md",
        comments: [{ quote: "Done means", remark: "also print the commit" }],
      }),
    })
    expect(put.status).toBe(200)

    const taken = await repo.run(["comments", "take"])
    const comments = taken.json.comments as { remark: string; delivered: boolean }[]
    expect(comments.map((c) => c.remark)).toEqual(["also print the commit"])
    expect(comments[0]?.delivered).toBe(true)
    expect(taken.json.then_do as string).toContain("comments resolve all")
    // Pending planning feedback remains recoverable until explicitly acknowledged.
    expect((await repo.run(["comments", "take"])).json.comments).toEqual(comments)
    expect((await repo.run(["comments", "resolve", "all"])).json.resolved).toHaveLength(1)
    expect((await repo.run(["comments", "take"])).json.comments).toEqual([])
  })
})

describe("a gate decided in the Cockpit", () => {
  test("approve: the blocked `wait` returns approved and the task moves on", async () => {
    const walked = await toThePlan.at("plan")
    repo = walked.repo
    cockpit = await startCockpit(repo)
    const server = cockpit

    const trace = await carryOn(repo, walked.trace, {
      gate: (target) => (target === "01-plan.md" ? "external" : "approve"),
      onExternalGate: async () => {
        const task = await untilReview(server)
        const reply = await server.api(`/api/tasks/${encodeURIComponent(task.id)}/gate`, {
          method: "POST",
          body: JSON.stringify({ decision: "approved" }),
        })
        expect(reply.status).toBe(200)
      },
    })

    expect(trace.phases).toContain("stop:implement")

    const task = await onlyTask(server)
    // The planning session stops at the approval: the build is the build session's next step.
    expect(task.stage).toBe("implement")
    // The decision is attributed to the Cockpit in the task's event log.
    const detail = await server.json(`/api/tasks/${encodeURIComponent(task.id)}`)
    const events = (detail.task as { events: Record<string, unknown>[] }).events
    expect(events.some((e) => e.by === "cockpit")).toBe(true)
  })

  test("request changes: the comments written in the Cockpit reach the agent", async () => {
    let point = 1 // ql:private-test-point
    try {
      const walked = await toThePlan.at("plan")
      repo = walked.repo
      point = 2 // ql:private-test-point
      cockpit = await startCockpit(repo)
      const server = cockpit
      let seenComments: unknown = null

      point = 3 // ql:private-test-point
      const trace = await carryOn(repo, walked.trace, {
        gate: (target, nth) => (target === "01-plan.md" && nth === 0 ? "external" : "approve"),
        onExternalGate: async () => {
          point = 4 // ql:private-test-point
          const task = await untilReview(server)
          const id = encodeURIComponent(task.id)
          point = 5 // ql:private-test-point
          const put = await server.api(`/api/tasks/${id}/comments`, {
            method: "PUT",
            body: JSON.stringify({
              doc: "01-plan.md",
              comments: [{ quote: "build define", remark: "name the flag parser too" }],
            }),
          })
          expect(put.status).toBe(200)
          expect((await onlyTask(server)).stage).toBe("plan")

          point = 6 // ql:private-test-point
          const reply = await server.api(`/api/tasks/${id}/gate`, {
            method: "POST",
            body: JSON.stringify({ decision: "changes" }),
          })
          expect(reply.status).toBe(200)
          point = 7 // ql:private-test-point
        },
      })

      for (const step of trace.steps) {
        if (Array.isArray(step.result.json.comments) && step.result.json.comments.length > 0) {
          seenComments = step.result.json.comments
        }
      }
      point = 8 // ql:private-test-point
      expect(JSON.stringify(seenComments)).toContain("name the flag parser too")
      point = 9 // ql:private-test-point
      expect(trace.phases).toContain("stop:implement")
    } catch (cause) {
      const failure = new Error("Private fixture case failed", { cause })
      failure.name = `QLPrivateTestPoint${point}`
      throw failure
    }
  })

  test("collect and send: only Agree answers, then Approve, is an approval and the agent's wait returns the notes", async () => {
    const walked = await toThePlan.at("plan")
    repo = walked.repo
    cockpit = await startCockpit(repo)
    const server = cockpit

    const trace = await carryOn(repo, walked.trace, {
      plan: DECISION_PLAN,
      gate: (target) => (target === "01-plan.md" ? "external" : "approve"),
      onExternalGate: async () => {
        const task = await untilReview(server)
        const id = encodeURIComponent(task.id)
        await server.api(`/api/tasks/${id}/comments`, {
          method: "PUT",
          body: JSON.stringify({
            doc: "01-plan.md",
            comments: [
              { remark: "", item: "plan:decision:d1", kind: "agree" },
              { remark: "fine, keep it short", item: "plan:extra-review:1", kind: "agree" },
            ],
          }),
        })
        const reply = await server.api(`/api/tasks/${id}/gate`, {
          method: "POST",
          body: JSON.stringify({ decision: "approved" }),
        })
        expect(((await reply.json()) as { decision: string }).decision).toBe("approved")
      },
    })

    // The saved notes can wake the agent's Plan wait before the App records Approve: that wake
    // delivers them. Otherwise the agent takes them after the approval. Either way it gets both.
    const received = trace.steps.find(
      (s) => Array.isArray(s.result.json.comments) && s.result.json.comments.length > 0,
    )
    const notes = (received?.result.json.comments ??
      (await repo.run(["comments", "take"])).json.comments) as {
      item?: string
      kind?: string
      remark: string
    }[]
    expect(notes.map((c) => [c.item, c.kind, c.remark])).toEqual([
      ["plan:decision:d1", "agree", ""],
      ["plan:extra-review:1", "agree", "fine, keep it short"],
    ])
    expect((await onlyTask(server)).stage).toBe("implement")
  })

  test("a decision made while nobody waits is applied by the next `wait`", async () => {
    const walked = await toThePlan.at("plan")
    repo = walked.repo
    cockpit = await startCockpit(repo)

    // The agent opens the Plan gate and goes away, as after a wait timeout.
    const left = await carryOn(repo, walked.trace, { gate: leaveAtPlan })
    expect(left.final.json.left).toBe(true)

    const task = await untilReview(cockpit)
    const reply = await cockpit.api(`/api/tasks/${encodeURIComponent(task.id)}/gate`, {
      method: "POST",
      body: JSON.stringify({ decision: "approved", remark: "looks right" }),
    })
    expect(reply.status).toBe(200)

    // A later session: `next` sees the atomically settled approval in implement.
    const resumed = await repo.run(["next"])
    expect(resumed.json.step).toBe("implement")
    expect((await onlyTask(cockpit)).stage).toBe("implement")
  })
})

describe("the server is never load-bearing", () => {
  test("killing the Cockpit mid-wait leaves the gate open, and a new Cockpit decides it", async () => {
    const walked = await toThePlan.at("plan")
    repo = walked.repo
    cockpit = await startCockpit(repo)
    const server = cockpit
    const seen: { stale: Awaited<ReturnType<typeof readLockFile>> } = { stale: null }

    const trace = await carryOn(repo, walked.trace, {
      gate: (target) => (target === "01-plan.md" ? "external" : "approve"),
      onExternalGate: async () => {
        await untilReview(server)
        await server.kill()
        // The dead server's lock is stale; the gate is only a file, and a new server replaces it.
        seen.stale = await readLockFile(repo)
        cockpit = await startCockpit(repo)
        // The blocked wait picks up the decision a page left open can still make.
        const decided = await approveInCockpit(repo)
        expect(decided.json.ok).toBe(true)
      },
    })
    expect(trace.phases).toContain("stop:implement")

    expect(seen.stale?.pid).toBe(server.pid)
    const fresh = await readLockFile(repo)
    expect(fresh?.pid).toBe(cockpit?.pid)
    // The token outlives the restart, so a page left open can still approve.
    expect(fresh?.token).toBe(seen.stale?.token)
    const still = await cockpit?.api("/api/tasks")
    expect(still?.status).toBe(200)
  })

  test("QUALITYLAYER_NO_COCKPIT=1 is the only way to keep a gate from spawning a server", async () => {
    const walked = await toThePlan.at("plan")
    repo = walked.repo
    // The agent leaves at the first gate it opens: a person's Approve (which does start a Cockpit
    // for the test) is never part of what this checks.
    const trace = await carryOn(repo, walked.trace, { gate: () => "leave" })
    expect(trace.steps.some((s) => s.command[0] === "gate" && s.command[1] === "open")).toBe(true)
    expect(await Bun.file(lockFile(repo)).exists()).toBe(false)
    for (const step of trace.steps) {
      expect(JSON.stringify(step.result.json)).not.toContain("127.0.0.1")
    }
  })

  test("a stopped Cockpit's process exits, not only its lock", async () => {
    repo = await tmpRepo()
    cockpit = await startCockpit(repo)
    const { pid } = cockpit
    await cockpit.stop()
    expect(pidAlive(pid)).toBe(false)
    cockpit = null
  })
})

describe("a browser is signed in by `qualitylayer app`", () => {
  test("each call prints the same reusable local link, a cookie opens the API, and forgetting ends both", async () => {
    repo = await tmpRepo()
    cockpit = await startCockpit(repo)
    const first = await repo.run(["app", "--no-open", "task/proj~2026-10-03-x"])
    const second = await repo.run(["app", "--no-open"])
    // The assertions below only say "undefined"; a failed call says what the CLI answered.
    for (const call of [first, second])
      if (call.code !== 0)
        throw new Error(
          `qualitylayer app --no-open exited ${call.code}: ${call.stdout}${call.stderr}`,
        )
    const [one, two] = [String(first.json.url), String(second.json.url)]
    const pair = new RegExp(`^http://127\\.0\\.0\\.1:${cockpit.port}/pair/[A-Za-z0-9_-]{20,}`)
    expect(one).toMatch(pair)
    expect(two).toMatch(pair)
    expect(one.endsWith("#/task/proj~2026-10-03-x")).toBe(true)
    // A local link is reusable (Sessions.pair): the same authority gets the same capability back,
    // and it carries no part of the server key.
    expect(one.split("#")[0]).toBe(two)
    expect(one + two).not.toContain(cockpit.token)

    const paired = await fetch(one.split("#")[0] as string, { redirect: "manual" })
    expect(paired.status).toBe(302)
    // Opening the link again signs in again; it is not spent by the first open.
    expect((await fetch(two, { redirect: "manual" })).status).toBe(302)
    const cookie = paired.headers.get("set-cookie")?.split(";")[0] as string
    const asBrowser = () =>
      fetch(`${cockpit?.base}/api/tasks`, { headers: { cookie, origin: cockpit?.base ?? "" } })
    expect((await asBrowser()).status).toBe(200)

    // `--remember` is the "Remember this browser" choice: the cookie then outlives the window.
    const kept = await repo.run(["app", "--no-open", "--remember"])
    const remembered = await fetch(String(kept.json.url), { redirect: "manual" })
    expect(remembered.headers.get("set-cookie")).toContain("Max-Age=2592000")
    expect(paired.headers.get("set-cookie")).not.toContain("Max-Age")

    const forgotten = await repo.run(["app", "--forget-browsers"])
    expect(forgotten.json.forgotten).toBe(true)
    expect((await asBrowser()).status).toBe(401)
    // Forgetting ends the reusable link too, not only the cookies it signed in: a revoked link
    // sends the browser to the sign-in page and sets no cookie.
    const revoked = await fetch(two, { redirect: "manual" })
    expect(revoked.headers.get("set-cookie")).toBeNull()
    expect(new URL(String(revoked.headers.get("location")), cockpit.base).pathname).toBe("/")
    // The key itself is untouched: the App and the CLI still reach the server.
    expect((await cockpit.api("/api/tasks")).status).toBe(200)
  })
})

describe("an external gate callback and its native waiter", () => {
  const waitingReply: RunResult = {
    code: 0,
    stdout: "",
    stderr: "",
    json: { then_do: "qualitylayer wait" },
  }

  test("a Plan read during approval is not a request for changes", async () => {
    let reads = 0
    const outcome = await waitForGateDecision(
      async () => {
        reads++
        return { ...waitingReply, json: { ok: true, step: reads === 1 ? "plan" : "implement" } }
      },
      "fixture-task",
      waitingReply,
      () => reads > 1,
    )
    expect(outcome.json.decision).toBe("approved")
    expect(outcome.json.stop).toBe("implement")
  })
})
