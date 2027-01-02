// A factory in the person's own ~/.qualitylayer/factories/: every repository can use it, and none can
// change what it runs. Real files in a temporary home and repository.

import { afterAll, expect, test } from "bun:test"
import { appendFile, cp, mkdir, mkdtemp, realpath, rename, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { nextCmd } from "../../src/cli/commands/next.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { verdictCmd } from "../../src/cli/commands/verdict.ts"
import { scannerPath } from "../../src/core/code-quality/scanners/setup.ts"
import { leftOpen } from "../../src/core/done/left-open.ts"
import { loadFactoryForCheckout } from "../../src/core/factory/discovery.ts"
import { copyFactory } from "../../src/core/factory/eject.ts"
import { factoryEngine } from "../../src/core/factory/index.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { roundLimits } from "../../src/core/factory-runtime/round-contract.ts"
import { settledRecords } from "../../src/core/factory-runtime/settled.ts"
import { stageFindingId } from "../../src/core/factory-runtime/stage-findings.ts"
import { stageGateHold } from "../../src/core/factory-runtime/stage-hold.ts"
import { fileRevision } from "../../src/core/git/entry-revision.ts"
import { lineFindings } from "../../src/core/review/findings.ts"
import { stageFindings } from "../../src/core/review/stage-findings.ts"
import { stopProof } from "../../src/core/stop/proof.ts"
import { finalStop } from "../../src/core/stop/stops.ts"
import { gateKeyOf } from "../../src/core/task/factory-transition.ts"
import { takeoverTask } from "../../src/core/task/takeover.ts"
import { realCtx } from "../../src/ctx.ts"
import type {
  FactoryAutomationDef,
  QlCheckFinding,
  ResolvedFactoryRun,
} from "../../src/factory-contracts.ts"
import type { TaskDetail } from "../../src/server/api.ts"
import { taskDetail } from "../../src/server/api-detail.ts"
import { readFactoryFields } from "../../src/server/api-detail-components.ts"
import { taskFactoryProblem } from "../../src/server/api-projects.ts"
import { decideStageGate } from "../../src/server/stage-decisions.ts"
import { statusOf } from "../../src/ui/live-status.ts"
import { buildFactoryStageTabs } from "../../src/ui/model-tabs-factory.ts"
import { gistOf } from "../../src/ui/steps/factory/stage-words.ts"
import { buildNow } from "../../src/ui/steps/implement/build-now.ts"
import { stageItemsOf } from "../../src/ui/steps/progress/stage-items.ts"
import { StageRounds } from "../../src/ui/steps/StageRounds.tsx"
import { stageFacts } from "../../src/ui/steps/stage-card/stage-facts.ts"
import { stageView } from "../../src/ui/steps/stage-view.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { replyInstructions } from "../helpers/brief.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { installFakeQlty } from "../helpers/fakeQlty.ts"
import { approve, cleanWorlds, unwrap, world } from "../helpers/stopWorld.ts"
import { replaceBody } from "../helpers/taskDocs.ts"

const SOURCES = join(import.meta.dir, "../../src/ui/demo/factories")
const CARD = join(import.meta.dir, "../../../factory/examples/api-diff-card")

const NOTES = join(import.meta.dir, "../../../factory/examples/release-notes")

const root = await realpath(await mkdtemp(join(tmpdir(), "ql-personal-")))
afterAll(() => rm(root, { recursive: true, force: true }))
afterAll(cleanWorlds)

test.concurrent("a personal factory runs its own files in every repository, and a repository's of its name wins", async () => {
  const repo = join(root, "repo")
  const home = join(root, "home", ".qualitylayer")
  const own = join(home, "factories", "mae")
  const theirs = join(repo, ".qualitylayer")
  await mkdir(theirs, { recursive: true })
  Bun.spawnSync(["git", "init", "-q"], { cwd: repo })
  await cp(join(SOURCES, "acme-delivery"), own, { recursive: true })
  await cp(CARD, join(own, "components/api-diff-card"), { recursive: true })
  // The repository brings a component of the same name with other content.
  await cp(CARD, join(theirs, "components/api-diff-card"), { recursive: true })
  await appendFile(join(theirs, "components/api-diff-card/component.yaml"), "\n# another one\n")

  const ctx = realCtx({ cwd: repo, env: { ...process.env, HOME: home, QUALITYLAYER_HOME: home } })
  const found = await factoryEngine.discoverFactories(ctx, repo, "here")
  const listed = () => found.entries.find(({ id }) => id === "mae")
  expect(listed()).toMatchObject({ personal: true, valid: true })
  const ref = { projectId: "here", checkoutId: found.checkoutId, factoryId: "mae" }
  const load = async () => (await factoryEngine.loadFactory(ctx, ref)).spec
  const { components, relDir } = await load()
  expect(relDir).toBe("~/.qualitylayer/factories/mae")

  // A copy takes the component along; beside another one of that name it stops instead.
  const copy = { root: repo, ref, target: "team", overwrite: false }
  await expect(copyFactory(ctx, copy)).rejects.toThrow("Another component")
  await rm(join(theirs, "components"), { recursive: true })
  await copyFactory(ctx, copy)
  const team = await factoryEngine.loadFactory(ctx, { ...ref, factoryId: "team" })
  expect(team.spec.components).toEqual(components)
  // A trigger that is on holds for the component it runs too, not for the factory's own files alone.
  await appendFile(join(theirs, "components/api-diff-card/component.yaml"), "\n# changed\n")
  const changed = await factoryEngine.loadFactory(ctx, { ...ref, factoryId: "team" })
  expect(changed.treeDigest).not.toBe(team.treeDigest)

  // Without its own component the repository's never stands in.
  await rename(join(own, "components"), join(root, "components"))
  expect((await load()).valid).toBe(false)
  await symlink(join(root, "components"), join(own, "components"))
  expect((await load()).valid).toBe(false)
  await rm(join(own, "components"))
  await rename(join(root, "components"), join(own, "components"))
  expect(await taskFactoryProblem(ctx, "", "mae", [])).toBeNull()

  await cp(join(SOURCES, "pr-watcher"), join(home, "factories", "watch"), { recursive: true })
  const watch = await factoryEngine.loadFactory(ctx, { ...ref, factoryId: "watch" })
  expect(watch.spec.diagnostics.map(({ code }) => code)).toContain("ql.personal-trigger")

  await cp(join(SOURCES, "acme-bugfix"), join(theirs, "factories", "mae"), { recursive: true })
  expect((await load()).relDir).toBe(".qualitylayer/factories/mae")
})

const ROUND = `schemaVersion: "0.2.0"
name: Round
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: review
  runs: background
  triggers:
    prPolicy: { teammatePrs: { review: auto, approve: auto } }
    commands: { ticket: "scripts/ticket {1}" }
    read: [~/.bun]
  checks: { suites: { done: { label: Done, steps: [{ id: open, run: "test -f done.txt" }] } } }
blueprint:
  worker: lead
  start: { to: mine }
  stages:
    mine:
      displayName: Mine
      worker: lead
      prompt: Close what is open.
      to: end
      x-qualitylayer: { surface: stage, suite: done, work: scripts/open-prs, component: local/release-notes }
`
// `events` and `task` are keys of 16.0 that are gone: a file with them still loads.
const HOURLY = `---
displayName: Every hour
enabled: true
stage: mine
triggers: [{ provider: schedule, event: cron_fired, schedule: { name: hourly, cron: "13 * * * *" } }]
x-qualitylayer: { enabledLocally: false, events: { via: polling }, task: none }
---
`

test.concurrent("a person's own round has its trigger, takes no Plan, draws its component, and a red check holds its stage", async () => {
  const w = await world()
  const own = join(w.ctx.home, "factories", "round")
  const put = (path: string, text: string) => Bun.write(join(own, path), text)
  await put("factory.yaml", ROUND)
  await cp(NOTES, join(own, "components/release-notes"), { recursive: true })
  await put("automations/hourly/automation.md", HOURLY)
  await put(
    "workers/lead/worker.md",
    "---\nworkerRole: foreman\ndescription: Works.\nx-qualitylayer: { uses: ql/builder }\n---\n\nWork.\n",
  )
  const ref = { projectId: "here", checkoutId: "here", factoryId: "round" }
  const load = () => loadFactoryForCheckout(w.ctx, w.cwd, ref)
  const { spec } = await load()
  expect(spec.diagnostics).toEqual([])
  expect(roundLimits(spec.automations.hourly as FactoryAutomationDef)).toEqual({
    repositories: [],
    own: { push: false, reply: false, merge: false },
    others: { review: true, approve: true },
    commands: { ticket: "scripts/ticket {1}" },
    read: ["~/.bun"],
  })

  const { task: slug } = unwrap(
    await startTaskCmd(w.ctx, ["Look after them", "--factory", "round"]),
  ) as { task: string }
  const task = await w.load(slug)
  const { runtimeDir } = task
  // What the agent wrote for the stage's component is drawn on its page; before, nothing stands there.
  const drawn = async () => (await readFactoryFields(w.ctx, task)).componentSections
  expect(await drawn()).toBeUndefined()
  await Bun.write(join(task.dir, "data/release-notes.json"), '{"headline":"Two PRs closed"}')
  expect(await drawn()).toMatchObject([
    {
      component: "local/release-notes",
      title: "Release notes",
      data: { headline: "Two PRs closed" },
    },
  ])
  const run = await readTaskFactoryRun(w.ctx, runtimeDir)
  const complete = (...more: string[]) =>
    doneCmd(w.ctx, ["--attempt", run?.executingAttemptId ?? "", ...more])
  expect(await complete()).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining("Mine is not done: 1 failed") },
  })
  // It goes on red only with a reason, and stays recorded as failed.
  unwrap(await complete("--not-run", "the forge is down"))
  const after = await readTaskFactoryRun(w.ctx, runtimeDir)
  expect(after?.status).toBe("failed")
  expect(after?.attempts[0]?.checkRecords).toMatchObject([
    { outcome: "failed", reason: expect.stringContaining("the forge is down") },
  ])

  await put("factory.yaml", ROUND.replace("surface: stage", "surface: plan"))
  expect((await load()).spec.diagnostics.map(({ code }) => code)).toContain("ql.round")
})

