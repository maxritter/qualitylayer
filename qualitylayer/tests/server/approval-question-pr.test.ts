// The final approval asked as a question card: where the pull request can open, the card offers
// *Approve and open a pull request* and *Approve only*, as the Review card's Approve menu does, and
// the first approves and opens it in one answer. A task on its own branch with `gh`, an origin that
// is a local bare repository, and the answer sent to the App's server as the person's click.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { delimiter, join } from "node:path"
import { ensureFinalReview, readGate, saveDecision } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { readShipRecord, writeShipRecord } from "../../src/core/ship/choice.ts"
import { landingState } from "../../src/core/ship/landing.ts"
import { listTasks, loadTask } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { locate, openChosenPullRequest, postGate } from "../../src/server/api.ts"
import { admitted } from "../helpers/admission.ts"
import { FAKE_PULL_URL, type FakeGh, installFakeGh } from "../helpers/fakeGh.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41998
const BASE = `http://127.0.0.1:${PORT}`

type Choice = { label: string; detail?: string; words?: true }
type Asked = { gate: string; item?: string; question: string; choices: Choice[] }

let repo: TmpRepo
let ctx: Ctx
let gh: FakeGh
let id: string
let env: Record<string, string> & { PATH: string }
let call: (route: string, init?: RequestInit) => Promise<Response>

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  await repo.git(["switch", "--quiet", "-c", "feature/version"])
  await repo.git(["init", "--bare", "--quiet", join(repo.root, "remote.git")])
  await repo.git(["remote", "add", "origin", join(repo.root, "remote.git")])
  gh = installFakeGh(repo.root)
  env = { ...repo.env, PATH: `${gh.bin}${delimiter}${repo.env.PATH}` }
  await runAgent(repo, "add a --version flag to the cli", {
    answers: "app",
    build: true,
    gate: (t) => (t === "final" ? "leave" : "approve"),
  })
  ctx = realCtx({ env, cwd: repo.repo })
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  const handle = signedIn(
    createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub()),
    TOKEN,
  )
  call = (route, init = {}) =>
    handle(
      new Request(`${BASE}${route}`, {
        ...init,
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
      }),
    )
  const listed = (await (await call("/api/tasks")).json()) as { tasks: { id: string }[] }
  id = listed.tasks[0]?.id ?? ""
}, 240_000)

afterAll(() => repo?.cleanup())

describe("the final approval's question card", () => {
  let approval: Asked | undefined

  test("offers plain approval first, an optional pull request second, then Request changes", async () => {
    const opened = await repo.run(["gate", "open", "final"], { env: { PATH: env.PATH } })
    const asked = opened.json.chat_review as Asked[]
    approval = asked.find((q) => q.gate === "final" && q.item === undefined)
    expect(approval?.choices.map((c) => c.label)).toEqual([
      "Approve",
      "Approve and open a pull request",
      "Request changes",
    ])
    expect(approval?.choices[0]?.detail).toBe("Nothing is pushed")
    expect(approval?.choices[1]?.detail).toBe(
      `Pushes feature/version to ${join(repo.root, "remote.git")} and opens the pull request`,
    )
  })

  test("Approve and open a pull request approves and opens it in one answer", async () => {
    const gate = JSON.parse(await Bun.file(join(await runtimeDir(), "gate.json")).text()) as {
      id?: string
      opened: number
    }
    const asked = await repo.run(
      [
        "question",
        "ask",
        JSON.stringify({
          id: "final-approval",
          question: approval?.question,
          choices: approval?.choices,
          recommended: 0,
          grade: 1,
          why: "Every Done means point passed.",
          gate: "final",
          gateId: gate.id ?? String(gate.opened),
          points: [],
        }),
        "--wait-seconds",
        "1",
      ],
      { env: { PATH: env.PATH } },
    )
    expect(asked.json, JSON.stringify(asked.json)).toMatchObject({ ok: true, status: "waiting" })
    // The card answers the question that waits, by the id the App reads.
    const waiting = JSON.parse(
      await Bun.file(join(await runtimeDir(), "question.json")).text(),
    ) as { id: string }
    const answered = await call(`/api/tasks/${encodeURIComponent(id)}/question/answer`, {
      method: "POST",
      body: JSON.stringify({ id: waiting.id, choice: 1 }),
    })
    expect(answered.status, await answered.clone().text()).toBe(200)
    const found = await locate(ctx, id)
    if (!found.ok) throw new Error(found.error.message)
    const record = await readShipRecord(ctx, found.data.task)
    expect(record).toMatchObject({ choice: "pull-request", state: "open" })
    // gh opened it from the pushed branch as built: its head is the task branch's own last commit.
    // The closing record stays on disk; committing it is the person's choice (closing-record.ts).
    const remote = await Bun.file(join(gh.state, "created-remote")).text()
    const head = remote.match(/^([0-9a-f]{40,64})\trefs\/heads\/feature\/version$/m)?.[1]
    expect(head).toBeDefined()
    expect(head).toBe((await repo.git(["rev-parse", "feature/version"])).trim())
    expect((await repo.git(["log", "-1", "--format=%s", head as string])).trim()).not.toMatch(
      /^ship: /,
    )
  })
})

