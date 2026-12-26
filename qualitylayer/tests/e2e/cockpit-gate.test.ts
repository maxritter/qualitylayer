// The App round trip through the real binary: a gate the agent is blocked
// on is decided over HTTP, exactly as the browser does it. The server only ever
// writes files, so every case also holds with the server gone.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { powershell } from "../../src/core/platform.ts"
import { pidAlive } from "../../src/core/self.ts"
import { helperBrief } from "../helpers/brief.ts"
import {
  approveInCockpit,
  type Cockpit,
  lockFile,
  readLockFile,
  startCockpit,
} from "../helpers/cockpit.ts"
import {
  leaveAtPlan,
  runAgent,
  SCRIPTED_PLAN,
  waitForExternalGate,
  waitForGateDecision,
  writePlanBody,
} from "../helpers/scriptedAgent.ts"
import { TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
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

/**
 * One Cockpit in a repository of its own for the cases that only ask a running server something and
 * change nothing in it: started by the first of them, ended with the file.
 */
let idle: { repo: TmpRepo; server: Cockpit } | null = null
async function idleServer(): Promise<{ repo: TmpRepo; server: Cockpit }> {
  if (idle === null) {
    const fresh = await tmpRepo()
    idle = { repo: fresh, server: await startCockpit(fresh) }
  }
  return idle
}
afterAll(async () => {
  await idle?.server.kill()
  idle?.repo.cleanup()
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

describe("the running server's address check", () => {
  test("a Host no socket can have is refused, not answered with a crash", async () => {
    const { server } = await idleServer()
    for (const host of ["127.0.0.1:99999", "localhost:65536"]) {
      const answer = await fetch(`${server.base}/api/tasks`, {
        headers: { host, "x-qualitylayer-token": server.token },
      })
      expect(answer.status).toBe(403)
    }
  })
})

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

describe("research helpers side by side", () => {
  test("each helper's progress line reaches the Cockpit under its id", async () => {
    repo = await tmpRepo()
    cockpit = await startCockpit(repo)
    const questions = Array.from(
      { length: 5 },
      (_, i) => `${i + 1}. **Area ${i + 1}.** In \`src/\`, how does part ${i + 1} work today?`,
    )
    // More than three questions for helpers: the Plan hands them to blind helpers.
    const started = await repo.run(["task", "start", PROBLEM])
    await writePlanBody(
      repo.repo,
      String(started.json.task),
      SCRIPTED_PLAN,
      `${TASK_PLAN_AGENTS}\n## Questions for helpers\n\n${questions.join("\n")}\n`,
    )
    const reply = await repo.run(["brief", "plan"])
    expect(reply.json.phase).toBe("plan")
    const helpers = reply.json.helpers as { id: string; brief_file: string }[]
    expect(helpers).toHaveLength(2)
    const [first, second] = helpers as [{ id: string; brief_file: string }, { id: string }]
    expect(await helperBrief(first)).toContain("1. **Area 1.**")
    expect(await helperBrief(first)).not.toContain("4. **Area 4.**")

    expect((await repo.run(["progress", "Tracing part 1", "--agent", first.id])).json.ok).toBe(true)
    expect((await repo.run(["progress", "anything", "--agent", "r9-nope"])).json.ok).toBe(false)
    const task = await onlyTask(cockpit)
    const listed = (await cockpit.json("/api/tasks")).tasks as {
      helpers: { id: string; line: string | null }[]
    }[]
    expect(listed[0]?.helpers).toEqual([
      expect.objectContaining({ id: first.id, line: "Tracing part 1" }),
      expect.objectContaining({ id: second.id, line: null }),
    ])
    expect(task.stage).toBe("plan")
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

  test("collect and send: an Agree and a Change saved in the App, then Approve, reach the agent as changes with both notes", async () => {
    const walked = await toThePlan.at("plan")
    repo = walked.repo
    cockpit = await startCockpit(repo)
    const server = cockpit
    let said: { status: number; body: Record<string, unknown> } | null = null

    const trace = await carryOn(repo, walked.trace, {
      plan: DECISION_PLAN,
      gate: (target, nth) => (target === "01-plan.md" && nth === 0 ? "external" : "approve"),
      onExternalGate: async () => {
        const task = await untilReview(server)
        const id = encodeURIComponent(task.id)
        const put = await server.api(`/api/tasks/${id}/comments`, {
          method: "PUT",
          body: JSON.stringify({
            doc: "01-plan.md",
            comments: [
              { remark: "", item: "plan:decision:d1", kind: "agree" },
              { remark: "name the flag parser", item: "plan:done:1", kind: "change" },
            ],
          }),
        })
        expect(put.status).toBe(200)
        const reply = await server.api(`/api/tasks/${id}/gate`, {
          method: "POST",
          body: JSON.stringify({ decision: "approved" }),
        })
        said = { status: reply.status, body: (await reply.json()) as Record<string, unknown> }
      },
    })

    // The App's Approve turned into changes: the stale-tab guard, and the response says so.
    expect((said as { status: number } | null)?.status).toBe(200)
    expect(JSON.stringify((said as { body: unknown } | null)?.body)).toContain(
      '"decision":"changes"',
    )
    const received = trace.steps.find(
      (s) => Array.isArray(s.result.json.comments) && s.result.json.comments.length > 0,
    )
    const notes = received?.result.json.comments as
      | { item?: string; kind?: string; remark: string; quote: string }[]
      | undefined
    expect(notes?.map((c) => [c.item, c.kind, c.remark])).toEqual([
      ["plan:decision:d1", "agree", ""],
      ["plan:done:1", "change", "name the flag parser"],
    ])
    // Each note names its item in the item's own words.
    expect(notes?.every((c) => c.quote !== "")).toBe(true)
    expect(trace.phases).toContain("stop:implement")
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

  test("Add a review › Security is switched on with the approval, and the item settles", async () => {
    const walked = await toThePlan.at("plan")
    repo = walked.repo
    cockpit = await startCockpit(repo)
    const server = cockpit
    await carryOn(repo, walked.trace, {
      gate: (target) => (target === "01-plan.md" ? "external" : "approve"),
      onExternalGate: async () => {
        const task = await untilReview(server)
        const id = encodeURIComponent(task.id)
        await server.api(`/api/tasks/${id}/comments`, {
          method: "PUT",
          body: JSON.stringify({
            doc: "01-plan.md",
            comments: [{ remark: "security", item: "plan:extra-review:1", kind: "add-review" }],
          }),
        })
        const reply = await server.api(`/api/tasks/${id}/gate`, {
          method: "POST",
          body: JSON.stringify({ decision: "approved" }),
        })
        // An added review is no change request: the approval stays an approval.
        expect(((await reply.json()) as { decision: string }).decision).toBe("approved")
      },
    })
    // The approval is the App's: the task reaches Implement on the server, whatever the scripted
    // agent's wait saw first under load (a hang alone reaches the limit).
    for (let i = 0; i < 600 && (await onlyTask(server)).stage !== "implement"; i++)
      await Bun.sleep(100)
    const row = await onlyTask(server)
    expect(row.stage).toBe("implement")
    const detail = (await server.json(`/api/tasks/${encodeURIComponent(row.id)}`)).task as {
      overrides: string[]
      items: { id: string; state: string }[]
    }
    expect(detail.overrides).toContain("+security")
    expect(detail.items.find((i) => i.id === "plan:extra-review:1")?.state).toBe("settled")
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

  test("a stored autostart:false no longer keeps the Cockpit from starting with a task", async () => {
    repo = await tmpRepo()
    delete repo.env.QUALITYLAYER_NO_COCKPIT
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      JSON.stringify({ cockpit: { autostart: false } }),
    )
    const first = await repo.run(["task", "start", "add a --version flag"], {
      env: { CLAUDE_CODE_SESSION_ID: "autostart-off" },
    })
    try {
      const lock = await readLockFile(repo)
      expect(lock).not.toBeNull()
      expect(String(first.json.app)).toContain(`http://127.0.0.1:${lock?.port}/`)
    } finally {
      await repo.run(["app", "stop"])
    }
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

  test("with autostart on, a task's start starts the Cockpit and every reply names it", async () => {
    repo = await tmpRepo()
    delete repo.env.QUALITYLAYER_NO_COCKPIT
    const trace = await runAgent(repo, PROBLEM, {
      answers: "app",
      gate: () => "leave",
      env: { CLAUDE_CODE_SESSION_ID: "autostart-on" },
    })
    const pid = (await readLockFile(repo))?.pid ?? 0
    try {
      const lock = await readLockFile(repo)
      expect(lock).not.toBeNull()
      const url = `http://127.0.0.1:${lock?.port}/#/task/`
      // The first reply creates the task at its Plan and starts the App for that real task.
      expect(String(trace.steps[0]?.result.json.instructions)).not.toContain("127.0.0.1")
      const first = trace.steps.find((s) => typeof s.result.json.task === "string")
      expect(first?.command.slice(0, 2)).toEqual(["task", "start"])
      expect(first?.result.json.phase).toBe("plan")
      // The App's link is the reply's `app`.
      expect(String(first?.result.json.app)).toContain(url)
      const opened = trace.steps.find((s) => s.command[0] === "gate" && s.command[1] === "open")
      expect(JSON.stringify(opened?.result.json)).toContain(url)
      expect(String(opened?.result.json.app)).toContain(url)
      // The address stays machine-readable; the agent directs the person to the App in chat.
      expect(String(first?.result.json.instructions)).not.toContain(url)
      expect(String(first?.result.json.instructions)).toContain("QualityLayer App")
      // No link carries the key: a browser signs in once through `qualitylayer app`.
      for (const step of trace.steps) {
        expect(JSON.stringify(step.result.json)).not.toContain("token=")
        expect(JSON.stringify(step.result.json)).not.toContain(lock?.token ?? "no-lock")
      }
      // One server for the whole task, however many commands ran; the handover is said once.
      // The step verbs that hand out work (`task start`, `gate open`) carry the App's link; a
      // settings echo such as `task set` needs none.
      const linked = trace.steps.filter((s) => s.result.json.app !== undefined)
      expect(linked.length).toBeGreaterThan(1)
      for (const step of linked) {
        expect(String(step.result.json.app)).toContain(url)
      }
      for (const step of trace.steps.slice(1)) {
        expect(String(step.result.json.instructions)).not.toContain(url)
      }
      // The lock carries the token that can approve gates: owner-only.
      if (process.platform === "win32") {
        const [code, result] = powershell(
          "$qlAcl = Get-Acl -LiteralPath $qlInput; " +
            "$qlAllowed = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18', 'S-1-5-32-544'); " +
            "$qlForeign = @($qlAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object { $_.IdentityReference.Value -notin $qlAllowed }); " +
            "[Console]::Write(($qlAcl.AreAccessRulesProtected -and $qlForeign.Count -eq 0))",
          lockFile(repo),
        )
        expect(code).toBe(0)
        expect(result).toBe("True")
      } else {
        const mode = (await Bun.file(lockFile(repo)).stat()).mode & 0o777
        expect(mode).toBe(0o600)
      }
    } finally {
      const stopped = await repo.run(["app", "stop"])
      expect(stopped.json.stopped).toBe(true)
      for (let i = 0; i < 100 && (await Bun.file(lockFile(repo)).exists()); i++) {
        await Bun.sleep(50)
      }
    }
    expect(await Bun.file(lockFile(repo)).exists()).toBe(false)
    // Not just the lock: the process itself is gone (a live idle timer once kept it running).
    let alive = true
    for (let i = 0; i < 100 && alive; i++) {
      await Bun.sleep(50)
      alive = pidAlive(pid)
    }
    expect(alive).toBe(false)
  })

  test("a stopped Cockpit's process exits, not only its lock", async () => {
    repo = await tmpRepo()
    cockpit = await startCockpit(repo)
    const { pid } = cockpit
    await cockpit.stop()
    expect(pidAlive(pid)).toBe(false)
    cockpit = null
  })

  test("a malformed percent-encoding answers 400, not 500", async () => {
    const { server } = await idleServer()
    const res = await server.api("/api/tasks/%E0%A4%A/comments")
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("bad_args")
  })

  test("a second `serve` reports the running Cockpit instead of starting another", async () => {
    const { repo: served, server } = await idleServer()
    const second = await served.run(["serve"])
    expect(second.json.ok).toBe(true)
    expect(second.json.already).toBe(true)
    expect(String(second.json.url)).toContain(`:${server.port}/`)
    expect((await readLockFile(served))?.pid).toBe(server.pid)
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

  test("an early native spawn rejection reaches the test after its callback finishes", async () => {
    repo = await tmpRepo({
      binary: join(process.env.TMPDIR ?? "/tmp", `ql-absent-waiter-${randomUUID()}`),
    })
    let original: unknown
    let externalFinished = false
    let returned: unknown
    try {
      await waitForExternalGate(
        async (args) => {
          try {
            return await repo.run(args)
          } catch (cause) {
            original = cause
            throw cause
          }
        },
        "fixture-task",
        waitingReply,
        async () => {
          await Bun.sleep(20)
          externalFinished = true
        },
      )
    } catch (cause) {
      returned = cause
    }
    expect(externalFinished).toBe(true)
    expect(original).toBeInstanceOf(Error)
    expect(returned).toBe(original)
  })

  test("a failing callback leaves the later native rejection owned", async () => {
    const waiting = Promise.withResolvers<RunResult>()
    const callback = new Error("Fixture external callback failed")
    let returned: unknown
    try {
      await waitForExternalGate(
        () => waiting.promise,
        "fixture-task",
        waitingReply,
        async () => {
          throw callback
        },
      )
    } catch (cause) {
      returned = cause
    }
    waiting.reject(new Error("Fixture waiter failed after the callback"))
    await Bun.sleep(20)
    expect(returned).toBe(callback)
  })
})
