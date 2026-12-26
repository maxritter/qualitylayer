// The scripted run to shipped: a feature and a bug walked through the built binary with the verbs,
// the helpers stubbed as the other e2e tests do. Plan (`task start`, the Plan written, `plan draft`,
// `gate open plan`, the person's approval), Implement (`build start`: the cards written in
// agents/02-implement.md, one card added mid-way with no amendment, boxes ticked there, the Done
// means steps proved, `build done`), Verify (checks, security, the judge), the final approval and
// `ship`. The Plan is never written by the build; the task folder ends with exactly 01-plan.md,
// 02-implement.md and 03-verify.md plus agents/, research/, artifacts/, reviews/, records/ and
// evidence/; the pull request's body is 03-verify.md above Ship, and the approval opens the pull
// request through a fake `gh`.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, readdirSync, realpathSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { pullRequestBody } from "../../src/core/ship/pr-body.ts"
import { realCtx } from "../../src/ctx.ts"
import { approveInCockpit, type Decision } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { iterationBlock } from "../helpers/fixtures.ts"
import { CHECK_COMMANDS, commandArgs, runAgent, SECURITY_CLEAN } from "../helpers/scriptedAgent.ts"
import { PATTERN_LINE, PLAN_CONTRACT, TASK_CARDS } from "../helpers/taskDocs.ts"
import { type RunResult, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(240_000)

let repo: TmpRepo
let bugRepo: TmpRepo
afterAll(() => {
  repo?.cleanup()
  bugRepo?.cleanup()
})

const PASSING_TEST = 'import { test } from "bun:test"\n\ntest("built", () => {})\n'
const WHY = "The CLI could not say which build runs, so users could not report one."

/** The card the build adds mid-way: slice 2 gets one more task, the cards file is the one that says so. */
const ADDED_BOX = "- [ ] T4 Mention the flag in the README\n"
const ADDED_CARD = `#### T4
- **Objective:** Name --version in the README.
- **Files:** \`README.md\`
- **Trivial:** \`tests/cli.test.ts\` already snapshots the documented flags.
- **Done when:**
  - the README names --version
  - verify: \`bun test tests/cli.test.ts\`

`
/** A file another session commits on the build's branch: not part of this change. */
const OTHER_SESSION_FILE = "notes/other-session.txt"

const AMEND_NOTE = "A fourth task makes the README name the flag, which no card covered."

/** Verify's people's file with the reason an agent writes there when it draws no result page. */
function writeVerify(template: string): string {
  return template.replace(/^## Code$/m, () => `## Why\n\n${WHY}\n\n## Code`)
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex")

type Walk = {
  slug: string
  phases: string[]
  final: RunResult
  /** The replies that handed out Implement's work, in order. */
  builds: Record<string, unknown>[]
  /** The Plan's patterns as each reply that carried them gave them. */
  patterns: string[]
  /** The Plan's bytes once it was approved. */
  planApproved: string
  /** What `plan amend` said to the card the build added. */
  amendment: Record<string, unknown>
  /** What `card T2` answered while the build ran. */
  card: RunResult | null
  missingCard: RunResult | null
  /** The person's final approval, which chose to open the pull request. */
  approval: Decision | null
}

/**
 * The feature walked with the verbs: the scripted agent plans it to the stop before the build;
 * this build session then takes it from `build start` to `ship`, doing what each reply asks.
 */
async function walkFeature(): Promise<Walk> {
  const planned = await runAgent(repo, "add a --version flag")
  const walk: Walk = {
    slug: planned.taskSlug,
    phases: [...planned.phases],
    final: planned.final,
    builds: [],
    patterns: [],
    planApproved: "",
    amendment: {},
    card: null,
    missingCard: null,
    approval: null,
  }
  const stop = (final: RunResult): Walk => ({ ...walk, final })
  if (planned.final.json.stop !== "implement") return stop(planned.final)
  const slug = walk.slug
  const project = await resolveRepo(realCtx({ env: repo.env, cwd: repo.repo }))
  if (!project.ok) throw Error(project.error.message)
  const linked = await repo.run(["board", "link-task", "--ref", `${project.data.id}~${slug}`])
  expect(linked.json.ok).toBe(true)
  const dir = join(repo.repo, "docs", "plans", slug)
  walk.planApproved = await Bun.file(join(dir, "01-plan.md")).text()
  const run = async (args: string[]) => {
    const result = await repo.run(args)
    // A reply with a `then` would look like a promise to whoever awaits it.
    expect(result.json).not.toHaveProperty("then")
    if (typeof result.json.patterns === "string") walk.patterns.push(result.json.patterns)
    return result
  }
  const finishHelpers = async (data: Record<string, unknown>) => {
    for (const helper of (data.helpers ?? (data.helper ? [data.helper] : [])) as {
      id?: string
    }[]) {
      if (typeof helper.id !== "string") continue
      expect((await run(["progress", "done", "--agent", helper.id])).json.ok).toBe(true)
    }
  }
  let commits = 0
  let iteration = 0
  let added = false
  // The user starts the build in a fresh session: `build start`.
  let reply = await run(["build", "start", "--task", slug])
  for (let step = 0; step < 60; step++) {
    const data = reply.json
    if (data.ok !== true) return stop(reply)
    const phase = String(data.phase ?? "")
    if (walk.phases.at(-1) !== phase) walk.phases.push(phase)
    if (data.done === true) return stop(reply)
    const nextArgs = typeof data.then_do === "string" ? commandArgs(data.then_do) : ["next"]
    if (phase === "implement") {
      const cardsPath = String(data.record_in)
      // The build session cuts the cards from the approved Plan first, in the file the reply names.
      if ((await Bun.file(cardsPath).text()).includes("<!-- fill:")) {
        await Bun.write(cardsPath, TASK_CARDS)
        reply = await run(["brief", "implement"])
        continue
      }
      walk.builds.push(data)
      if (!added) {
        added = true
        // The cards are the build's own: ask for one, and for one that is not there.
        walk.card = await run(["card", "T2"])
        walk.missingCard = await run(["card", "T9"])
        // The build finds a task the cards lack: it adds the card there, and no amendment is needed.
        const cards = await Bun.file(cardsPath).text()
        await Bun.write(
          cardsPath,
          cards
            .replace("- [ ] T3 Document the flag\n", `- [ ] T3 Document the flag\n${ADDED_BOX}`)
            .replace("## Proof order", `${ADDED_CARD}## Proof order`),
        )
        walk.amendment = (
          await run(["plan", "amend", "--by", "agent", "--for", "T4", "--note", AMEND_NOTE])
        ).json
      }
      // Build every open task: tick its box in the cards, write the files, one commit.
      const cards = await Bun.file(cardsPath).text()
      await Bun.write(cardsPath, cards.replaceAll("- [ ] T", "- [x] T"))
      commits++
      await mkdir(join(repo.repo, "tests"), { recursive: true })
      await Bun.write(join(repo.repo, "src", `built-${commits}.ts`), "export const built = 1\n")
      await Bun.write(join(repo.repo, "tests", `built-${commits}.test.ts`), PASSING_TEST)
      const named = [...cards.matchAll(/\*\*Files:\*\*\s*(.+)/g)].flatMap((line) =>
        [...(line[1] ?? "").matchAll(/`([^`]+)`/g)].map((token) => token[1] as string),
      )
      for (const file of new Set(named)) {
        const path = join(repo.repo, file)
        await mkdir(join(path, ".."), { recursive: true })
        const there = await Bun.file(path).exists()
        await Bun.write(
          path,
          `${there ? await Bun.file(path).text() : file.endsWith(".test.ts") ? PASSING_TEST : ""}// built ${commits}\n`,
        )
      }
      await repo.git([
        "add",
        "--",
        `src/built-${commits}.ts`,
        `tests/built-${commits}.test.ts`,
        ...new Set(named),
        `docs/plans/${slug}`,
      ])
      await repo.git(["commit", "--quiet", "-m", `build ${commits}`])
      if (commits === 1) {
        // Another session commits on the same branch: a file no card names, no task ticked.
        await mkdir(join(repo.repo, "notes"), { recursive: true })
        await Bun.write(join(repo.repo, OTHER_SESSION_FILE), "another session's note\n")
        await repo.git(["add", "--", OTHER_SESSION_FILE])
        await repo.git(["commit", "--quiet", "-m", "notes from another session"])
      }
      // The build proves each Done means step once itself, on the built tree.
      const open = await run(["next"])
      for (const id of ((open.json.open as { steps?: string[] } | undefined)?.steps ?? []).map(
        String,
      )) {
        const proved = await run(["check", "step", id, "--", "bun", "test"])
        if (proved.json.ok !== true) return stop(proved)
      }
      reply = await run(["build", "done"])
      continue
    }
    if (phase === "verify") {
      if (data.quality_step !== undefined) {
        const path = String(data.record_in)
        await Bun.write(
          path,
          appendToSection(await Bun.file(path).text(), "Security", SECURITY_CLEAN),
        )
        await finishHelpers(data)
        reply = await run(nextArgs)
        continue
      }
      if (typeof data.assignment !== "string") {
        if (data.command !== undefined) {
          if (typeof data.command !== "string") throw new Error("Unexpected check command type")
          expect(CHECK_COMMANDS).toContain(data.command)
          const checked = await run(commandArgs(String(data.command)))
          if (checked.json.ok !== true) return stop(checked)
          expect(checked.json.passed ?? checked.json.ok).toBe(true)
        }
        reply = await run(nextArgs)
        continue
      }
      // The judge appends its iteration to the Verify record, with its evidence.
      iteration++
      const n = Number(data.iteration ?? iteration)
      const path = String(data.record_in)
      const evidence = String(data.evidence)
      const picture = `it${n}-runtime.txt`
      await mkdir(evidence, { recursive: true })
      await Bun.write(join(evidence, picture), `Scripted observation ${n}: expected output\n`)
      const block = iterationBlock(n, true, false, picture)
        // The judge also checks the task the build added.
        .replace(
          "- [PASS] dod T3: observed",
          "- [PASS] dod T3: observed\n- [PASS] dod T4: observed",
        )
        .replaceAll("all steps as expected", `all steps as expected — \`evidence/${picture}\``)
        .replace(
          "observed on the built binary",
          `observed on the built binary — \`evidence/${picture}\``,
        )
        .replace("unknown flag exits 1", `unknown flag exits 1 — \`evidence/${picture}\``)
        .replace(
          `### Iteration ${n}`,
          `### Iteration ${n}\n\n**Assignment:** ${String(data.assignment)}`,
        )
      await Bun.write(path, `${(await Bun.file(path).text()).trimEnd()}\n\n${block}`)
      await finishHelpers(data)
      await repo.git(["add", "--", `docs/plans/${slug}`])
      await repo.git(["commit", "--quiet", "-m", `verify: iteration ${n}`])
      reply = await run(nextArgs)
      continue
    }
    if (phase === "final") {
      if (typeof data.description_file === "string")
        await Bun.write(
          data.description_file,
          writeVerify(await Bun.file(data.description_file).text()),
        )
      if (typeof data.agents_document === "string" && typeof data.agents_template === "string")
        await Bun.write(
          data.agents_document,
          data.agents_template.replace(
            /(## Ship steps\n\n)<!-- fill:[\s\S]*?-->/,
            "$1The branch goes to main. The push and the merge stay with the release session.",
          ),
        )
      // The person approves the change and chooses to open the pull request: the App pushes the
      // branch and opens it before it answers; the agent then ships.
      walk.approval = await approveInCockpit(repo, { slug, ship: "pull-request" })
      if (walk.approval.status !== 200) return stop(reply)
      reply = await run(["ship", "--task", slug])
      continue
    }
    if (phase === "ship") {
      if (walk.phases.at(-1) !== "ship") walk.phases.push("ship")
      return stop(reply)
    }
    return stop(reply)
  }
  return stop(reply)
}

/** One walk of one task carries the feature's tests below: each looks at a part of what it left. */
let walk: Walk
/** The bug walked by the scripted agent alone, to shipped. */
let bug: Awaited<ReturnType<typeof runAgent>>
/** The pull request the fake `gh` opens. */
const PULL_URL = "https://github.com/acme/web/pull/7"
beforeAll(async () => {
  repo = await tmpRepo()
  await Bun.write(
    join(repo.home, ".qualitylayer", "config.json"),
    JSON.stringify({
      independentReview: { enabled: true, mode: "always" },
      securityScans: { enabled: true },
      secondOpinion: { enabled: true, plan: "risky", change: "risky" },
    }),
  )
  // The build lands on its own branch and pushes to a local bare origin; the `gh` on PATH keeps
  // every call with the text of the body file it was given, and never reaches GitHub.
  const origin = join(repo.root, "origin.git")
  await repo.git(["init", "--quiet", "--bare", origin], repo.root)
  await repo.git(["remote", "add", "origin", origin])
  await repo.git(["switch", "--quiet", "-c", "feature/version"])
  const bin = join(repo.root, "gh-bin")
  await mkdir(bin, { recursive: true })
  fakeExecutable(
    bin,
    "gh",
    `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
const args = process.argv.slice(2)
const file = args[args.indexOf("--body-file") + 1]
appendFileSync(${JSON.stringify(GH_LOG(repo.root))}, JSON.stringify({ args, body: args.includes("--body-file") ? readFileSync(file, "utf8") : null }) + "\\n")
const made = ${JSON.stringify(join(repo.root, "gh-created"))}
if (args[0] === "pr" && args[1] === "create") { writeFileSync(made, ""); console.log(${JSON.stringify(PULL_URL)}) }
else if (args[0] === "pr" && args[1] === "edit") process.exit(0)
else if (args[0] === "pr" && args[1] === "view" && existsSync(made))
  console.log(JSON.stringify({ number: 7, title: "t", url: ${JSON.stringify(PULL_URL)}, state: "OPEN", isDraft: false, headRefName: "feature/version", statusCheckRollup: [] }))
else process.exit(1)
`,
  )
  repo.env.PATH = `${bin}${delimiter}${repo.env.PATH}`
  walk = await walkFeature()
  bugRepo = await tmpRepo()
  await Bun.write(
    join(bugRepo.home, ".qualitylayer", "config.json"),
    JSON.stringify({
      independentReview: { enabled: true, mode: "always" },
      securityScans: { enabled: true },
    }),
  )
  bug = await runAgent(bugRepo, "unknown flags exit 0", { type: "bugfix", build: true })
}, 480_000)

const GH_LOG = (root: string) => join(root, "gh-calls.jsonl")

/** The `gh pr create` and `gh pr edit` calls, in order, each with the body file's text at that call. */
async function ghBodies(): Promise<{ args: string[]; body: string }[]> {
  const file = Bun.file(GH_LOG(repo.root))
  const lines = (await file.exists()) ? (await file.text()).trim().split("\n") : []
  return lines
    .map((line) => JSON.parse(line) as { args: string[]; body: string | null })
    .filter((call) => call.args[0] === "pr" && ["create", "edit"].includes(call.args[1] ?? ""))
    .map((call) => ({ args: call.args, body: call.body ?? "" }))
}

/** Every path in a folder, relative to it, folders included. */
function listing(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? [`${prefix}${entry.name}/`, ...listing(join(dir, entry.name), `${prefix}${entry.name}/`)]
      : [`${prefix}${entry.name}`],
  )
}

/** The text between a document's `ql:` marker lines. */
const between = (markdown: string, name: string) =>
  markdown.match(
    new RegExp(`<!-- ql:${name}[^>]*-->\\n([\\s\\S]*?)\\n?<!-- /ql:${name} -->`),
  )?.[1] ?? ""

/** The text under a `## heading`, up to the next one. */
function under(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`)
  if (start === -1) return ""
  const next = markdown.indexOf("\n## ", start + 1)
  return markdown.slice(start, next === -1 ? undefined : next)
}

/** The walk reached the ship step; when it did not, the reply it stopped at says why. */
function expectShipped(phases: string[], final: RunResult): void {
  if (final.json.phase !== "ship" && final.json.done !== true)
    console.error(
      `walk stopped in ${phases.join(" > ")}: ${JSON.stringify({ ...final.json, instructions: undefined, steps: undefined }).slice(0, 2500)}`,
    )
  expect(final.json.ok).toBe(true)
  expect(final.json.phase === "ship" || final.json.done === true).toBe(true)
}

/** The task folder's top level: its three files, and only these folders besides. */
function expectThreeFiles(dir: string): void {
  const top = readdirSync(dir).sort()
  expect(top.filter((name) => name.endsWith(".md"))).toEqual([
    "01-plan.md",
    "02-implement.md",
    "03-verify.md",
  ])
  for (const name of top.filter((name) => !name.endsWith(".md")))
    expect(["agents", "research", "artifacts", "reviews", "records", "evidence"]).toContain(name)
  expect(readdirSync(join(dir, "agents")).sort()).toEqual([
    "01-plan.md",
    "02-implement.md",
    "03-verify.md",
  ])
  expect(existsSync(join(dir, "agent"))).toBe(false)
  expect(
    listing(dir).filter((path) =>
      /details|final-checks|pr-description|agent\/|discuss|outline|review\.md/.test(path),
    ),
  ).toEqual([])
}

test("a feature reaches shipped: its three steps in order, its cards in Implement's agents' file, its folder of three files", async () => {
  expectShipped(walk.phases, walk.final)
  // Each step's own phase, in order: the planning session stops at the approval, and the build
  // session cuts the cards, builds them, then Verify checks and the person approves.
  expect(walk.phases.slice(0, 3)).toEqual(["plan", "stop:implement", "implement"])
  for (const phase of ["verify", "final", "ship"]) expect(walk.phases).toContain(phase)
  expect(walk.phases).not.toContain("discuss")
  expect(walk.phases).not.toContain("outline")
  expect(walk.phases).not.toContain("review")
  const dir = join(repo.repo, "docs", "plans", walk.slug)
  const identity = await Bun.file(join(dir, "01-plan.md")).text()
  expect(identity).toContain("stage: shipped")
  const history = await repo.run(["board", "history"])
  expect(history.json.cards).toMatchObject([{ state: "shipped", stage: "shipped" }])
  expect(identity).toContain("layout: factory-v1")
  expect(identity).toContain("factory_id: ql/standard")
  expect(identity).toContain("factory_run_id: run-")
  expectThreeFiles(dir)
}, 240_000)

test("the build reads its cards from agents/02-implement.md and ticks the boxes there, never in the Plan", async () => {
  expectShipped(walk.phases, walk.final)
  const dir = join(repo.repo, "docs", "plans", walk.slug)

  // The first reply of the build hands out the first card, with the contract the Plan's agents'
  // file holds and the program design the cards name, and the Plan's patterns.
  const first = walk.builds[0] ?? {}
  expect(String(first.task_card)).toContain("T1 Embed the version at build time")
  expect(String(first.contract)).toContain(`### ${PLAN_CONTRACT}`)
  // The patterns were handed out once; a later card's reply names the file that holds them.
  expect(walk.patterns).toHaveLength(1)
  expect(walk.patterns[0]).toContain(PATTERN_LINE)
  expect(String(first.instructions ?? "")).not.toContain("plan-details")
  // `card T<n>` answers from the cards, and names the cards file for a card it does not have.
  expect(walk.card?.json).toMatchObject({ ok: true, task: "T2" })
  expect(String(walk.card?.json.card)).toContain("T2 Print it on --version")
  expect(walk.missingCard?.json.ok).toBe(false)
  expect(JSON.stringify(walk.missingCard?.json)).toContain("agents/02-implement.md has no task T9")

  // Every box is ticked in the cards; the Plan holds no card and no box, and is byte for byte
  // what the person approved.
  const cards = await Bun.file(join(dir, "agents", "02-implement.md")).text()
  expect(cards).not.toContain("- [ ] T")
  expect([...cards.matchAll(/^- \[x\] (T\d+)/gm)].map((m) => m[1])).toEqual([
    "T1",
    "T2",
    "T3",
    "T4",
  ])
  const plan = await Bun.file(join(dir, "01-plan.md")).text()
  expect(plan).not.toMatch(/- \[[ x]\] T\d/)
  expect(plan.slice(plan.indexOf("\n---", 4))).toBe(
    walk.planApproved.slice(walk.planApproved.indexOf("\n---", 4)),
  )
  expect(sha(plan.slice(plan.indexOf("\n---", 4)))).toBe(
    sha(walk.planApproved.slice(walk.planApproved.indexOf("\n---", 4))),
  )
}, 240_000)

test("a card the build adds needs no amendment: `plan amend` changes nothing and the card is built", async () => {
  expectShipped(walk.phases, walk.final)
  expect(walk.amendment).toMatchObject({ ok: true, held: false, by: "agent" })
  expect(walk.amendment.changed).toEqual([])
  expect(walk.amendment.rebound).toEqual([])
  expect(String(walk.amendment.message)).toContain(
    "A card is yours to change in agents/02-implement.md without an amendment",
  )
  // The new card is built and committed with its slice.
  expect(await Bun.file(join(repo.repo, "README.md")).text()).toContain("// built")
}, 240_000)

test("Verify lists its four stages for people and keeps the records for agents; the pull request body is made from it", async () => {
  expectShipped(walk.phases, walk.final)
  const dir = join(repo.repo, "docs", "plans", walk.slug)
  const verify = await Bun.file(join(dir, "03-verify.md")).text()
  expect([...between(verify, "stages").matchAll(/^\d\. (.+?) · /gm)].map((m) => m[1])).toEqual([
    "Checks and security",
    "Independent review",
    "Fix round",
    "Recheck",
  ])
  const records = await Bun.file(join(dir, "agents", "03-verify.md")).text()
  expect(under(records, "Verification")).toContain("### Iteration 1")
  // A calm change: the second opinion did not run, and the flow said so when the build started.
  expect(records).toContain(
    "Not run: the change is not risky, and Second opinion on Automatic runs only on a risky change.",
  )
  expect(String(walk.builds[0]?.flow_line)).toContain("no second opinion on the change (not risky)")

  const shipped = walk.final.json
  expect(shipped.phase).toBe("ship")
  expect(realpathSync(String(shipped.description_file))).toBe(
    realpathSync(join(dir, "records", "pull-request-body.md")),
  )
  // The person chose to open the pull request: the records file is the body as exported.
  const body = await Bun.file(String(shipped.description_file)).text()
  const facts = /^## How it was proven\n\n(\d+ of \d+ proven.*)$/m.exec(body)?.[1]
  expect(facts).toBeDefined()
  expect(body).toBe(pullRequestBody(verify, facts))
  expect(body).toContain(`## Why\n\n${WHY}`)
  // The scripted reviewer passed every step: the file says so, and the body lists each point. This
  // walk's Why has no release-note line, so nothing is named as changed.
  expect(between(verify, "acceptance")).toStartWith("Passed the independent review")
  expect([...body.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(["Why", "How it was proven"])
  expect(body).not.toContain("Decided while building")
}, 240_000)

test("Verify's sections are QualityLayer's or the agent's, in 03-verify.md and in the pull request's body", async () => {
  expectShipped(walk.phases, walk.final)
  const dir = join(repo.repo, "docs", "plans", walk.slug)
  const verify = await Bun.file(join(dir, "03-verify.md")).text()
  const body = await Bun.file(join(dir, "records", "pull-request-body.md")).text()
  const headings = [...verify.matchAll(/^## (.+)$/gm)].map((m) => m[1])
  expect(headings.slice(0, 3)).toEqual(["Why", "Code", "Done means"])
  expect(headings.at(-1)).toBe("Ship")

  // Code: the points that pass in one line, and nothing of the agent's under it.
  expect(between(verify, "code")).toMatch(/^All \d+ points? pass/)
  const underCode = verify.split("<!-- /ql:code -->")[1]?.split(/^## /m)[0] ?? ""
  expect(underCode.replace(/<!--[\s\S]*?-->/g, "").trim()).toBe("")
  expect(between(verify, "acceptance")).not.toBe("")

  // Another workflow's files stay out of this Verify.
  expect(verify).not.toContain(OTHER_SESSION_FILE)
  expect(body).not.toContain(OTHER_SESSION_FILE)

  // The pull request's reader gets how each point was proven, without QualityLayer's own lines.
  expect(body).not.toMatch(/<!--|^## (?:Code|Checks|Done means|Ship)$/m)
  // The agent wrote only its own sections: none of its words stand in the generated ones.
  for (const name of ["code", "acceptance"]) expect(between(verify, name)).not.toContain(WHY)
}, 240_000)

test("approved with a pull request: gh opens it with the body, in one call, with no pictures", async () => {
  expectShipped(walk.phases, walk.final)
  const dir = join(repo.repo, "docs", "plans", walk.slug)
  expect(walk.approval?.json.pr).toMatchObject({ url: PULL_URL })
  expect(walk.final.json.pull_request).toBe(PULL_URL)

  const calls = await ghBodies()
  expect(calls.map((c) => c.args.slice(0, 2).join(" "))).toEqual(["pr create"])
  const [created] = calls
  const records = join(dir, "records", "pull-request-body.md")
  // The call reads the records file: Verify's export.
  expect(realpathSync(String(created?.args[created.args.indexOf("--body-file") + 1]))).toBe(
    realpathSync(records),
  )
  expect(created?.body).not.toMatch(/!\[|data:image|<!--/)
  expect(await Bun.file(records).text()).toBe(created?.body ?? "")
}, 240_000)

test("a bug reaches shipped through the same three steps: its diagnosis in the Plan, its reproduce and fix cards", async () => {
  expectShipped(bug.phases, bug.final)
  expect(bug.phases.slice(0, 2)).toEqual(["plan", "stop:implement"])
  for (const phase of ["implement", "verify", "final"]) expect(bug.phases).toContain(phase)
  const verbs = bug.steps.map((step) => step.command.slice(0, 2).join(" "))
  for (const verb of ["task start", "plan draft", "gate open", "build start", "build done"])
    expect(verbs).toContain(verb)
  // `next` drove nothing: every `next` only read where the task stood.
  for (const step of bug.steps.filter((s) => s.command[0] === "next"))
    expect(step.command.filter((arg) => arg !== "--task" && arg !== bug.taskSlug)).toEqual(["next"])
  const dir = join(bugRepo.repo, "docs", "plans", bug.taskSlug)
  const plan = await Bun.file(join(dir, "01-plan.md")).text()
  expect(plan).toContain("stage: shipped")
  expect(plan).toContain("type: bugfix")
  // The diagnosis is sections of the Plan, not a file of its own.
  expect(under(plan, "What breaks")).toContain("it prints an error and exits 0")
  expect(under(plan, "Why")).toContain("The dispatch ignores what the handler returns")
  const cards = await Bun.file(join(dir, "agents", "02-implement.md")).text()
  expect(cards).toContain("- **Role:** reproduce")
  expect(cards).toContain("- **Role:** fix")
  expect(cards).not.toContain("- [ ] T")
  expect(
    under(await Bun.file(join(dir, "agents", "03-verify.md")).text(), "Verification"),
  ).toContain("### Iteration 1")
  expectThreeFiles(dir)
}, 240_000)
