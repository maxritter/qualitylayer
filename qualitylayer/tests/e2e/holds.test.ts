// A real compiled flow keeps build work autonomous and asks for unresolved choices at the final approval.

import { beforeAll, test as bunTest, describe, expect } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { join } from "node:path"
import { processesInAsync } from "../../scripts/test-reaper.ts"
import type { TaskDetail } from "../../src/server/api.ts"
import { readme, recordJudge, runtimeDir } from "../helpers/buildSuite.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { displayedGate } from "../helpers/gateSnapshot.ts"
import { type AgentTrace, fillVerify, runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

// Every test has a repository and an App of its own (a fixture of its own, too: the two cached ones
// are different keys), so they share nothing and run side by side. `repo` and `cockpit` stand for
// the ones of the test that is running; a test sets them through `own()`.
type Own = { repo?: TmpRepo; cockpit?: Cockpit }
const running = new AsyncLocalStorage<Own>()
const own = () => running.getStore() as Own
const repo = new Proxy({} as TmpRepo, {
  get: (_, key) => Reflect.get(own().repo as TmpRepo, key),
})
const cockpit = new Proxy({} as Cockpit, {
  get: (_, key) => Reflect.get(own().cockpit as Cockpit, key),
})
const test = (name: string, body: () => Promise<unknown>, timeout?: number) =>
  bunTest.concurrent(
    name,
    async () => {
      const mine: Own = {}
      try {
        await running.run(mine, body)
      } finally {
        await mine.cockpit?.kill()
        mine.repo?.cleanup()
      }
    },
    timeout,
  )
beforeAll(async () => {
  await ensureBuilt()
})
type Row = {
  id: string
  stage: string
  gate: (NonNullable<TaskDetail["gate"]> & { kind?: string }) | null
  items?: { kind: string; state: string; step: string }[]
}
async function task(server: Cockpit): Promise<Row> {
  const listed = (await server.json("/api/tasks")).tasks as { id: string }[]
  return (await server.json(`/api/tasks/${encodeURIComponent(listed[0]?.id ?? "")}`)).task as Row
}
/** A fourth card: its box in slice 2 and the card itself. */
const NEW_BOX = "- [ ] T3 Document the flag\n- [ ] T4 Describe the flag in the README"
const NEW_CARD = [
  "#### T4",
  "- **Objective:** Mention --version in the README.",
  "- **Files:** `README.md`",
  "- **Trivial:** `tests/cli.test.ts` already snapshots the documented flags.",
  "- **Done when:**",
  "  - the README names --version",
  "  - verify: `bun test tests/cli.test.ts`",
  "",
  "## Proof order",
].join("\n")

describe("an addition to the cards", () => {
  test("the agent adds a card and the build goes on: it is in the cards at once and nothing waits", async () => {
    own().repo = await tmpRepo()
    const trace = await runAgent(repo, "add a --version flag", { build: true, stopAt: "implement" })
    // A card is edited in place: only the Plan is amended.
    const path = join(taskFolder(repo.repo, trace.taskSlug), "agents", "02-implement.md")
    await Bun.write(
      path,
      (await Bun.file(path).text())
        .replace("- [x] T3 Document the flag", NEW_BOX)
        .replace("- [ ] T3 Document the flag", NEW_BOX)
        .replace("## Proof order", NEW_CARD),
    )
    expect(await Bun.file(path).text()).toContain("T4 Describe the flag in the README")
    expect(await Bun.file(path).text()).toContain("#### T4")

    own().cockpit = await startCockpit(repo)
    const row = await task(cockpit)
    // Only the Plan's own, settled gate is there: no question waits.
    expect(row.gate?.kind).toBeUndefined()
    expect(row.items?.find((i) => i.kind === "amend")).toBeUndefined()
    // The next step is the next card, not a wait.
    const next = await repo.run(["brief", "implement"])
    expect(next.json.phase).toBe("implement")
    expect(next.json.amend_waiting).toBeUndefined()
  })
})

const seeds = new Map<string, AgentTrace>()
/** A build whose three judgements fail: Verify ends at its fix-round exit, one question for the person. */
async function failedRounds(): Promise<AgentTrace> {
  own().repo = await cachedRepo("verify:failed-rounds", async (fresh) => {
    const trace = await runAgent(fresh, "add a --version flag", {
      build: true,
      verify: [false],
      environmentBlocker: "the fixture service is unreachable",
    })
    await (await startCockpit(fresh)).kill()
    expect(await processesInAsync(fresh.root)).toEqual([])
    seeds.set(fresh.root, trace)
  })
  const trace = seeds.get(repo.root)
  if (!trace) throw new Error("Missing failed-rounds fixture")
  return structuredClone(trace)
}

/** A build that passes Verify and waits for the final approval. */
async function atReview(): Promise<AgentTrace> {
  own().repo = await cachedRepo("final:passed", async (fresh) => {
    const trace = await runAgent(fresh, "add a --version flag", { build: true, stopAt: "final" })
    await (await startCockpit(fresh)).kill()
    expect(await processesInAsync(fresh.root)).toEqual([])
    seeds.set(fresh.root, trace)
  })
  const trace = seeds.get(repo.root)
  if (!trace) throw new Error("Missing final-approval fixture")
  return structuredClone(trace)
}

describe("failed fix rounds end Verify at one question", () => {
  test("a missing, relative or foreign judge destination fails before any fixture output is written", async () => {
    own().repo = await tmpRepo()
    const record = join(repo.root, "existing-record.md")
    await Bun.write(record, "existing record\n")
    for (const assigned of [
      {},
      { evidence: join(repo.root, "evidence"), record_in: "undefined" },
      { evidence: join(repo.root, "..", "foreign-evidence"), record_in: record },
    ])
      await expect(recordJudge(repo, assigned)).rejects.toThrow(/fixture/i)
    expect(await Bun.file(record).text()).toBe("existing record\n")
    expect(await Bun.file(join(repo.root, "evidence", "it1-runtime.txt")).exists()).toBe(false)
  })

  test("a blocked environment keeps the task at Verify with one question and no mid-build stop", async () => {
    const trace = await failedRounds()
    // The review opens only when every point passes: the task stays at Verify.
    expect(trace.final.json.phase).toBe("verify")
    expect(trace.phases).not.toContain("final")
    expect(trace.phases).not.toContain("capped")
    expect(trace.final.json.exit).toMatchObject({ reason: "environment", rounds: { done: 0 } })
    const question = trace.final.json.question as { choices: { label: string }[] }
    expect(question.choices.map((choice) => choice.label)).toEqual([
      "Change the agreed result",
      "One more fix round",
      "Stop the task",
    ])
    expect(
      trace.steps
        .filter(({ result }) => ["implement", "verify"].includes(String(result.json.phase)))
        .every(({ result }) => result.json.wait === undefined),
    ).toBe(true)
    expect(JSON.stringify(trace.final.json.exit)).toContain("the fixture service is unreachable")
    own().cockpit = await startCockpit(repo)
    const row = await task(cockpit)
    expect(row.stage).toBe("verify")
    expect(row.items?.some((item) => item.kind === "stop")).toBe(false)
  }, 240_000)

  test("one authenticated final approval must name the exact displayed source", async () => {
    const trace = await atReview()
    await fillVerify(trace.final.json)
    const opened = (await repo.run(["gate", "open", "final"])).json
    expect(opened.ok).toBe(true)
    expect(opened.gateId).toBeString()
    own().cockpit = await startCockpit(repo)
    const row = await task(cockpit)
    const path = `/api/tasks/${encodeURIComponent(row.id)}`
    const snapshot = displayedGate(row)
    const body = JSON.stringify({ decision: "approved", ship: "only", ...snapshot })
    const bare = await fetch(`${cockpit.base}${path}/gate`, {
      method: "POST",
      headers: { origin: cockpit.base, "Content-Type": "application/json" },
      body,
    })
    expect(bare.status).toBe(401)
    expect((await repo.run(["gate", "decide", "approve"])).json.ok).toBe(false)
    expect((await task(cockpit)).gate?.decision).toBe("pending")
    const approved = await cockpit.api(`${path}/gate`, {
      method: "POST",
      body,
    })
    const approvedBody = await approved.json()
    expect(approved.status, JSON.stringify(approvedBody)).toBe(200)
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("shipped")
    const finalGate = await Bun.file(
      join(await runtimeDir(repo, trace.taskSlug), "gate.json"),
    ).json()
    expect(finalGate).toMatchObject({ id: opened.gateId, decision: "approved", settled: true })
  }, 240_000)
})