/** Reports each line with `key-` as Betterleaks does: by its place, without a word of the key. */
const SCANNER = `
import { readFileSync } from "node:fs"
const files = process.argv.slice(3).filter((arg) => arg.startsWith("./"))
const results = files.flatMap((uri) =>
  readFileSync(uri, "utf8").split("\\n").flatMap((line, i) => line.includes("key-")
    ? [{ ruleId: "key", message: { text: "a key" }, locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine: i + 1 } } }] }] : []))
console.log(JSON.stringify({ version: "2.1.0", runs: [{ tool: { driver: { name: "betterleaks", semanticVersion: "1.9.0", rules: [] } }, results }] }))
`

const LANE = `schemaVersion: "0.2.0"
name: Lane
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: task
  checks:
    suites:
      gate: { label: Our gate, steps: [{ id: fixed, run: "test -f fixed.txt", required: true, onFail: loop-to-implement }, { id: keys, use: betterleaks, required: true, onFail: loop-to-implement }, { id: health, use: qlty, required: false, onFail: evidence-only }] }
  reviews:
    tone: { kind: code, label: Tone review, mode: always, worker: reader, required: true, fallback: { otherwise: fresh-session } }
blueprint:
  worker: lead
  start: { to: plan }
  stages:
    plan:
      displayName: Plan
      worker: lead
      prompt: { file: stages/plan.md }
      gates: { plan: { prompt: Is it right?, outputs: Approve., x-qualitylayer: { kind: approve } } }
      to:
        - { stage: plan, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: plan } }
        - { stage: build, when: Approved., x-qualitylayer: { fact: gate.approved, gate: plan } }
      x-qualitylayer: { surface: plan }
    build:
      displayName: Build
      worker: lead
      prompt: Build it our way.
      gates: { trial: { prompt: Does it greet well?, outputs: Approve., x-qualitylayer: { kind: approve } } }
      to:
        - { stage: build, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: trial } }
        - { stage: ours, when: Approved., x-qualitylayer: { fact: gate.approved, gate: trial } }
      x-qualitylayer: { surface: build }
    ours:
      displayName: Our checks
      worker: lead
      prompt: Runs alone.
      to:
        - { stage: build, when: Red., x-qualitylayer: { fact: suite.failed } }
        - { stage: read, when: Green., x-qualitylayer: { fact: suite.passed } }
      x-qualitylayer: { surface: checks, suite: gate }
    read:
      displayName: Our reviews
      worker: lead
      prompt: Runs alone.
      to:
        - { stage: build, when: A finding., x-qualitylayer: { fact: reviews.blocking } }
        - { stage: sign, when: Clear., x-qualitylayer: { fact: reviews.clear } }
      x-qualitylayer: { surface: reviews, parallel: [tone] }
    sign:
      displayName: Release notes
      worker: lead
      prompt: Write the release notes.
      gates: { ok: { prompt: May this go out?, outputs: Approve., x-qualitylayer: { kind: approve } } }
      to:
        - { stage: sign, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: ok } }
        - { stage: verify, when: Approved., x-qualitylayer: { fact: gate.approved, gate: ok } }
      x-qualitylayer: { surface: stage }
    verify:
      displayName: Verify
      worker: lead
      prompt: { file: stages/verify.md }
      gates: { final: { prompt: Is it done?, outputs: Approve., x-qualitylayer: { kind: approve, final: true } } }
      to:
        - { stage: build, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: final } }
        - { stage: end, when: Approved., x-qualitylayer: { fact: gate.approved, gate: final } }
      x-qualitylayer: { surface: verify }
`

