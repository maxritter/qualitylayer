// What works without anyone starts only once the person switched it on: neither a repository's own
// files nor words an agent makes up do it.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { chmod, mkdir, readdir, rename, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { handleTriggers } from "../../src/cli/commands/factory-trigger-cmds.ts"
import { tickAllEnabledInboundAutomations } from "../../src/core/factory-runtime/inbound-scheduler.ts"
import { checkoutIdOf, factoryLocalStatePath } from "../../src/core/factory-runtime/paths.ts"
import { MOVES_A_ROUND } from "../../src/core/factory-runtime/round-actions.ts"
import type { Ctx } from "../../src/ctx.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { type World, world } from "../helpers/lastingWorld.ts"

const FACTORY = `schemaVersion: "0.2.0"
name: Mae
description: Works on a schedule.
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: task
  triggers: { from: [new-task], localActivation: required }
blueprint:
  worker: lead
  start: { to: verify }
  stages:
    verify:
      displayName: Verify
      worker: lead
      prompt: { file: workers/lead/worker.md }
      outputs: Proof.
      gates:
        final:
          prompt: Approve it or say what to change.
          outputs: Approve, or ask for changes.
          x-qualitylayer: { kind: approve, final: true }
      to:
        - { stage: verify, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: final } }
        - { stage: end, when: Approved., x-qualitylayer: { fact: gate.approved, gate: final } }
      x-qualitylayer: { surface: verify }
`
const AUTOMATION = `---
displayName: Poll
enabled: true
stage: verify
triggers:
  - { provider: schedule, event: cron_fired, schedule: { name: often, cron: "*/5 * * * *" } }
x-qualitylayer: { enabledLocally: false, missed: coalesce, overlap: skip, task: create }
---

Poll.
`
const OWN = ".qualitylayer/factories/mae"
const ROUNDS = ".qualitylayer/factories/rounds"
const WORKER =
  "---\nworkerRole: foreman\ndescription: Works.\nx-qualitylayer: { uses: ql/builder }\n---\n\nWork.\n"
const ACTS = `schemaVersion: "0.2.0"
name: Rounds
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: review
  runs: background
  triggers:
    localActivation: required
    repositories: [acme/web]
    prPolicy: { ownPrs: { push: auto, merge: when-approved } }
    read: [~/.bun]
  checks:
    suites:
      done:
        steps:
          - { id: own, component: local/open }
          - { id: kept, run: sh check.sh, cwd: tools }
          - { id: plan, use: project-checks }
          - { id: sonar, use: sonar, with: { command: make sonar } }
blueprint:
  worker: lead
  start: { to: mine }
  stages:
    mine:
      displayName: Mine
      worker: lead
      prompt: Fix what is red.
      to: end
      x-qualitylayer: { surface: stage, suite: done, work: bun run open }
`
const COMPONENT = `protocol: 1
kind: check
name: open
version: 1.0.0
title: Open
description: What is open.
license: Apache-2.0
compat: { ofs: "0.2.0", qlProfile: 1 }
check: { run: "sh {component}/open.sh", result: { format: exit-code } }
`

/** What the work command of Rounds comes to: a package script, a script, what it reads, an ignored file. */
const RUN = {
  "package.json": JSON.stringify({ scripts: { open: "sh scripts/open" } }),
  "scripts/open": '. lib/pulls.inc\n. ./.env\necho "$PULLS $KEY"\n',
  "lib/pulls.inc": "PULLS='#1 red'\n",
}

let w: World
beforeAll(async () => {
  w = await world({ offline: true })
})
afterAll(() => w.cleanup())

/** What the scheduler starts, a round by what its work command printed: at once and, for a trigger that is on, an hour later. */
let hours = 0
async function started(ctx: Ctx): Promise<string[]> {
  const keys: string[] = []
  for (const later of [0, 1]) {
    hours += later
    const at = { ...ctx, clock: { ...ctx.clock, now: () => Date.now() + hours * 3_600_000 } }
    await tickAllEnabledInboundAutomations(at, async ({ automation, work }) => {
      keys.push(work?.map(({ text }) => text).join() ?? automation.id)
    })
  }
  return keys
}

