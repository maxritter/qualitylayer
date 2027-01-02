// A factory with several ways in words: the run waits until its agent names one, takes only a declared
// one, keeps why, runs the project's checks also without a Plan, and stops at the final approval
// whichever way it took.

import { afterAll, expect, test } from "bun:test"
import { rm } from "node:fs/promises"
import { join } from "node:path"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { nextCmd } from "../../src/cli/commands/next.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { verdictCmd } from "../../src/cli/commands/verdict.ts"
import { taskCandidate } from "../../src/core/factory-runtime/candidate-digest.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { recordEdits } from "../../src/core/git/session-edits.ts"
import { taskAbandon } from "../../src/core/next.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { installFakeQlty } from "../helpers/fakeQlty.ts"
import { cleanWorlds, unwrap, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

const approval = (id: string, final: string, next: string) => `
      gates: { ${id}: { prompt: Is it right?, outputs: Approve., x-qualitylayer: { kind: approve${final} } } }
      to:
        - { stage: implement, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: ${id} } }
        - { stage: ${next}, when: Approved., x-qualitylayer: { fact: gate.approved, gate: ${id} } }`

const WAYS = `schemaVersion: "0.2.0"
name: Ways
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: task
  checks: { suites: { simple: { label: Simple, steps: [{ id: short, run: "test ! -f red.txt", required: true, onFail: loop-to-implement }] } } }
blueprint:
  worker: lead
  start:
    to:
      - { stage: implement, when: A small fix in one place. }
      - { stage: plan, when: Everything else. }
  stages:
    plan:
      displayName: Plan
      worker: lead
      prompt: Say what changes.${approval("plan", "", "implement")}
      x-qualitylayer: { surface: plan }
    implement:
      displayName: Implement
      worker: lead
      prompt: Build it.
      to: look
      x-qualitylayer: { surface: build }
    look:
      displayName: Look again
      worker: lead
      prompt: Is it simple?
      to:
        - { stage: implement, when: Red., x-qualitylayer: { fact: suite.failed } }
        - { stage: implement, when: It can be simpler. }
        - { stage: verify, when: It is simple. }
      x-qualitylayer: { surface: stage, suite: simple, loop: { maxRounds: 2 } }
    verify:
      displayName: Verify
      worker: lead
      prompt: Show it.${approval("final", ", final: true", "end")}
      x-qualitylayer: { surface: verify }
`

/** The factory in the person's own folder, and a task on it that waits for its way. */
async function started(yaml = WAYS) {
  const w = await world()
  await installFakeQlty(w.ctx)
  await Bun.write(join(w.cwd, "package.json"), '{ "scripts": { "test": "node --version" } }\n')
  await w.git("add", "-A")
  await w.git("commit", "-qm", "a test command")
  const own = join(w.ctx.home, "factories", "ways")
  await Bun.write(join(own, "factory.yaml"), yaml)
  const worker = (name: string, role: string, uses: string) =>
    Bun.write(
      join(own, "workers", name, "worker.md"),
      `---\nworkerRole: ${role}\ndescription: Works.\nx-qualitylayer: { uses: ${uses} }\n---\n\nDo it.\n`,
    )
  await worker("lead", "foreman", "ql/builder")
  if (yaml.includes("worker: reader"))
    await worker("reader", "review", "ql/reviewer, readOnly: true")
  const reply = unwrap(await startTaskCmd(w.ctx, ["Say hello", "--factory", "ways", "--app"]))
  const { task: slug } = reply as { task: string }
  const run = async () => {
    const now = await readTaskFactoryRun(w.ctx, (await w.load(slug)).runtimeDir)
    if (!now) throw new Error("Missing run")
    return now
  }
  const done = async (...args: string[]) => {
    const said = await doneCmd(w.ctx, args)
    return said.ok ? (said.data as Record<string, string>) : said.error.message
  }
  const next = async () => unwrap(await nextCmd(w.ctx, []))
  return { w, reply: JSON.stringify(reply), slug, run, done, next }
}

const WAY_LINES =
  "`implement` (Implement): A small fix in one place. (without the approval in Plan)\n- `plan` (Plan): Everything else."

test.concurrent("a small fix goes past the Plan with a reason, a red check comes before a named way, and the final approval stays", async () => {
  const { w, reply, slug, run, done, next } = await started()
  expect(JSON.parse(reply).message).toContain(WAY_LINES)
  const brief = await factoryCmd(w.ctx, ["list", "--brief"])
  expect(brief.ok && brief.terminalText).toContain(
    "ways: Ways Asks you at Plan (unless: A small fix in one place), Verify.",
  )
  expect(await next()).toMatchObject({ stage: "plan", message: expect.stringContaining(WAY_LINES) })
  expect(await done()).toContain(WAY_LINES)
  expect(await done("--to", "verify", "--why", "It is done.")).toContain(WAY_LINES)
  const begun = ["--to", "implement", "--why", "One line in app.ts."]
  expect(await done(...begun)).toMatchObject({ stage: "Implement", then_do: "qualitylayer done" })
  expect(await run()).toMatchObject({
    executingStageId: "implement",
    startTaken: { to: "implement", reason: "One line in app.ts." },
  })
  // Said twice, it never ends the stage it led to.
  expect(await done(...begun)).toContain("nothing was ended")
  expect((await next()).message).toContain("build it and test it")

  await Bun.write(join(w.cwd, "app.ts"), "export const one = 2\n")
  await Bun.write(join(w.cwd, "red.txt"), "")
  expect(await done()).toMatchObject({ stage: "Look again" })
  const on = ["--to", "verify", "--why", "It is one line."]
  expect(await done(...on)).toMatchObject({ stage: "Implement" })
  await rm(join(w.cwd, "red.txt"))
  const back = ["--to", "implement", "--why", "The name says nothing."]
  await done()
  expect(await done(...back)).toMatchObject({ stage: "Implement" })
  await done()
  expect(await done(...back)).toContain("is used up")
  // Nobody approved a command beforehand: the project's own run, and the review names them.
  const ran = expect.stringContaining("The project's checks that ran: `npm run test`.")
  expect(await done(...on)).toMatchObject({ kind: "ready", say: ran })
  const result = Bun.file(join((await w.load(slug)).dir, "03-verify.md"))
  expect(await result.text()).toContain("- `npm run test`: passed")
  expect((await run()).attempts.flatMap((each) => each.transitionTaken?.reason ?? [])).toEqual([
    "Routed via always",
    "Routed via suite.failed",
    "Routed via always",
    "The name says nothing.",
    "Routed via always",
    "It is one line.",
  ])
  const chat = await agentChat(w.root, w.cwd, ["ship it"], {
    QUALITYLAYER_HOME: w.ctx.home,
    QUALITYLAYER_TASK: slug,
  })
  expect((await w.load(slug)).stage).toBe("verify")
  unwrap(await gateCmd(chat, ["decide", "approve", "--asked", "ship it"]))
  expect((await w.load(slug)).stage).toBe("shipped")
}, 60_000)

test.concurrent("one `done` that ends a stage and is sent back by the checks after it leaves the task where its run is", async () => {
  const look = WAYS.slice(WAYS.indexOf("      to:\n        - { stage: implement, when: Red."))
  const { w, slug, run, done } = await started(
    WAYS.replace(
      look.slice(0, look.indexOf("    verify:")),
      `      to: checks
      x-qualitylayer: { surface: stage }
    checks:
      displayName: Checks
      worker: lead
      prompt: Runs alone.
      to:
        - { stage: implement, when: Red., x-qualitylayer: { fact: suite.failed } }
        - { stage: verify, when: Green., x-qualitylayer: { fact: suite.passed } }
      x-qualitylayer: { surface: checks, suite: simple, loop: { maxRounds: 2 } }
`,
    ),
  )
  await done("--to", "implement", "--why", "One line in app.ts.")
  await Bun.write(join(w.cwd, "app.ts"), "export const one = 2\n")
  await Bun.write(join(w.cwd, "red.txt"), "")
  const at = async () => (await run()).executingStageId
  while ((await at()) === "implement") await done()
  expect(await at()).toBe("look")
  const { then_do } = (await done()) as { then_do: string }
  const attempt = / --attempt (\S+)/.exec(then_do)?.[1] ?? ""
  expect(await done("--attempt", attempt)).toMatchObject({ stage: "Implement" })
  expect((await w.load(slug)).stage).toBe("implement")
}, 60_000)

test.concurrent("the other way stops at the Plan's approval, and a task nobody began can be given up", async () => {
  const { done } = await started()
  // The Plan ends with its page, so nobody could name a way there.
  const gates = WAYS.slice(WAYS.indexOf("\n      gates: { plan"), WAYS.indexOf("\n      x-qual"))
  const to =
    "\n      to: [{ stage: implement, when: Small. }, { stage: look, when: Nothing to do. }]"
  await expect(started(WAYS.replace(gates, to))).rejects.toThrow("this stage ends with its page")

  expect(await done("--to", "plan", "--why", "It changes three screens.")).toMatchObject({
    stage: "Plan",
    then_do: "qualitylayer gate open plan",
  })
  expect(await done()).toContain("once the person approves it")
  const other = await started()
  unwrap(await taskAbandon(other.w.ctx))
  expect((await other.w.load(other.slug)).stage).toBe("abandoned")
  expect((await other.run()).status).toBe("cancelled")
})

test.concurrent("a check counts for the checkout it ran on: another session's file brings it once more, and never in a circle", async () => {
  // The change uses a file another session works on. While `hold` lies there, the check waits in the middle.
  const uses = `echo x >> ../runs; while [ -f ../hold ]; do touch ../waits; sleep 0.05; done; ! grep -q broken theirs.ts`
  const { w, done } = await started(
    WAYS.replace('"test ! -f red.txt"', JSON.stringify(uses)).replace(
      "x-qualitylayer: { surface: verify }",
      "x-qualitylayer: { surface: verify, suite: simple }",
    ),
  )
  const theirs = async (text: string) => {
    await Bun.write(join(w.cwd, "theirs.ts"), text)
    const edit = { repo: w.repo, key: "s2", task: "another", cwd: w.cwd, paths: ["theirs.ts"] }
    await recordEdits(w.ctx, edit)
  }
  const lines = async (name: string) => (await Bun.file(join(w.root, name)).text()).length / 2
  const runs = () => lines("runs")
  // The project's own test goes by the same rule.
  const test = `echo x >> ${join(w.root, "tests")}`
  await Bun.write(join(w.cwd, "package.json"), JSON.stringify({ scripts: { test } }))
  await theirs("good()\n")
  await done("--to", "implement", "--why", "One line in app.ts.")
  await Bun.write(join(w.cwd, "app.ts"), "export const one = 2\n")
  await done()
  const opened = await done("--to", "verify", "--why", "It is one line.")
  expect(opened).toMatchObject({ kind: "ready", say: expect.stringContaining("theirs.ts") })
  expect(await done()).toMatchObject({ kind: "ready" })
  expect([await runs(), await lines("tests")]).toEqual([1, 1])

  await theirs("broken()\n")
  expect(JSON.stringify(await done())).toContain("fix what short found")
  expect(await lines("tests")).toBe(2)
  await theirs("good(2)\n")
  await Bun.write(join(w.root, "hold"), "")
  const reply = done()
  while (!(await Bun.file(join(w.root, "waits")).exists())) await Bun.sleep(50)
  // It moves again in the middle of the run: what this very call found still counts.
  await theirs("good(3)\n")
  await rm(join(w.root, "hold"))
  expect(await reply).toMatchObject({ kind: "ready" })
  expect(await runs()).toBe(3)
  await done()
  const tests = await lines("tests")
  await done()
  expect([await runs(), await lines("tests")]).toEqual([4, tests])
}, 60_000)

test.concurrent("another session's file and a change elsewhere start no reader again and take back no check", async () => {
  const reading = WAYS.replace(
    "  checks: {",
    `  reviews:
    tone: { kind: code, label: Tone, mode: always, worker: reader, required: true }
    logic: { kind: code, label: Logic, mode: always, worker: reader, required: true }
  checks: {`,
  )
    .replace("{ stage: verify, when: It is simple. }", "{ stage: read, when: It is simple. }")
    .replace(
      "    verify:\n",
      `    read:
      displayName: Read
      worker: lead
      prompt: Runs alone.
      to:
        - { stage: implement, when: A finding., x-qualitylayer: { fact: reviews.blocking } }
        - { stage: verify, when: Clear., x-qualitylayer: { fact: reviews.clear } }
      x-qualitylayer: { surface: reviews, parallel: [tone, logic] }
    verify:\n`,
    )
  const { w, slug, run, done } = await started(reading)
  await done("--to", "implement", "--why", "One line in app.ts.")
  await Bun.write(join(w.cwd, "app.ts"), "export const one = 2\n")
  await done()
  const handed = (await done("--to", "read", "--why", "It is one line.")) as unknown as {
    start: { brief_file: string }[]
  }
  expect(handed.start).toHaveLength(2)

  const code = async () => (await taskCandidate(w.ctx, await w.load(slug))).digest.combinedDigest
  const before = await code()
  await Bun.write(join(w.cwd, "theirs.ts"), "half(\n")
  const other = { repo: w.repo, key: "s2", task: "another", cwd: w.cwd, paths: ["theirs.ts"] }
  await recordEdits(w.ctx, other)
  expect(await code()).toBe(before)
  await Bun.write(join(w.cwd, "more.ts"), "export const more = 1\n")
  expect(await done()).toMatchObject({ kind: "review", start: [] })

  const answer = join(w.root, "answer.txt")
  for (const [at, words] of ["bug high app.ts:1 is wrong\n", "bugs: none\n"].entries()) {
    const brief = await Bun.file(handed.start[at]?.brief_file ?? "").text()
    await Bun.write(answer, words)
    const id = / verdict (\S+) --task /.exec(brief)?.[1] ?? ""
    unwrap(await verdictCmd(w.ctx, [id, "--file", answer]))
  }
  // What one found goes back to be fixed, although another file moved while they read.
  expect(await done()).toMatchObject({ kind: "stage", stage: "Implement" })
  await Bun.write(join(w.cwd, "app.ts"), "export const one = 3\n")
  await done()
  const second = await done("--to", "read", "--why", "It is one line.")
  expect(second).toMatchObject({ kind: "review", start: [{ name: "Tone" }] })
  expect((await run()).executingStageId).toBe("read")
}, 60_000)