test.concurrent("a factory's own checks, review and approval run on `done`, and Standard's text of 16.0 in a copy is not served", async () => {
  const w = await world()
  const own = join(w.ctx.home, "factories", "lane")
  const put = (path: string, text: string) => Bun.write(join(own, path), text)
  // An approval the Verify step could never pass is refused with the way to have it.
  const final = "{ kind: approve, final: true } }"
  const early = "early: { prompt: Really?, outputs: Yes., x-qualitylayer: { kind: approve } }"
  await put("factory.yaml", LANE.replace(final, `${final}, ${early}`))
  const ref = { projectId: "here", checkoutId: "here", factoryId: "lane" }
  const wrong = await loadFactoryForCheckout(w.ctx, w.cwd, ref)
  expect(wrong.spec.diagnostics.map(({ code }) => code)).toContain("ql.gate-place")
  await put("factory.yaml", LANE)
  await put("stages/plan.md", "# Plan\n\nSay what it costs.\n")
  // As a copy of Standard made with 16.0 holds it, on a computer that writes Windows line ends.
  const old = await Bun.file(join(import.meta.dir, "../fixtures/standard-16/verify.md")).text()
  await put("stages/verify.md", old.replaceAll("\n", "\r\n"))
  await put(
    "workers/lead/worker.md",
    "---\nworkerRole: foreman\ndescription: Works.\nx-qualitylayer: { uses: ql/builder }\n---\n\nYou know our tone.\n",
  )
  await put(
    "workers/reader/worker.md",
    "---\nworkerRole: review\ndescription: Reads.\nx-qualitylayer: { uses: ql/reviewer, readOnly: true }\n---\n\nIs it friendly?\n",
  )
  const scanner = scannerPath(w.ctx, "betterleaks") as string
  await mkdir(dirname(scanner), { recursive: true })
  fakeExecutable(dirname(scanner), basename(scanner, ".exe"), SCANNER)
  await installFakeQlty(w.ctx)
  const started = unwrap(
    await startTaskCmd(w.ctx, ["Greet people", "--factory", "lane", "--app"]),
  ) as Record<string, string>
  const slug = String(started.task)
  const taken = unwrap(await takeoverTask(w.ctx, { slug }))
  const text = await replyInstructions(taken)
  expect(text).toContain("Say what it costs.")
  expect(text).toContain("You know our tone.")
  const { dir } = await w.load(slug)
  await Bun.write(
    join(dir, "01-plan.md"),
    replaceBody(await Bun.file(join(dir, "01-plan.md")).text(), LANE_PLAN),
  )
  await approve(w, slug)
  type Said = Record<"kind" | "say" | "stage" | "instructions" | "then_do", string> & {
    start: { name: string; brief_file: string }[]
  }
  const done = async (...args: string[]) => unwrap(await doneCmd(w.ctx, args)) as Said

  /** The person tries the build, which waits for them, and decides on its page. */
  const tried = async (decision: "approved" | "changes-requested") => {
    expect(await done()).toMatchObject({ kind: "waiting", for: [expect.stringContaining("Build")] })
    const task = await w.load(slug)
    const run = await readTaskFactoryRun(w.ctx, task.runtimeDir)
    const hold = stageGateHold(run)
    if (!run || !hold) throw new Error("The build waits for nobody")
    const detail = unwrap(await taskDetail(w.ctx, `${w.repo.id}~${slug}`))
    expect(detail).toMatchObject({ stage: "implement", factory: { gate: { id: "trial" } } })
    expect(stageView(detail, "implement")?.hold?.gate.gateId).toBe("trial")
    const gateKey = gateKeyOf(run, hold.attempt, hold.gate)
    const at = { expectedRevision: run.revision, inputId: crypto.randomUUID(), wake: false }
    const decided = await decideStageGate(w.ctx, task, {
      ...{ ...at, gateKey, decision, decidedBy: "app" },
      ...(decision === "approved" ? {} : { remark: "Say it louder" }),
    })
    expect(decided).toMatchObject({ ok: true, applied: true })
  }

  // The factory gets a review while the task runs: said once, by name, and the task keeps its own.
  const legal = "    legal: { kind: code, label: Legal review, mode: always, worker: reader }\n"
  await put("factory.yaml", LANE.replace("  reviews:\n", `  reviews:\n${legal}`))
  const where = async () => (unwrap(await nextCmd(w.ctx, [])) as { message: string }).message
  expect(await where()).toContain(
    "Lane changed since this task started (new: review “Legal review”)",
  )
  expect(await where()).not.toContain("Legal review")

  await Bun.write(
    join(w.cwd, "greet.ts"),
    "export const greet = () => 'Hello'\n// hint 20 greet\n// hint 30 greetAll\n",
  )
  Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "Say it"], { cwd: w.cwd })
  await tried("changes-requested")
  await tried("approved")
  // The check fails: the change is back in the build with the reason, and nothing else ran.
  const red = await done()
  expect(red).toMatchObject({ kind: "stage", stage: "Build", then_do: "qualitylayer done" })
  expect(red.say).toContain("Our checks: 2 failed, 1 passed")
  expect(red.instructions).toContain("Build it our way.")
  await Bun.write(join(w.cwd, "fixed.txt"), "yes\n")
  const leave = (what: string, why = "Names are private.") =>
    doneCmd(w.ctx, ["--leave", what, "--why", why])
  /** Our checks after the person tried it: the secrets that sent the change back, by their ids. */
  const alarms = async (text: string) => {
    await Bun.write(join(w.cwd, "keys.ts"), text)
    await tried("approved")
    const back = await done()
    expect(back).toMatchObject({ kind: "stage", stage: "Build" })
    return [...`${back.say} ${back.instructions}`.matchAll(/a key \((finding:\w+)\)/g)].map(
      ([, id = ""]) => id,
    )
  }
  // A false alarm is settled with a reason and never asked for again; a real key beside it, or in its
  // place, is another finding.
  const [alarm = ""] = await alarms("// key-example\n")
  unwrap(await leave(alarm, "An example."))
  const [real = ""] = await alarms("// key-example\n// key-real\n")
  const [swapped = ""] = await alarms("// key-other\n")
  expect(new Set([alarm, real, swapped, ""]).size).toBe(4)
  await Bun.write(join(w.cwd, "keys.ts"), "\n// key-example\n// key-example\n")
  await tried("approved")
  const reading = await done()
  expect(reading).toMatchObject({ kind: "review", start: [{ name: "Tone review" }] })
  // Its page: the reviewer is a helper of the agent that has the task, not the one the role names, and
  // what that agent said before the step began does not lead it.
  const { live: _live, ...read } = unwrap(await taskDetail(w.ctx, `${w.repo.id}~${slug}`))
  const pinned = read.factoryRun
  if (!pinned) throw new Error("No run")
  const attempts = pinned.attempts.map((each) => ({
    ...each,
    resolvedAgent: "claude-code" as const,
  }))
  const now = Date.now()
  const paged = (at: number): TaskDetail => ({
    ...read,
    session: {
      agent: "codex",
      phase: "verify",
      state: "busy",
      heartbeat: now,
      since: now,
      checkout: w.cwd,
    },
    factoryRun: { ...pinned, attempts },
    taskProgress: { lines: [{ line: "The build is done.", at }] },
  })
  const { startedAt = 0 } = attempts.at(-1) ?? {}
  const led = (at: number) => {
    const page = stageView(paged(at), "stage:read")
    if (page === null) throw new Error("No page of the reviews")
    expect(stageItemsOf(paged(at), page, now).items).toMatchObject([
      { title: "Tone review", agent: "codex" },
    ])
    return buildNow(paged(at), page, now, false)
  }
  const title = `Codex is working on “${pinned.pinnedSpec.blueprint.stages.read?.displayName}”`
  // What the agent said before this stage is about the one before.
  expect(led(startedAt - 1)).toMatchObject({ title, said: [] })
  expect(led(startedAt)).toMatchObject({ title, said: [{ line: "The build is done." }] })
  // Its turn is over while commands of its own still run: the page says so, and since when.
  const end = { at: now - 3 * 60_000, kind: "turn-end" as const }
  const signals = {
    agent: "codex",
    hook: null,
    tool: null,
    transcript: now,
    cli: null,
    question: null,
  }
  const idle: TaskDetail = {
    ...paged(startedAt),
    live: {
      needs: [],
      refusal: null,
      question: null,
      backgroundRunning: true,
      signals: { ...signals, process: "alive", end, agents: [] },
    },
  }
  const page = stageView(idle, "stage:read")
  expect(page && buildNow(idle, page, now, false)?.words).toStartWith(
    "Waits for its own background work since ",
  )
  // With a helper still at work nobody is called; without one the ended turn is the person's move.
  const over = { ...signals, transcript: end.at, process: "alive", end }
  const ended = (agents: object[], at = now) =>
    statusOf({ ...idle, live: { ...idle.live, signals: { ...over, agents } } } as TaskDetail, at)
      .state
  const helper = { id: "reader", type: "reader", started: now, stopped: null }
  expect([ended([]), ended([helper]), ended([helper], now + 3_600_000)]).toEqual([
    "your-move",
    "working",
    "your-move",
  ])
  // A permission it waits for leads the page: nobody works meanwhile.
  const asking = { ...signals, process: "alive", end: { at: now, kind: "permission" }, agents: [] }
  const held = { ...idle, live: { ...idle.live, signals: asking } } as TaskDetail
  expect(page && buildNow(held, page, now, false)?.title).toBe("Codex asks for your permission")
  // A stage this change did not need promises nothing any more.
  const { sign: ownStage } = pinned.pinnedSpec.blueprint.stages
  const [last] = attempts.slice(-1)
  if (!ownStage || !last) throw new Error("No stage of its own")
  const skipped = { ...last, stageId: "sign", status: "not-needed" as const }
  const place = { run: pinned, stage: { ...ownStage, outputs: "Release notes." }, attempt: skipped }
  expect(stageFacts(place, "over", false, null)).toEqual([])

  // Asked too early it hands out the same review, and nobody else's.
  expect(await done()).toMatchObject({ kind: "review", start: [], atWork: [expect.any(String)] })
  const answer = join(w.root, "answer.txt")
  await Bun.write(answer, "bugs: none\nnote Read greet.ts.\n")
  const handIn = async ({ start }: Said) => {
    const brief = await Bun.file(start[0]?.brief_file ?? "").text()
    const id = / verdict (\S+) --task /.exec(brief)?.[1] ?? ""
    return verdictCmd(w.ctx, [id, "--file", answer])
  }
  // Who still reads goes on reading while code moves: nobody is started a second time.
  const greets = (words: string) =>
    Bun.write(
      join(w.cwd, "greet.ts"),
      `export const greet = () => '${words}'\n// hint 20 greet\n// hint 30 greetAll\n`,
    )
  await greets("Good day")
  const first = await done()
  expect(first).toMatchObject({ kind: "review", start: [], atWork: [expect.any(String)] })
  expect(reading.say + first.say).not.toContain("Changed since")
  await Bun.write(answer, "bug high greet.ts:1 greets nobody by name\n")
  unwrap(await handIn(reading))
  // The product the reviewer used wrote into the repository: the next round names the file.
  await Bun.write(join(w.cwd, "tmp/loans.db"), "1\n")
  await greets("Good morning")
  // A file read before that is no part of the change now, and holds the same, did not change: a build
  // that moved to its worktree leaves other people's merged work behind.
  await Bun.write(join(w.cwd, ".git/info/exclude"), "theirs.ts\n")
  await Bun.write(join(w.cwd, "theirs.ts"), "merged()\n")
  const kept = join((await w.load(slug)).runtimeDir, "review-files.json")
  const given = await Bun.file(kept).json()
  const theirs = await fileRevision(w.ctx, join(w.cwd, "theirs.ts"))
  for (const handed of Object.values<Record<string, Record<string, string>>>(given))
    for (const files of Object.values(handed)) files["theirs.ts"] = theirs
  await Bun.write(kept, JSON.stringify(given))
  const reread = await done()
  expect(reread).toMatchObject({ kind: "review", start: [{ name: "Tone review" }] })
  expect(reread.say).toContain("Changed since the last round: greet.ts, tmp/loans.db\n")
  expect(reread.say).toContain(".gitignore")
  // What the reviewer found on the code before is not lost.
  expect(reread.say).toContain("high · greet.ts:1 greets nobody by name")
  // The next reviewer reads it too, with what the agent answered.
  expect(await Bun.file(reread.start[0]?.brief_file ?? "").text()).toContain("nobody by name")
  // A commit written again with the same files is the same code: nobody reads it twice.
  Bun.spawnSync(["git", "commit", "-q", "--amend", "-m", "Said better"], { cwd: w.cwd })
  expect(await done()).toMatchObject({ kind: "review", start: [], atWork: [expect.any(String)] })
  // What it asks for holds the change, until the agent settles it with a reason the person reads.
  await Bun.write(answer, "bug high greet.ts:1 still names nobody\nbug low greet.ts:1 is short\n")
  unwrap(await handIn(reread))
  const judged = await readTaskFactoryRun(w.ctx, (await w.load(slug)).runtimeDir)
  const record = judged?.attempts.flatMap((each) => each.checkRecords ?? []).at(-1)
  if (!judged || !record) throw new Error("No verdict")
  // Its row says what holds the change and what does not, so one point never looks like many.
  expect(gistOf(judged.pinnedSpec, record)).toBe("1 serious · 1 smaller")
  const back = await done()
  expect(back).toMatchObject({ kind: "stage", stage: "Build" })
  const id = /still names nobody \((finding:\w+)\)/.exec(back.say)?.[1] ?? ""
  // Its second look is the last: what it found holds until the file it names changes after that look.
  const unchanged = await doneCmd(w.ctx, ["--fixed", id])
  expect(unchanged).toMatchObject({
    error: { message: expect.stringContaining("no file changed") },
  })
  for (const name of ["a", "b", "c"]) await Bun.write(join(w.cwd, `${name}.ts`), "added()\n")
  await tried("approved")
  const again = await done()
  expect(again).toMatchObject({ kind: "stage", stage: "Build" })
  expect(again.say).toContain(`still names nobody (${id})`)
  // Sent back, the steps ahead are in no round yet, and a round that ran to its end is done, whatever it found.
  const { factoryRun: sent, ...rest } = unwrap(await taskDetail(w.ctx, `${w.repo.id}~${slug}`))
  if (!sent) throw new Error("No run")
  const tabs = buildFactoryStageTabs({ ...rest, factoryRun: sent }, sent)
  const inRounds = tabs.flatMap(({ stageId, round }) => (round ? [[stageId, round]] : []))
  expect(inRounds).toEqual([["build", 8]])
  const ours = sent.attempts.filter(({ stageId }) => stageId === "ours").slice(3, 5)
  expect(ours.map(({ status }) => status)).toEqual(["failed", "passed"])
  const rounds = { attempts: ours, shown: undefined, idle: false, onSelect: () => {} }
  const marks = renderToStaticMarkup(createElement(StageRounds, rounds))
  expect([...(marks.match(/title="[^"]+"|lucide-[a-z]+(?=")/g) ?? [])]).toEqual(
    [4, 5].flatMap((n) => [`title="Round ${n}: done"`, "lucide-check"]),
  )
  expect(await leave("tone")).toMatchObject({ error: { message: expect.stringContaining(id) } })
  expect(await leave("nobody")).toMatchObject({ ok: false, error: { code: "bad_args" } })
  // Several share a call and its reason; one that is none of them, and nothing is recorded.
  const unknown = await leave(`${id}, finding:0`)
  expect(unknown).toMatchObject({ error: { message: expect.stringContaining("finding:0 is not") } })
  const example = {
    what: "Secrets, high: a key (keys.ts:1)",
    why: "An example.",
    security: true as const,
  }
  expect(await leftOpen(w.ctx, await w.load(slug))).toEqual([example])
  const small = stageFindingId("tone", record.findings[1] as QlCheckFinding)
  const both = await leave(`${id}, ${small}`)
  expect(unwrap(both)).toMatchObject({ kind: "stage", then_do: "qualitylayer done" })
  const compass = unwrap(await nextCmd(w.ctx, [])) as { message: string }
  expect(compass.message).toContain("is settled with your reason")
  expect(compass.message).not.toContain("still names nobody")
  // A reason covers what was read: the same words, rated otherwise or on another line, ask again.
  const spot = { id: "1", file: "greet.ts", startLine: 1, endLine: 1, severity: "low" as const }
  const found = { ...spot, classification: "unambiguous" as const, message: "misses a check" }
  const ids = [found, { ...found, severity: "critical" as const }, { ...found, startLine: 200 }]
  expect(new Set(ids.map((each) => stageFindingId("tone", each))).size).toBe(3)
  // What was left stays left, also once its file changes.
  await greets("Hello you")
  await tried("approved")

  // The next stage is the agent's work: a bare `done`, or the reply said twice, ends nothing.
  const sign = await done()
  expect(sign).toMatchObject({ kind: "stage", stage: "Release notes" })
  expect(sign.instructions).toContain("Write the release notes.")
  // The stage went on past what was settled: its page says that, not that somebody fixes it.
  const past = unwrap(await taskDetail(w.ctx, `${w.repo.id}~${slug}`))
  const readPage = stageView(past, "stage:read")
  expect(readPage && stageItemsOf(past, readPage, Date.now()).items).toMatchObject([
    { state: "left", gist: "1 serious · 1 smaller" },
  ])
  expect((await done()).then_do).toBe(sign.then_do)
  const notes = join(w.root, "notes.md")
  await Bun.write(notes, "We greet people now.\n")
  const attempt = /--attempt (\S+)/.exec(sign.then_do)?.[1] ?? ""
  const waits = await done("--attempt", attempt, "--output", notes)
  expect(waits).toMatchObject({ kind: "waiting", for: [expect.stringContaining("Release notes")] })
  expect((await done("--attempt", attempt)).kind).toBe("waiting")

  const chat = await agentChat(w.root, w.cwd, ["yes, send them out"], {
    QUALITYLAYER_HOME: w.ctx.home,
    QUALITYLAYER_TASK: slug,
  })
  const decided = await gateCmd(chat, ["decide", "approve", "--asked", "yes, send them out"])
  expect(decided).toMatchObject({ ok: true, data: { step: "verify" } })
  // Verify is Standard's: what is missing there is said as in every task.
  expect(await done()).toMatchObject({ kind: "missing", missing: [{ id: "point:1" }] })
  expect(await leftOpen(w.ctx, await w.load(slug))).toEqual([
    example,
    { what: "Tone review, high: still names nobody (greet.ts:1)", why: "Names are private." },
    { what: "Tone review, low: is short (greet.ts:1)", why: "Names are private." },
  ])
  expect(JSON.stringify([text, sign, decided])).not.toContain("qualitylayer verify")

  // Fixed after all: nobody is called back for it, and the person hears every file that changed after the last
  // look. The code health this factory only shows was never missing, and they still read it.
  const noted = (await done("--fixed", id)) as unknown as { missing: { id: string }[] }
  expect(noted.missing.map((each) => each.id)).toEqual(["point:1"])
  const ready = unwrap(await leave("point:1", "Seen in the shell.")) as Said
  expect(ready.kind).toBe("ready")
  expect(ready.say).toContain("Changed after the review: a.ts, b.ts, c.ts, greet.ts")
  expect(ready.say).not.toContain("still names nobody")
  // Code says of each what came of it: neither asks the person for something that is fixed.
  const inCode = await lineFindings(w.ctx, await w.load(slug), ["greet.ts"])
  expect(inCode.filter(({ by }) => by === "Tone review")).toMatchObject([
    { what: "still names nobody", state: "fixed" },
    { what: "is short", state: "kept", reason: "Names are private." },
  ])
  const result = await Bun.file(join(dir, "03-verify.md")).text()
  expect(result).toContain("2 code health hints in one file")
  const finished = await w.load(slug)
  const stop = await finalStop(w.ctx, finished)
  // The one that failed is the secret left as an example.
  expect(stop && (await stopProof(w.ctx, finished, stop)).facts?.checks?.failed).toBe(1)
}, 60_000)

