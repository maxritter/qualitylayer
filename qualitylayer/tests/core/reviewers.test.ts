// Who reads a change before the person does: nobody for a small one, a fresh reviewer for a risky or big
// one, and whoever the person's settings name.

import { afterAll, expect, test } from "bun:test"
import { join } from "node:path"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { evidenceCmd } from "../../src/cli/commands/evidence.ts"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { nextCmd } from "../../src/cli/commands/next.ts"
import { verdictCmd } from "../../src/cli/commands/verdict.ts"
import { writeConfig } from "../../src/core/config.ts"
import { pointStates } from "../../src/core/done/points.ts"
import { reviewersDue } from "../../src/core/done/reviewers.ts"
import { commitsSection } from "../../src/core/git/commits-since.ts"
import { editsDir } from "../../src/core/git/session-edits/records.ts"
import { recordEdits } from "../../src/core/git/session-edits.ts"
import { buildOwnPaths } from "../../src/core/git/task-change.ts"
import { reviewLanes } from "../../src/core/pages/reader-lanes.ts"
import { lineFindings } from "../../src/core/review/findings.ts"
import { recordEvidence } from "../../src/core/review/screens.ts"
import { takenOn } from "../../src/core/review/taken-on.ts"
import { describeChange } from "../../src/core/ship/pr-body.ts"
import { proofRows } from "../../src/core/stop/proof-rows.ts"
import { saveOverrides } from "../../src/core/task/overrides.ts"
import { patchReadme, readEvents } from "../../src/core/task/store.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { installFakeQlty } from "../helpers/fakeQlty.ts"
import { approve, cleanWorlds, planned, unwrap, world } from "../helpers/stopWorld.ts"
import { TASK_PLAN } from "../helpers/taskDocs.ts"

afterAll(cleanWorlds)

const files = (count: number, path = (n: number) => `src/part-${n}.ts`) =>
  Array.from({ length: count }, (_, n) => path(n))

type Given = { plan?: string; text?: string; mode?: "off" | "auto" | "always"; words?: string[] }

async function seats(changed: string[], given: Given = {}) {
  const { plan, text = "x()\n", mode = "auto", words = [] } = given
  const w = await world()
  await writeConfig(w.ctx, { independentReview: { enabled: mode !== "off", mode } })
  const task = await approve(w, (await planned(w, plan)).task.slug)
  for (const path of changed) await Bun.write(`${w.cwd}/${path}`, text)
  // What the agent writes into the Plan's file switches nothing off and approves nothing; a recorded
  // command does.
  if (words.length > 0) {
    await patchReadme(w.ctx, task, { overrides: words, factory_background: true })
    const written = await w.load(task.slug)
    expect(written).toMatchObject({ overrides: [], factory: task.factory })
    expect(written.factory?.background).toBeUndefined()
    await saveOverrides(w.ctx, task, words)
  }
  return (await reviewersDue(w.ctx, await w.load(task.slug))).seats
}

test.concurrent("a small change has no reviewer; a sensitive place, a trust boundary, many files or many lines bring one", async () => {
  expect(await seats(["src/main.ts"])).toEqual([])
  expect(await seats(files(8))).toEqual([])
  expect(await seats(files(9))).toEqual(["independent"])
  // Tests, docs and lockfiles do not make a change big.
  const beside = files(12, (n) => `tests/part-${n}.test.ts`)
  expect(await seats([...beside, ...files(9, (n) => `docs/${n}.png`), "bun.lock"])).toEqual([])
  // What runs or is installed is code, wherever it stands and whatever it is called.
  const code = ["requirements.txt", "docs/requirements.txt", "native/CMakeLists.txt"]
  expect(await seats([...files(6, (n) => `docs/site/${n}.ts`), ...code])).toEqual(["independent"])
  expect(await seats(["src/main.ts"], { text: "x()\n".repeat(401) })).toEqual(["independent"])
  const both: Awaited<ReturnType<typeof seats>> = ["independent", "security"]
  expect(await seats(["src/auth/session.ts"])).toEqual(both)
  expect(await seats([".github/workflows/ci.yml"])).toEqual(both)
  for (const place of ["docs/site/api/billing/webhook.ts", "test/auth/login.ts", "spec/token.rb"])
    expect([place, await seats([place])]).toEqual([place, both])
  const plan = TASK_PLAN.replace("**Trust boundary:** none", "**Trust boundary:** a webhook")
  expect(await seats(["src/main.ts"], { plan })).toEqual(both)
})

