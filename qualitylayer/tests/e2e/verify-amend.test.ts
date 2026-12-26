import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import type { FiledHelper as Helper } from "../../src/core/briefs.ts"
import { helperBrief } from "../helpers/brief.ts"
import { taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { carryOn, ladder } from "../helpers/walkedRepo.ts"

let repo: TmpRepo
beforeAll(ensureBuilt)
afterEach(() => repo?.cleanup())

// One scripted walk to Verify's stop; each test works on a copy of it.
const walk = ladder({ rungs: ["verify"] })

const helpers = (data: Record<string, unknown>): Helper[] =>
  (data.helpers ?? (data.helper ? [data.helper] : [])) as Helper[]

async function addCard(dir: string, n: number, file: string) {
  const path = join(dir, "agents", "02-implement.md")
  const text = await Bun.file(path).text()
  const card = `#### T${n}
- **Objective:** Describe the new request in ${file}.
- **Files:** \`${file}\`
- **Trivial:** \`bun test tests/cli.test.ts\` already covers the documented flags.
- **Done when:**
  - the new request is described
  - verify: \`bun test tests/cli.test.ts\`

`
  await Bun.write(
    path,
    text
      .replace(/(- \[[ x]\] T3 [^\n]*\n)/, `$1- [ ] T${n} Write the user's request ${n}\n`)
      .replace("## Proof order", `${card}## Proof order`),
  )
  const amended = (
    await repo.run([
      "plan",
      "amend",
      "--by",
      "agent",
      "--for",
      `T${n}`,
      "--note",
      `the user requested task ${n}`,
    ])
  ).json
  expect(amended.ok).toBe(true)
  return amended as { message: string; changed: unknown[]; rebound: unknown[] }
}

/** The brief of the second round's judge: what its re-check runs again. */
async function secondJudgeBrief(trace: { steps: { result: { json: Record<string, unknown> } }[] }) {
  const reply = trace.steps
    .map((step) => step.result.json)
    .find((json) => typeof json.assignment === "string" && json.iteration === 2)
  return helperBrief(helpers(reply ?? {}).find((h) => h.role === "judge"))
}

describe("the second reviewer after a fix", () => {
  test("rechecks from the first run's record and the fix, and chooses its scope itself", async () => {
    const start = await walk.at("verify")
    repo = start.repo
    const trace = await carryOn(repo, start.trace, { build: true, verify: [false, true] })
    const brief = await secondJudgeBrief(trace)
    // A recheck judges what failed and the lines the fix touched (01-plan.md §3.6b).
    expect(brief).toContain("This is a recheck")
    expect(brief).toContain("ruled on iteration 1")
    expect(brief).toContain("do not start over")
  }, 180_000)
})

describe("Verify fixes and additions through the CLI", () => {
  test("an extra agent card during Verify leaves the approved Plan unchanged and remains readable", async () => {
    const walked = await walk.at("verify")
    repo = walked.repo
    const trace = walked.trace
    const dir = taskFolder(repo.repo, trace.taskSlug)
    const plan = await Bun.file(join(dir, "01-plan.md")).text()
    // Agent details belong to the build: adding a card does not amend the approved Plan.
    const amended = await addCard(dir, 4, "README.md")
    expect(amended.message).toContain("A card is yours to change in agents/02-implement.md")
    expect(amended.changed).toEqual([])
    expect(amended.rebound).toEqual([])
    expect(await Bun.file(join(dir, "01-plan.md")).text()).toBe(plan)
    const now = (await repo.run(["next"])).json
    expect(now.step).toBe("verify")
    expect(now.assignment).toBeUndefined()
    const card = (await repo.run(["card", "T4"])).json
    expect(card).toMatchObject({ ok: true, task: "T4" })
    expect(String(card.card)).toContain("Describe the new request in README.md")
    expect(await Bun.file(join(dir, "agents", "02-implement.md")).text()).toContain(
      "- [ ] T4 Write the user's request 4",
    )
  })
})