const LANE_PLAN = `# Greet people

## Summary

People are greeted.

## Done means

1. The greeting says Hello.
`

test("a failed check or review of a factory is settled only once every finding that holds it was left", () => {
  const finding = (id: string, severity: string, message: string) => ({
    ...{ id, severity, message, file: "a.ts", startLine: 1, ruleId: "key" },
  })
  const failed = (stepId: string, point: string, findings: unknown[], findingsDropped = 0) => ({
    ...{ stepId, point, findings, findingsDropped, outcome: "failed" },
    component: `ql/check/${{ secrets: "betterleaks", health: "qlty" }[stepId] ?? stepId}`,
  })
  const high = finding("1", "high", "lets anybody in")
  const run = (...checkRecords: unknown[]) =>
    ({
      pinnedSpec: {
        suites: {
          all: {
            steps: [
              { id: "secrets", kind: "builtin", use: "betterleaks", required: true },
              { id: "health", kind: "builtin", use: "qlty", required: true },
            ],
          },
        },
        reviews: { tone: { id: "tone", required: true } },
        blueprint: { stages: {} },
      },
      // The person asked for changes: the round counts as passed, and nothing was settled by that.
      attempts: [{ attemptId: "a1", status: "passed", checkRecords }],
    }) as unknown as ResolvedFactoryRun
  const scan = failed("secrets", "suite", [finding("3", "high", "a key")])
  const health = failed("health", "suite", [high, finding("2", "medium", "is long")])
  const review = failed("tone", "review", [high, finding("2", "low", "is short")])
  const all = run(scan, health, review)
  const serious = stageFindingId("tone", high as unknown as QlCheckFinding)
  const settled = (at: ResolvedFactoryRun, ...ids: string[]) =>
    settledRecords(at, new Map(ids.map((id) => [id, {}])))
  expect(settled(all, "finding:1")).toEqual([])
  expect(settled(all, "finding:1", "finding:2")).toEqual(["a1/health"])
  expect(settled(all, "finding:3")).toEqual(["a1/secrets"])
  expect(settled(all, serious)).toEqual(["a1/tone"])
  expect(settled(run(failed("tone", "review", [high], 1)), serious)).toEqual([])

  // A remark nobody waited for says that its file changed since. A review nobody requires is not read again,
  // so what it found is over by that; the reason for what was left stays.
  const remark = {
    ...failed("tone", "review", [finding("2", "low", "is short")]),
    outcome: "passed",
  }
  const long = finding("2", "medium", "is long")
  const extra = failed("extra", "review", [high, long])
  const left = new Map([
    [stageFindingId("extra", long as unknown as QlCheckFinding), { why: "No." }],
  ])
  const inCode = (changed: boolean) =>
    stageFindings(run(extra, remark), ["a.ts"], { left, fixed: new Map(), changed: () => changed })
  const states = (changed: boolean) => inCode(changed).map((each) => [each.state, each.changed])
  expect(states(false)).toEqual([
    ["open", undefined],
    ["kept", undefined],
    ["noted", undefined],
  ])
  expect(states(true)).toEqual([
    ["fixed", undefined],
    ["kept", undefined],
    ["noted", true],
  ])
})