// The Review card's *Approve and open a pull request*, clicked on a page still open after the agent
// sent the task back to Verify: the choice stays with the saved approval, and the pull request
// opens when the recheck is done and the agent's `ship` applies the approval.
describe("Approve and open a pull request during a recheck", () => {
  let later: TmpRepo
  let laterGh: FakeGh
  let laterCtx: Ctx
  let laterId: string
  let post: (route: string, body: unknown) => Promise<Response>

  beforeAll(async () => {
    later = await tmpRepo()
    await later.git(["switch", "--quiet", "-c", "feature/version"])
    await later.git(["init", "--bare", "--quiet", join(later.root, "remote.git")])
    await later.git(["remote", "add", "origin", join(later.root, "remote.git")])
    laterGh = installFakeGh(later.root)
    // Every command of this repository's agent finds the scripted `gh`, as the person's shell would.
    later.env.PATH = `${laterGh.bin}${delimiter}${later.env.PATH}`
    await runAgent(later, "add a --version flag to the cli", {
      answers: "app",
      build: true,
      gate: (t) => (t === "final" ? "leave" : "approve"),
    })
    laterCtx = realCtx({ env: later.env, cwd: later.repo })
    const { createHandler } = await import("../../src/server/serve.ts")
    const { Hub } = await import("../../src/server/watch.ts")
    const port = PORT + 1
    const handle = signedIn(
      createHandler(admitted(laterCtx), { port, token: TOKEN }, new Hub()),
      TOKEN,
    )
    const request = (route: string, init: RequestInit = {}) =>
      handle(
        new Request(`http://127.0.0.1:${port}${route}`, {
          ...init,
          headers: {
            host: `127.0.0.1:${port}`,
            origin: `http://127.0.0.1:${port}`,
            "x-qualitylayer-token": TOKEN,
          },
        }),
      )
    post = (route, body) => request(route, { method: "POST", body: JSON.stringify(body) })
    const listed = (await (await request("/api/tasks")).json()) as { tasks: { id: string }[] }
    laterId = listed.tasks[0]?.id ?? ""
  }, 240_000)

  afterAll(() => later?.cleanup())

  const task = async () => {
    const found = await locate(laterCtx, laterId)
    if (!found.ok) throw new Error(found.error.message)
    return found.data.task
  }
  const gateFile = async () =>
    JSON.parse(await Bun.file(join((await task()).runtimeDir, "gate.json")).text()) as {
      id?: string
      revision?: string
      decision: string
      settled?: boolean
      approvedDuring?: string
      ship?: string
    }

  const created = () => laterGh.calls().filter((call) => call[0] === "pr" && call[1] === "create")

  test("the click closes the task and opens the pull request at once, with no agent running", async () => {
    const shown = await gateFile()
    expect(shown.decision).toBe("pending")
    // The agent leaves an edit in the working tree. The person's Review page is still open.
    const source = join(later.repo, "src/main.ts")
    const edited = `${await Bun.file(source).text()}// half a fix\n`
    await Bun.write(source, edited)
    const head = await later.git(["rev-parse", "HEAD"])
    const index = await later.git(["write-tree"])
    const click = () =>
      post(`/api/tasks/${encodeURIComponent(laterId)}/gate`, {
        decision: "approved",
        gateId: shown.id,
        revision: shown.revision,
        ship: "pull-request",
      })
    // The click finds the Review open and writes its choice; before the approval is saved, the
    // agent decides a fresh review is needed, sends the task back to Verify and stops for good.
    const atomicWrite = laterCtx.fs.atomicWrite.bind(laterCtx.fs)
    let rechecked = false
    laterCtx.fs.atomicWrite = async (path, data, options) => {
      await atomicWrite(path, data, options)
      if (!rechecked && path.endsWith("ship-choice.json") && data.includes('"opening"')) {
        rechecked = true
        const rerun = await later.run(["verify", "recheck"])
        expect(rerun.json.ok, rerun.stdout).toBe(true)
        expect((await task()).stage).toBe("verify")
      }
    }
    // While the pull request is being pushed, two more routes ask for it: a second click and the
    // opener an agent's settlement uses. They wait for the first and open nothing.
    const gitRun = laterCtx.git.run.bind(laterCtx.git)
    const others: Promise<unknown>[] = []
    laterCtx.git.run = async (cwd, args, options) => {
      // The last thing the server asks of git before the person's own git pushes.
      if (args.includes("^remote\\.origin\\.") && others.length === 0)
        others.push(click(), openChosenPullRequest(laterCtx, await task()))
      return gitRun(cwd, args, options)
    }
    const clicked = await click()
    await Promise.all(others)
    laterCtx.fs.atomicWrite = atomicWrite
    laterCtx.git.run = gitRun
    expect(rechecked).toBe(true)
    expect(others).toHaveLength(2)
    expect(clicked.status, await clicked.clone().text()).toBe(200)
    expect((await clicked.json()) as object).toMatchObject({ pr: { url: FAKE_PULL_URL } })
    expect(created()).toHaveLength(1)
    // No agent moved: the task is closed, as approved (its recheck did not finish).
    expect((await task()).stage).toBe("shipped")
    expect(await gateFile()).toMatchObject({
      id: shown.id,
      decision: "approved",
      settled: true,
      approvedDuring: "verify",
      ship: "pull-request",
    })
    const shipped = JSON.parse(
      await Bun.file(join((await task()).runtimeDir, "ship.json")).text(),
    ) as { closing: { status: string } }
    expect(shipped.closing.status).toBe("approved")
    expect(await readShipRecord(laterCtx, await task())).toMatchObject({
      choice: "pull-request",
      state: "open",
    })
    // The pushed branch is the committed one; the agent's edit stays where it was, uncommitted.
    const remote = await Bun.file(join(laterGh.state, "created-remote")).text()
    const pushed = remote.match(/^([0-9a-f]{40,64})\trefs\/heads\/feature\/version$/m)?.[1]
    expect(pushed).toBe(head)
    expect(await later.git(["rev-parse", "HEAD"])).toBe(head)
    expect(await later.git(["write-tree"])).toBe(index)
    expect(await Bun.file(source).text()).toBe(edited)
    expect(created()).toHaveLength(1)
    // A second click is harmless: nothing is opened again.
    const again = await click()
    expect(again.status, await again.clone().text()).toBe(200)
    expect(created()).toHaveLength(1)
    // An agent that was still running meets the ordinary shipped reply, and the task stays shipped.
    for (const command of [["next"], ["next"], ["verify", "recheck"], ["verify", "judge"]]) {
      const reply = await later.run(command)
      expect(reply.json.ok, `${command.join(" ")}: ${reply.stdout}`).toBe(true)
      expect((await task()).stage).toBe("shipped")
    }
    // A check it was running still records; a gate command says plainly that the task is closed.
    const settled = await gateFile()
    expect((await later.run(["check", "all"])).json.ok).toBe(true)
    const reopened = await later.run(["gate", "open", "final"])
    expect(JSON.stringify(reopened.json.error)).toContain("shipped")
    // The agent that never heard the click hears shipped through `ship` and `next`.
    expect((await later.run(["ship"])).json.ok).toBe(true)
    expect((await task()).stage).toBe("shipped")
    expect(await gateFile()).toEqual(settled)
    expect(created()).toHaveLength(1)
    expect(await Bun.file(source).text()).toBe(edited)
    expect(await later.git(["rev-parse", "HEAD"])).toBe(head)
  })
})

