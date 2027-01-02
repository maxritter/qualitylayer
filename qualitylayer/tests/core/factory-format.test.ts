// What a factory.yaml may say and what it means: the short form of checks and reviews, a factory's own
// commands, scripts and skills, what it inherits, and what is refused because it could never finish.

import { afterAll, expect, test } from "bun:test"
import { mkdir, rm, symlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { sha256Text } from "../../src/core/factory/components/digest.ts"
import { factoryEngine } from "../../src/core/factory/index.ts"
import { validateFactoryFiles } from "../../src/core/factory/validator.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { cleanWorlds, unwrap, type World, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

const WORKERS = {
  "workers/lead/worker.md":
    "---\nworkerRole: foreman\ndescription: Builds.\nx-qualitylayer: { uses: ql/builder }\n---\nYou build.\n",
  "workers/reviewer/worker.md":
    "---\nworkerRole: review\ndescription: Reads.\nx-qualitylayer: { uses: ql/reviewer, readOnly: true }\n---\nYou read.\n",
}

/** A background factory: its own x-qualitylayer lines, then its stages from `start` on. */
const yaml = (own: string, blueprint: string) => `schemaVersion: "0.2.0"
name: Example
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  runs: background
  reviews: { code: { kind: code, worker: reviewer, required: true } }
${own}
blueprint:
  worker: lead
  ${blueprint}
`
const stage = (name: string, to: string, own = "{ surface: stage }") =>
  `    ${name}: { worker: lead, prompt: Do it., to: ${to}, x-qualitylayer: ${own} }`

async function factory(w: World, name: string, files: Record<string, string>) {
  const folder = join(w.cwd, ".qualitylayer/factories", name)
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true })
    await writeFile(join(folder, path), text)
  }
  return folder
}

const refOf = (w: World, factoryId: string) => ({
  projectId: w.repo.id,
  checkoutId: "here",
  factoryId,
})

test("a stage's checks, its factory's scripts and its review run as the task started with them", async () => {
  const w = await world()
  const folder = await factory(w, "example", {
    ...WORKERS,
    "factory.yaml": yaml(
      `  timezone: Europe/Berlin
  setup: scripts/setup.sh
  commands:
    test: test -s app.ts
    size: scripts/size.sh 500`,
      `start: { to: build }
  stages:
${stage("build", "end", "{ checks: [test, size], reviewed_by: [code], rounds: 4 }")}`,
    ),
    "scripts/setup.sh": "echo ready\n",
    "scripts/size.sh":
      '#!/bin/sh\n. "$(dirname "$0")/lib.sh"\nsay "$(wc -c < app.ts | tr -d " ") of $1"\n',
    "scripts/lib.sh": 'say() { echo "size $*"; }\n',
    "skills/invoices/SKILL.md":
      "---\nname: invoices\ndescription: How we round invoices.\n---\nHalf up.\n",
  })
  const { spec } = await factoryEngine.loadFactory(w.ctx, refOf(w, "example"))
  expect(spec.diagnostics).toEqual([])
  expect(spec).toMatchObject({ timezone: "Europe/Berlin", setup: "scripts/setup.sh" })
  expect(spec.blueprint.stageOrder).toEqual(["build", "checks", "review"])
  expect(spec.blueprint.stages.review).toMatchObject({
    partOf: "build",
    surface: "reviews",
    parallel: ["code"],
    loop: { maxRounds: 4 },
  })

  const started = unwrap(await startTaskCmd(w.ctx, ["Say more", "--factory", "local/example"])) as {
    task: string
  }
  const task = await w.load(started.task)
  const run = async () => {
    const now = await readTaskFactoryRun(w.ctx, task.runtimeDir)
    if (!now) throw new Error("Missing run")
    return now
  }
  const done = async () => doneCmd(w.ctx, ["--attempt", String((await run()).executingAttemptId)])
  expect((await run()).pinnedTexts).toMatchObject({
    "workers/lead/worker.md": expect.stringContaining("How we round invoices."),
    "skills/invoices/SKILL.md": expect.stringContaining("Half up."),
  })
  // Another version of the script is not what this task started with.
  await writeFile(join(folder, "scripts/size.sh"), "exit 1\n")
  await writeFile(join(w.cwd, "app.ts"), "export const one = 2\n")
  // The build is done; QualityLayer runs its checks and goes on to its review.
  unwrap(await done())
  const checked = (await run()).attempts.find(({ stageId }) => stageId === "checks")
  expect(checked?.checkRecords?.map(({ stepId, outcome }) => [stepId, outcome])).toEqual([
    ["test", "passed"],
    ["size", "passed"],
  ])
  expect((await run()).executingStageId).toBe("review")

  // A name both already taken is refused, in whichever order the stages stand: nothing is replaced.
  const short = stage("build", "checks", "{ surface: stage, checks: [project-checks] }")
  const written = [stage("checks", "build-checks"), stage("build-checks", "end")]
  const taken = (kind: string) => [
    expect.stringContaining(`"build-checks" is a ${kind} of its own here, and "build" needs that`),
  ]
  for (const stages of [
    [short, ...written],
    [...written, short],
  ])
    expect(await problems("", `start: { to: build }\n  stages:\n${stages.join("\n")}`)).toEqual(
      taken("stage"),
    )
  const suites = ["build", "build-checks"].map((name) => `${name}: { steps: [{ use: qlty }] }`)
  expect(
    await problems(
      `  checks: { suites: { ${suites.join(", ")} } }`,
      `start: { to: build }\n  stages:\n${short.replace("to: checks", "to: end")}`,
    ),
  ).toEqual(taken("suite"))
})