test.concurrent("the person's setting and words count over the size of a change", async () => {
  const sensitive = ["src/auth/session.ts"]
  expect(await seats(sensitive, { mode: "off" })).toEqual(["security"])
  expect(await seats(sensitive, { mode: "off", words: ["-security"] })).toEqual([])
  expect(await seats(["src/main.ts"], { mode: "always" })).toEqual(["independent"])
})

type Reply = {
  kind: string
  say: string
  start?: { name: string; brief_file: string }[]
  atWork?: string[]
  missing?: { id: string; what: string }[]
}

/** A task with `file` built, and its agent at `done`. */
async function built(config: Parameters<typeof writeConfig>[1], file?: string) {
  const w = await world()
  await writeConfig(w.ctx, config)
  const plan = TASK_PLAN.replace("`bun test`", "`true`")
  const task = await approve(w, (await planned(w, plan)).task.slug)
  if (file !== undefined) await Bun.write(`${w.cwd}/${file}`, "x()\n")
  const chat = await agentChat(w.root, w.cwd, [], { QUALITYLAYER_HOME: w.ctx.home })
  unwrap(await nextCmd(chat, []))
  const done = async (...args: string[]) => unwrap(await doneCmd(chat, args)) as Reply
  /** Hands in `words` with the command its brief gives. */
  const answer = async (brief: string, words: string) => {
    const text = await Bun.file(brief).text()
    const [, id = "", , judge] = / verdict (\S+) --task \S+( --judge "([^"]+)")?/.exec(text) ?? []
    await Bun.write(`${w.root}/answer.txt`, words)
    const by = judge === undefined ? [] : ["--judge", judge]
    unwrap(await verdictCmd(chat, [id, "--file", `${w.root}/answer.txt`, ...by]))
  }
  const page = () => Bun.file(`${task.dir}/03-verify.md`).text()
  return { ...w, slug: task.slug, chat, done, answer, page }
}