// The approval is applied later than the click (the App was cut off after saving it), and the agent
// commits in between: the pull request gets the commit the person approved, not the later one.
describe("a pull request opened for an approval applied after a later commit", () => {
  let repoB: TmpRepo
  let ghB: FakeGh
  let ctxB: Ctx

  beforeAll(async () => {
    repoB = await tmpRepo()
    await repoB.git(["switch", "--quiet", "-c", "feature/version"])
    await repoB.git(["init", "--bare", "--quiet", join(repoB.root, "remote.git")])
    await repoB.git(["remote", "add", "origin", join(repoB.root, "remote.git")])
    ghB = installFakeGh(repoB.root)
    repoB.env.PATH = `${ghB.bin}${delimiter}${repoB.env.PATH}`
    await runAgent(repoB, "add a --version flag to the cli", {
      answers: "app",
      build: true,
      gate: (t) => (t === "final" ? "leave" : "approve"),
    })
    ctxB = realCtx({ env: repoB.env, cwd: repoB.repo })
  }, 240_000)

  afterAll(() => repoB?.cleanup())

  test("the approved commit is pushed; the later one stays local and is a change since the approval", async () => {
    const found = await resolveRepo(ctxB)
    if (!found.ok) throw new Error(found.error.message)
    const row = (await listTasks(ctxB, found.data)).find((t) => t.stage === "verify")
    if (!row) throw new Error("No task in Verify")
    const reviewing = await loadTask(ctxB, found.data, row.slug)
    if (!reviewing) throw new Error("Missing task")
    const shown = await ensureFinalReview(ctxB, reviewing)
    if (!shown) throw new Error("Missing Review")
    // The click: the choice is written and the approval saved at head A. Then the App is cut off.
    const approvedAt = await repoB.git(["rev-parse", "HEAD"])
    await writeShipRecord(ctxB, reviewing, { choice: "pull-request", state: "opening" })
    const saved = await saveDecision(ctxB, reviewing, "approved", {
      by: "cockpit",
      gateId: shown.id,
      revision: shown.revision,
    })
    expect(saved.ok, JSON.stringify(saved)).toBe(true)
    expect((await readGate(ctxB, reviewing))?.approvedHead).toBe(approvedAt)
    // The agent commits B, and its ship applies the approval and opens the pull request.
    const source = join(repoB.repo, "src/main.ts")
    await Bun.write(source, `${await Bun.file(source).text()}// written after the approval\n`)
    await repoB.git(["add", "--", "src/main.ts"])
    await repoB.git(["commit", "--quiet", "-m", "fix: after the approval"])
    const later = await repoB.git(["rev-parse", "HEAD"])
    expect(later).not.toBe(approvedAt)
    const applied = await repoB.run(["ship"])
    expect(applied.json.ok, applied.stdout).toBe(true)
    const shipped = await loadTask(ctxB, found.data, row.slug)
    if (!shipped) throw new Error("Missing shipped task")
    expect(shipped.stage).toBe("shipped")
    expect(await readShipRecord(ctxB, shipped)).toMatchObject({
      choice: "pull-request",
      state: "open",
    })
    // The remote branch holds A, both when the pull request was created and now.
    const remote = await Bun.file(join(ghB.state, "created-remote")).text()
    expect(remote.match(/^([0-9a-f]{40,64})\trefs\/heads\/feature\/version$/m)?.[1]).toBe(
      approvedAt,
    )
    expect(
      (await repoB.git(["ls-remote", "origin", "refs/heads/feature/version"])).split(/\s/)[0],
    ).toBe(approvedAt)
    // Nothing local was rewritten: the branch still ends in B.
    expect(await repoB.git(["rev-parse", "feature/version"])).toBe(later)
    // B is what changed since the approval.
    const landing = await landingState(ctxB, shipped)
    expect(landing?.approvedHead).toBe(approvedAt)
    expect(landing?.since.map((commit) => commit.subject)).toEqual(["fix: after the approval"])
  })
})

