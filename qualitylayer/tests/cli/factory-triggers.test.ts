// What works without anyone starts only once the person switched it on: neither a repository's own
// files nor words an agent makes up do it.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { handleTriggers } from "../../src/cli/commands/factory-trigger-cmds.ts"
import { tickAllEnabledInboundAutomations } from "../../src/core/factory-runtime/inbound-scheduler.ts"
import { checkoutIdOf, factoryLocalStatePath } from "../../src/core/factory-runtime/paths.ts"
import { registerProject } from "../../src/core/task/store-project.ts"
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

let w: World
beforeAll(async () => {
  w = await world({ offline: true })
})
afterAll(() => w.cleanup())

/** What the scheduler starts at once and, for a trigger that is on, an hour later. */
async function started(ctx: Ctx): Promise<string[]> {
  const keys: string[] = []
  for (const later of [0, 3_600_000]) {
    const at = { ...ctx, clock: { ...ctx.clock, now: () => Date.now() + later } }
    await tickAllEnabledInboundAutomations(at, async ({ automation }) => {
      keys.push(automation.id)
    })
  }
  return keys
}

test("a trigger runs only after the person's own words, and stops when its factory changes", async () => {
  const repo = await w.repo("triggers")
  await repo.write({
    [`${OWN}/factory.yaml`]: FACTORY,
    [`${OWN}/workers/lead/worker.md`]:
      "---\nworkerRole: foreman\ndescription: Works.\nx-qualitylayer: { uses: ql/builder }\n---\n\nWork.\n",
    [`${OWN}/automations/poll/automation.md`]: AUTOMATION,
  })
  await repo.commit("factory")
  await registerProject(repo.ctx, repo.ref)
  // A file of 16.0, which also held what the person had allowed to run, is read as before.
  const grant = {
    kind: "command-set",
    id: "mae",
    digest: "a".repeat(64),
    grantedAt: 1,
    summary: "",
  }
  const held = { epoch: 3, grants: [grant], automations: {}, roleMaps: {}, localTools: {} }
  await writeFile(
    factoryLocalStatePath(repo.ctx, repo.ref.id),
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
})