test.concurrent("with helpers set to this session its own reading proves nothing and is never called fresh", async () => {
  const w = await built(
    {
      independentReview: { enabled: true, mode: "always" },
      models: { "claude-code": { helpers: "session" } },
    },
    "src/main.ts",
  )
  const brief = (await w.done()).start?.[0]?.brief_file ?? ""
  await w.answer(brief, "1 pass: read it\n2 pass: read it\nbugs: none\n")
  expect(await w.done()).toMatchObject({
    kind: "missing",
    missing: [{ id: "point:1" }, { id: "point:2" }],
  })
  // Another repository that lies in the checkout is no part of the code, and in nobody's way.
  await w.git("init", "-q", "clone")
  await w.git("-C", "clone", "commit", "-qm", "theirs", "--allow-empty")
  for (const point of ["1", "2"])
    unwrap(await evidenceCmd(w.chat, ["add", "--point", point, "--", "true"]))
  expect((await w.done()).kind).toBe("ready")
  const [result] = (await readEvents(w.ctx, await w.load(w.slug))).filter(
    ({ event }) => event === "verify_result",
  )
  expect(result).toMatchObject({ independent: false, judge: "the session that built it" })
  expect(await w.page()).toContain("Read by the session that built it")
  expect(await w.page()).not.toMatch(/Independent review:|passed the independent review/)

  // A wish in the chat is dealt with once the code moved; after the approval nothing is left to run.
  const decide = async (typed: string, ...decision: string[]) => {
    const chat = await agentChat(w.root, w.cwd, [typed], { QUALITYLAYER_HOME: w.ctx.home })
    unwrap(await gateCmd(chat, ["decide", ...decision, "--asked", typed]))
  }
  await decide("bitte freundlicher", "changes", "A kinder greeting")
  expect((await w.done()).missing).toMatchObject([{ what: expect.stringContaining("kinder") }])
  const before = await w.load(w.slug)
  const asked = (await pointStates(w.ctx, before))[1]?.point.outcome ?? ""
  const on = await takenOn(w.ctx, before)
  const picture = { run: "build", mode: "scripted", kind: "picture", point: 2, asked } as const
  const png = await Bun.file(
    join(import.meta.dir, "../../app/src-tauri/icons/usage/pi.png"),
  ).bytes()
  await recordEvidence(w.ctx, before, { ...picture, ...on }, png)
  await Bun.write(`${w.cwd}/src/main.ts`, "y()\n")
  // A picture of the code before that still counts, and is never called plainly proven.
  expect((await proofRows(w.ctx, await w.load(w.slug)))[1]).toMatchObject({
    state: "proven",
    words: "Proven earlier",
    otherwise: "Shown in a picture from before the last change",
  })
  // A point put before the others renumbers them, and a picture still shows the one it was taken for.
  const plan = `${before.dir}/01-plan.md`
  const words = await Bun.file(plan).text()
  await Bun.write(plan, words.replace(/^1\. .*\n/m, "1. Something new.\n$&"))
  expect((await pointStates(w.ctx, before))[2]?.state).toBe("proven")
  await Bun.write(plan, words)
  // A small wish calls no reader back, and the person hears which file nobody read again.
  expect(await w.done()).toMatchObject({
    kind: "ready",
    say: expect.stringContaining("Changed after the review: src/main.ts"),
  })
  await decide("passt so", "approve")
  expect(await w.done("--prove", "1: false")).toMatchObject({
    kind: "ready",
    say: expect.stringContaining("nothing is"),
  })
  // The proof they approved by stays as they saw it.
  const proof = join((await w.load(w.slug)).dir, "records/point-1.txt")
  expect(await Bun.file(proof).text()).toContain("exit 0")
})

test.concurrent("what another session committed beside the task is not its change, and an empty one says so", async () => {
  const w = await built({ independentReview: { enabled: false, mode: "off" } })
  const session = { repo: w.repo, key: "s1", task: w.slug, cwd: w.cwd }
  await recordEdits(w.ctx, { ...session, paths: ["taken-back.ts"] })
  const commit = async (path: string) => {
    await Bun.write(`${w.cwd}/${path}`, "added()\n")
    await w.git("add", path)
    await w.git("commit", "-qm", `Add ${path}`)
    return w.git("rev-parse", "HEAD")
  }
  const theirs = {
    task: "another",
    files: {},
    commits: { [await commit("theirs.ts")]: Date.now() },
  }
  await Bun.write(join(editsDir(w.ctx, w.repo.id), "s2.json"), JSON.stringify(theirs))
  for (const point of ["1", "2"])
    unwrap(await evidenceCmd(w.chat, ["add", "--point", point, "--", "true"]))
  // The page is all the result there is: it is asked for before the person is.
  expect((await w.done()).missing).toMatchObject([{ id: "page" }])
  const opened = await w.done("--leave", "page", "--why", "The README says it.")
  expect(opened.kind).toBe("ready")
  for (const text of [opened.say, await w.page()]) expect(text).toContain("Nothing was changed")
  expect(opened.say).toContain("nobody read that for this task: theirs.ts")
  // One no session's record names, as the person or a generator makes it, is read and named as unsure.
  await commit("generated.ts")
  const task = await w.load(w.slug)
  expect(await buildOwnPaths(w.ctx, task)).toEqual(["generated.ts"])
  expect(await commitsSection(w.ctx, task)).toMatch(/No record says(?:.|\n)*Add generated\.ts/)
})