// The question names where the push goes and stands on the commit the person sees. Asked again after
// either moved it is another question: an answer to the first one approves, and sends nothing.
describe("an approval from a question that was asked before something moved", () => {
  const world = async () => {
    const repo = await tmpRepo()
    const remote = join(repo.root, "remote.git")
    await repo.git(["switch", "--quiet", "-c", "feature/version"])
    await repo.git(["init", "--bare", "--quiet", remote])
    await repo.git(["remote", "add", "origin", remote])
    const gh = installFakeGh(repo.root)
    repo.env.PATH = `${gh.bin}${delimiter}${repo.env.PATH}`
    await runAgent(repo, "add a --version flag to the cli", {
      answers: "app",
      build: true,
      gate: (t) => (t === "final" ? "leave" : "approve"),
    })
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error(ref.error.message)
    const task = (await listTasks(ctx, ref.data)).find((t) => t.stage === "verify")
    if (!task) throw new Error("No task in Verify")
    const ask = async () => {
      const asked = await repo.run(["gate", "open", "final"])
      expect(asked.json.ok, asked.stdout).toBe(true)
      return (await readGate(ctx, task)) as { id: string; revision: string }
    }
    const answer = ({ id, revision }: { id: string; revision: string }) =>
      postGate(ctx, `${task.repoId}~${task.slug}`, {
        decision: "approved",
        gateId: id,
        revision,
        ship: "pull-request",
      })
    return { repo, remote, gh, ask, answer }
  }

  test("another place: nothing goes to either", async () => {
    const { repo, remote, gh, ask, answer } = await world()
    try {
      const first = await ask()
      expect((await ask()).id).toBe(first.id)
      const other = join(repo.root, "other.git")
      await repo.git(["init", "--bare", "--quiet", other])
      await repo.git(["remote", "set-url", "--push", "origin", other])
      expect((await ask()).id).not.toBe(first.id)
      expect(JSON.stringify(await answer(first))).toContain("changed after this question was asked")
      for (const place of [remote, other]) expect(await repo.git(["ls-remote", place])).toBe("")
      expect(gh.calls().some(([, what]) => what === "create")).toBe(false)
    } finally {
      repo.cleanup()
    }
  }, 240_000)

  test("another session's commit: it is not sent", async () => {
    const { repo, remote, ask, answer } = await world()
    try {
      const first = await ask()
      await Bun.write(join(repo.repo, "private-notes.txt"), "unseen\n")
      await repo.git(["add", "private-notes.txt"])
      await repo.git(["commit", "--quiet", "-m", "another session's notes"])
      expect(JSON.stringify(await answer(first))).toContain("changed after this question was asked")
      expect(await repo.git(["ls-remote", remote])).toBe("")
    } finally {
      repo.cleanup()
    }
  }, 240_000)
})

async function runtimeDir(): Promise<string> {
  const found = await locate(ctx, id)
  if (!found.ok) throw new Error(found.error.message)
  return found.data.task.runtimeDir
}