test("a factory that extends keeps the texts of its base, and its own files alone say whether it changed", async () => {
  const w = await world()
  await factory(w, "ours", {
    "factory.yaml": `schemaVersion: "0.2.0"
name: Ours
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer: { profile: 1 }
blueprint: { extends: ql/blueprint/delivery }
`,
  })
  const pin = (id: string) =>
    factoryEngine.pinFactoryClosure(
      w.ctx,
      { ref: refOf(w, id), definitionDigest: "", overlayRevision: "", parameters: {} },
      { kind: "manual", by: "cli" },
    )
  const [ours, theirs] = [await pin("ours"), await pin("ql/delivery")]
  expect(Object.keys(theirs.pinnedTexts ?? {})).toHaveLength(13)
  expect(ours.pinnedTexts).toEqual(theirs.pinnedTexts ?? {})
  const { rawFiles } = await factoryEngine.loadFactory(w.ctx, refOf(w, "ours"))
  expect(Object.keys(rawFiles)).toEqual(["factory.yaml"])
  expect(ours.filesDigest).not.toBe(theirs.filesDigest)
})

const TWO = (to: string, own?: string) => `start: { to: one }
  stages:
${stage("one", to, own)}
${stage("two", "end")}`
const SUITE = "  checks: { suites: { s: { steps: [{ use: project-checks }] } } }"

/** What each of these says, and nothing else: one mistake, one sentence. */
test.each([
  ["a key", "", TWO("two", "{ surface: stage, memroy: auto }"), 'Did you mean "memory"?'],
  ["a check", SUITE.replace("project-checks", "beterleaks"), TWO("two"), 'mean "betterleaks"?'],
  [
    "a command",
    "  commands: { bundle: echo }",
    TWO("two", "{ checks: [bundel] }"),
    'mean "bundle"?',
  ],
  ["a stage", "", TWO("towards").replace("    two:", "    toward:"), 'Did you mean "toward"?'],
  ["a built-in's name", "  commands: { qlty: echo }", TWO("two"), "give your command another name"],
  ["a script outside", "  setup: ../install.sh", TWO("two"), "outside the factory's folder"],
  ["a time zone", "  timezone: Europe/Berln", TWO("two"), 'Did you mean "Europe/Berlin"?'],
  ["no limit", "  permissions: { max: fewer }", TWO("two"), "QualityLayer cannot enforce it"],
  [
    "a way nobody can take",
    "",
    TWO("[{ stage: two, when: Green., x-qualitylayer: { fact: suite.passed } }]"),
    "nobody can take a way out",
  ],
  [
    "a choice on a stage that is passed over",
    "",
    TWO("[{ stage: two, when: A. }, { stage: end, when: B. }]", "{ when: { type: bug } }"),
    "nobody chooses",
  ],
  [
    "a stage inside a stage",
    "",
    `start: { to: one }
  stages:
    one: { worker: lead, start: { to: two }, to: end, stages: { two: { worker: lead, prompt: Do it., to: end } } }`,
    "holds no stages of its own",
  ],
  [
    "every review at once",
    "",
    TWO(
      "[{ stage: two, when: Clear., x-qualitylayer: { fact: reviews.clear } }]",
      "{ surface: reviews, parallel: true }",
    ),
    "must be array",
  ],
])("%s is refused in one sentence", async (_name, own, blueprint, sentence) => {
  expect(await problems(own, blueprint)).toEqual([expect.stringContaining(sentence)])
})

/** What is wrong with a factory of these lines; it has to be refused. */
async function problems(own: string, blueprint: string): Promise<string[]> {
  const files = { ...WORKERS, "factory.yaml": yaml(own, blueprint) }
  const { valid, diagnostics } = await validateFactoryFiles({
    id: "one",
    builtIn: false,
    relDir: null,
    rawFiles: Object.fromEntries(
      Object.entries(files).map(([path, content]) => [
        path,
        { content, sha256: sha256Text(content) },
      ]),
    ),
  })
  expect(valid).toBe(false)
  return diagnostics.map(({ message }) => message)
}