test.concurrent("a finding left open and a reviewer that never answers reach the person with their reasons", async () => {
  const w = await built({ independentReview: { enabled: true, mode: "auto" } }, "src/auth/login.ts")
  // The independent reader starts before anything is checked; security waits for the scans.
  const { start: early = [], say: due } = await w.done()
  expect(early.map(({ name }) => name)).toEqual(["Independent review"])
  expect(due).toContain("checks and scans run while it reads")
  const { start = [] } = await w.done()
  expect(start.map(({ name }) => name)).toEqual(["Security review"])
  const [first, second] = [...early, ...start]
  // The task's text is long gone by now: how the person's page is drawn comes when it is due.
  const pageDue = "`qualitylayer artifact new page-verify`) is the pull request"
  expect(due).toContain(pageDue)
  const bug = `bug src/main.ts:4 the greeting is doubled${", also for a guest".repeat(20)}`
  const hole = "bug security src/names.ts:7 the name goes into the SQL as it is"
  // An answer that does not say whether there is a bug is not taken: its reviewer hands it in again.
  const passes = "1 pass: ran it\n2 pass: ran it\n"
  const unsure = w.answer(first?.brief_file ?? "", `${passes}Anybody can log in.\n`)
  await expect(unsure).rejects.toThrow("`bugs: none` on a line of its own")
  const states = await pointStates(w.ctx, await w.load(w.slug))
  expect(states.map(({ state }) => state)).toEqual(["not-shown", "not-shown"])
  await w.answer(first?.brief_file ?? "", `${passes}${bug}\n${hole}\n`)
  expect(await Bun.file(second?.brief_file ?? "").text()).toContain("keep people's data and access")

  // What a factory's stage takes is refused here, and so is what \`done\` does not know.
  for (const args of [
    ["--attempt", "s1-x", "--not-run", "declined"],
    ["--skip", "security"],
  ])
    expect(await doneCmd(w.chat, args)).toMatchObject({ ok: false, error: { code: "bad_args" } })
  // What is known already is named while somebody still reads.
  const waiting = await w.done()
  expect(waiting).toMatchObject({ kind: "review", start: [], missing: [{}, {}] })
  // Its place in Code says the same, whole: open until the agent fixed it, or left it with a reason.
  const inCode = async () =>
    lineFindings(w.ctx, await w.load(w.slug), ["src/main.ts", "src/names.ts"])
  expect((await inCode()).map(({ state }) => state)).toEqual(["open", "open"])
  const id = /^(review:\S+) · Security review/.exec(waiting.atWork?.[0] ?? "")?.[1] ?? ""
  expect(waiting.say).toContain("--leave")
  expect(waiting.say).not.toContain(pageDue)

  const found = await w.done("--leave", id, "--why", "The model declined it.")
  const [plainly = "", security = ""] = (found.missing ?? []).map(({ id: open }) => open)
  expect([found.kind, found.missing?.length]).toEqual(["missing", 2])
  await w.done("--leave", plainly, "--why", "They asked for it twice.")
  const opened = await w.done("--leave", security, "--why", "The driver has no other way.")
  expect(opened.kind).toBe("ready")
  expect(opened.say).toContain(pageDue)
  const task = await w.load(w.slug)
  const request = await describeChange(w.ctx, task)
  for (const text of [opened.say, await w.page(), request]) {
    expect(text).toContain("Security review did not run: The model declined it.")
    expect(text).toMatch(/main\.ts:4 the greeting is doubled.*They asked for it twice\./)
  }
  // A security bug is counted there whoever found it, and told whole to the person.
  expect(opened.say).toMatch(/names\.ts:7 the name goes into the SQL.*The driver has no other way/)
  expect(request).toContain("1 security finding, described in the task's review")
  expect(request).not.toMatch(/names\.ts|SQL|driver/)
  const lanes = await reviewLanes(w.ctx, task)
  expect(lanes.map(({ id: lane, state, notRun }) => [lane, state, notRun !== undefined])).toEqual([
    ["security", "done", true],
    ["judge", "fail", false],
  ])

  // It answers after all. The person reads its finding whole; a request others may read only counts it.
  await w.answer(second?.brief_file ?? "", "bug critical src/auth/login.ts:9 prints the token\n")
  const [late = ""] = ((await w.done()).missing ?? []).map(({ id: open }) => open)
  expect((await w.done("--leave", late, "--why", "Fixed next week.")).say).toContain("the token")
  expect(await w.page()).toContain("prints the token")
  const told = await describeChange(w.ctx, await w.load(w.slug))
  expect(told).toContain("- 2 security findings, described in the task's review")
  expect(told).not.toMatch(/token|did not run/)

  // A sensitive file that moved is read again, by the security reviewer alone. What it finds smaller holds
  // nothing up, is no secret, and calls nobody back once its file changed.
  await Bun.write(`${w.cwd}/src/main.ts`, "x()\n")
  await Bun.write(`${w.cwd}/src/auth/login.ts`, "y()\n")
  const again = await w.done()
  expect(again.start?.map(({ name }) => name)).toEqual(["Security review"])
  expect(again.say).toContain("Changed since the last round: src/auth/login.ts\n")
  const small =
    "bug low src/main.ts:2 a signed-in session outlives the reset\nnote read all of it\n"
  await w.answer(again.start?.[0]?.brief_file ?? "", small)
  const named = await w.done()
  expect(named.kind).toBe("ready")
  expect(named.say).toContain("Security review: low src/main.ts:2 a signed-in session")
  expect(named.say).toContain("Changed after the review: src/main.ts")
  expect((await w.done()).say).not.toContain("outlives the reset")
  expect(await w.page()).toMatch(/- Smaller findings:\n {2}- Security review: low src\/main\.ts:2/)
  const securityLane = async () =>
    (await reviewLanes(w.ctx, await w.load(w.slug))).find(({ id: lane }) => lane === "security")
  expect(await securityLane()).toMatchObject({
    result: expect.stringContaining("1 smaller finding"),
    found: expect.arrayContaining(["low src/main.ts:2 a signed-in session outlives the reset"]),
  })
  const counted = await describeChange(w.ctx, await w.load(w.slug))
  expect(counted).toContain("- 1 smaller security finding, described in the task's review")
  expect(counted).not.toContain("outlives the reset")
  await Bun.write(`${w.cwd}/src/main.ts`, "z()\n")
  const fixed = await w.done()
  expect(fixed.kind).toBe("ready")
  expect(fixed.say).not.toContain("outlives the reset")
  expect((await securityLane())?.result).not.toContain("smaller")

  // What was left is fixed after all: the reason goes, and nobody is called back. An id nobody left takes
  // nothing back.
  const gone = await doneCmd(w.chat, ["--fixed", "finding:0"])
  expect(gone).toMatchObject({
    error: { message: expect.stringContaining("finding:0 is not open") },
  })
  expect(await w.page()).toContain("the greeting is doubled")
  const cleared = await w.done("--fixed", plainly)
  expect(cleared.kind).toBe("ready")
  for (const words of [cleared.say, await w.page()])
    expect(words).not.toContain("the greeting is doubled")
  expect(cleared.say).toContain("--fixed")
  expect(await inCode()).toMatchObject([
    { file: "src/main.ts", line: 4, state: "fixed", what: bug.replace("bug ", "") },
    { file: "src/names.ts", line: 7, state: "kept", reason: "The driver has no other way." },
  ])

  // Code health is shown and never missing.
  await installFakeQlty(w.ctx)
  await Bun.write(`${w.cwd}/src/main.ts`, "z()\n// hint 20 greet\n// hint 30 greet\n")
  expect((await w.done()).kind).toBe("ready")
  expect(await w.page()).toContain("2 code health hints in one file")
})