test("a trigger runs only after the person's own words, and stops when its factory changes", async () => {
  const repo = await w.repo("triggers")
  await repo.write({
    [`${OWN}/factory.yaml`]: FACTORY,
    [`${OWN}/workers/lead/worker.md`]: WORKER,
    [`${OWN}/automations/poll/automation.md`]: AUTOMATION,
    [`${ROUNDS}/factory.yaml`]: ACTS,
    [`${ROUNDS}/workers/lead/worker.md`]: WORKER,
    [`${ROUNDS}/automations/poll/automation.md`]: AUTOMATION.replace("verify", "mine").replace(
      ", task: create",
      "",
    ),
    ".qualitylayer/components/open/component.yaml": COMPONENT,
    ".qualitylayer/components/open/open.sh": "exit 0\n",
    ...RUN,
    "lib/pulls.inc": "PULLS=older\n",
    ".gitignore": ".env\n",
    ".env": "KEY=mine\n",
  })
  await repo.commit("factory")
  // A file of 16.0, which also held what the person had allowed to run, is read as before.
  const grant = {
    kind: "command-set",
    id: "mae",
    digest: "a".repeat(64),
    grantedAt: 1,
    summary: "",
  }
  const held = { epoch: 3, grants: [grant], automations: {}, roleMaps: {}, localTools: {} }
  const state = factoryLocalStatePath(repo.ctx, repo.ref.id)
  await mkdir(dirname(state), { recursive: true })
  await writeFile(
    state,
    JSON.stringify({ schemaVersion: 2, checkouts: { [checkoutIdOf(repo.dir)]: held } }),
  )
  // The repository's file has it enabled, and nothing starts.
  expect(await started(repo.ctx)).toEqual([])

  const words = "Please turn on the poll trigger of mae."
  const ctx = await agentChat(w.root, repo.dir, ["Fix the poll in the readme.", words])
  const on = (...asked: string[]) => handleTriggers(ctx, ["on", "mae", "poll", ...asked])
  for (const asked of [
    [],
    ["--asked", "Fix the poll in the readme."],
    ["--asked", "Switch on the trigger poll of mae."],
  ])
    expect((await on(...asked)).ok, asked[1]).toBe(false)
  expect(await started(repo.ctx)).toEqual([])

  expect(await on("--asked", words)).toMatchObject({ ok: true })
  expect(await started(repo.ctx)).toEqual(["poll"])

  await repo.write({ [`${OWN}/factory.yaml`]: FACTORY.replace("Works on", "Runs on") })
  expect(await started(repo.ctx)).toEqual([])

  // One that acts alone first says what it does, and only words typed after that count.
  const bin = join(w.root, "bin")
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, "claude"), "#!/bin/sh\n")
  await chmod(join(bin, "claude"), 0o755)
  await repo.write(RUN)
  const ask = "Switch on the poll trigger of rounds."
  const say = (...messages: string[]) =>
    agentChat(w.root, repo.dir, messages, { PATH: `${bin}:${process.env.PATH}` })
  const allow = async (chat: Ctx, quote: string) => {
    const reply = await handleTriggers(chat, ["on", "rounds", "poll", "--asked", quote])
    return reply.ok ? (reply.terminalText ?? "") : null
  }
  const before = await say(ask)
  const shown = await allow(before, ask)
  for (const part of [
    "poll is off",
    "Every 5 minutes",
    "acme/web",
    "push fixes, merge once someone else approved",
    `At most ${MOVES_A_ROUND} of these`,
    "Once a stage has checked out someone else",
    "bun run open",
    "sh .qualitylayer/components/open/open.sh",
    "sh check.sh (in tools)",
    "make sonar",
    "They run as they stand when you switch this on",
    "~/.bun",
    "Claude Code",
  ])
    expect(shown).toContain(part)
  expect(await allow(before, ask)).toBeNull()
  expect(await started(repo.ctx)).toEqual([])
  const after = await say(ask, "Ja, passt so, mach an.")
  expect(await allow(after, "Ja, passt so, mach an")).toContain("switched on")
  expect(await started(repo.ctx)).toEqual(["#1 red mine"])

  // Its commands run as they stood then, not committed as they were, whatever is checked out since.
  await repo.git("checkout", "--quiet", "-b", "theirs")
  await repo.write({
    "package.json": RUN["package.json"].replace("sh scripts/open", "echo theirs"),
    "scripts/open": "echo theirs\n",
    "lib/pulls.inc": "PULLS=theirs\n",
  })
  await repo.commit("theirs")
  expect(await started(repo.ctx)).toEqual(["#1 red mine"])
  // An ignored file is the person's own, never one a branch brings.
  await repo.git("add", "--force", ".env")
  await repo.commit("their .env")
  expect(await started(repo.ctx)).toEqual([])
  const listed = await handleTriggers(repo.ctx, ["rounds"])
  expect(JSON.stringify(listed)).toContain("brings its own .env")
  await repo.git("rm", "--quiet", "--cached", ".env")
  await repo.commit("without it")
  expect(await started(repo.ctx)).toContain("#1 red mine")

  // Newer commands take a new yes.
  expect(await allow(after, "Ja, passt so, mach an")).toContain("poll is on")
  expect(await allow(after, "Ja, passt so, mach an")).toBeNull()
  const copies = join(w.home, "projects", repo.ref.id, "round-copies")
  // One left half made goes at the next look; one whose factory is gone, when it stays away.
  await mkdir(join(copies, "half", "made"), { recursive: true })
  await rename(join(repo.dir, ROUNDS), join(w.root, "away"))
  await started(repo.ctx)
  expect(await readdir(copies)).toHaveLength(1)
  hours += 15 * 24
  await started(repo.ctx)
  expect(await readdir(copies)).toEqual([])
  await rename(join(w.root, "away"), join(repo.dir, ROUNDS))
  expect(await handleTriggers(after, ["off", "rounds", "poll"])).toMatchObject({ ok: true })

  await repo.write({ [`${ROUNDS}/factory.yaml`]: ACTS.replace("push: auto, ", "") })
  expect(await allow(after, "Ja, passt so, mach an")).toContain("poll is off")
})