test("a trigger that nothing hears is refused with the word that works, and a saved factory runs on", async () => {
  const timed = (cron: string) =>
    `{ provider: schedule, event: cron_fired, schedule: { name: a, cron: "${cron}" } }`
  const on = (event: string, rest = "") => `{ provider: github, event: ${event}${rest} }`
  const check = (trigger: string, own: string, saved: boolean) => {
    const files = {
      ...WORKERS,
      "factory.yaml": yaml("", TWO("two")),
      "automations/a/automation.md": `---\nenabled: true\nstage: one\ntriggers:\n  - ${trigger}\nx-qualitylayer: { enabledLocally: false${own} }\n---\n\nGo.\n`,
    }
    const rawFiles = Object.fromEntries(
      Object.entries(files).map(([path, content]) => [
        path,
        { content, sha256: sha256Text(content) },
      ]),
    )
    return validateFactoryFiles({ id: "one", builtIn: false, relDir: null, rawFiles, saved })
  }
  for (const [trigger, sentence, own = ""] of [
    ["{ provider: linear, event: issue.created }", "Write provider: github for an event"],
    [on("issue.labelled"), 'Did you mean "issue.labeled"?'],
    [on("pull_request.check_failed"), 'Did you mean "pull_request.checks_failed"?'],
    [on("issue.labeled", ", filter: { label: [a] }"), 'Did you mean "labels"?'],
    [on("push", ', filter: { branches: ["release/*"] }'), "name each branch in full"],
    [timed("@dayly"), 'Did you mean "@daily"?'],
    [timed("@every 10m"), '"*/10 * * * *"'],
    [timed("0 0 31 2 *"), "never comes"],
    [timed("@daily").replace("cron_fired", "cron"), 'Did you mean "cron_fired"?'],
    [on("push", ', schedule: { cron: "@daily" }'), "takes no schedule"],
    [on("issue.labeled", ", filter: [ready]"), "filter: { labels: [ready] }"],
    ["{ provider: github }", "github has no event"],
    [on("pull_request", ", filter: { labels: [ready] }"), "takes no filter"],
    [timed("@daily").replace(" }", " }, filter: { branches: [x] }"), "a schedule takes no filter"],
    [timed("@daily").replace("provider: schedule, ", ""), "write provider: schedule"],
    [timed("@daily").replace("event: cron_fired, ", ""), "write event: cron_fired"],
    [
      `${timed("@daily").replace("name: a, ", "")}\n  - ${timed("@weekly").replace("name: a, ", "")}`,
      "name: friday",
    ],
    [on("push"), 'Did you mean "ada"?', ', from: ["@ada"]'],
    [on("push"), "names nobody", ", from: []"],
  ] as const) {
    const { valid, diagnostics } = await check(trigger, own, false)
    expect([valid, diagnostics.map(({ message }) => message)]).toEqual([
      false,
      [expect.stringContaining(sentence)],
    ])
  }
  expect((await check(on("issue.labelled"), "", true)).valid).toBe(true)
  // Who may start it is never read more loosely than it is written.
  expect((await check(on("push"), ", from: []", true)).valid).toBe(false)
  expect(
    (await check(on("push"), ', from: ["renovate[bot]", mona_octo]', false)).diagnostics,
  ).toEqual([])
})

test("a factory saved by 16.2 still starts: one line for what nothing reads, one for what protects nothing", async () => {
  const w = await world()
  const old = yaml(
    `  jira: { read: on-link }
  category: Delivery
  permissions: { max: fewer, unattendedMax: own }`,
    TWO("two", "{ surface: stage, questions: ask, loop: { maxRounds: 2, onBlocked: handback } }"),
  )
  const lead = WORKERS["workers/lead/worker.md"].replace(" }", ", permission: { max: own } }")
  const folder = await factory(w, "old", {
    ...{ ...WORKERS, "workers/lead/worker.md": lead, "factory.yaml": old },
  })
  const { spec } = await factoryEngine.loadFactory(w.ctx, refOf(w, "old"))
  expect([spec.valid, spec.diagnostics.map(({ message }) => message).sort()]).toEqual([
    true,
    [
      "Nothing reads jira, category, permissions.unattendedMax, one.questions, one.loop.onBlocked.",
      // Also where a copy of the two pull request reports is saved again (16.2 wrote it there).
      "Nothing reads permission.",
      "permissions.max limits nothing: QualityLayer cannot enforce it.",
    ],
  ])
  expect(unwrap(await startTaskCmd(w.ctx, ["As before", "--factory", "local/old"]))).toMatchObject({
    warnings: [
      "factory.yaml, line 11: permissions.max limits nothing: QualityLayer cannot enforce it.",
    ],
  })
  const saved = await factoryEngine.validateFactoryDraft(w.ctx, {
    baseTreeDigest: "",
    ref: refOf(w, "old"),
    files: [],
  })
  expect(saved.valid).toBe(false)

  // A link in the folder could show a script of anybody's: the factory does not load with one.
  await rm(join(folder, "scripts"), { recursive: true, force: true })
  await mkdir(join(folder, "scripts"))
  await symlink("/etc/hosts", join(folder, "scripts/size.sh"))
  expect((await factoryEngine.loadFactory(w.ctx, refOf(w, "old"))).spec.valid).toBe(false)
})
