import { afterAll, expect, test } from "bun:test"
import { join } from "node:path"
import { writeConfig } from "../../src/core/config.ts"
import { readNeeds, recordNeed } from "../../src/core/need/need.ts"
import { brief } from "../../src/core/next.ts"
import { verificationCurrent } from "../../src/core/verification.ts"
import { parseCards } from "../helpers/cardFiles.ts"
import { FIXTURE_CARDS } from "../helpers/fixtures.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

const observations: unknown[] = []
afterAll(async () => {
  const path = process.env.QUALITYLAYER_TEST_STAGING_BOUNDARY_EVIDENCE
  if (path)
    await Bun.write(
      path,
      JSON.stringify(
        {
          scope:
            "Four bounded in-memory boundary probes only; no command, provider or live gate execution",
          observations,
        },
        null,
        2,
      ),
    )
})
/** The feature's cards with a third slice that deploys staging, a release slice with its own card. */
const release = FIXTURE_CARDS.replace(
  "#### T1",
  `### Slice 3: Deploy staging\n\nAfter this slice staging runs this commit.\n\n**Release:** yes\n\n- [ ] T4 Deploy staging\n\n**Validation:** automated: \`check-staging-version\`\n\n#### T1`,
).replace(
  "## Proof order",
  "#### T4\n- **Objective:** Deploy staging.\n- **Files:** `scripts/build.ts`\n- **Trivial:** the release validation checks it.\n- **Done when:**\n  - staging reports this commit\n  - verify: `check-staging-version`\n\n## Proof order",
)

async function probe(independent: boolean, checked: boolean, blocker: "T4" | "T1") {
  const f = await verifyFixture(release)
  await writeConfig(f.ctx, { independentReview: { enabled: independent } })
  const task = await f.reload()
  const path = join(task.dir, "agents/02-implement.md")
  if (!checked) {
    const before = await f.ctx.fs.readFile(path)
    expect(before).toContain("- [x] T4")
    await f.ctx.fs.writeFile(path, before.replace(/- \[x\] T4\b/, "- [ ] T4"))
  }
  const card = parseCards(await f.ctx.fs.readFile(path))
    .slices.flatMap((slice) => slice.tasks)
    .find((card) => card.id === "T4")
  expect(card?.checked).toBe(checked)
  const words =
    blocker === "T4"
      ? "Permission for origin/dev staging deployment. Release validation cannot observe a candidate that is not deployed."
      : "An unrelated local report permission. This does not block staging deployment or its version check."
  expect((await recordNeed(f.ctx, task, { for: blocker, kind: "permission", words })).ok).toBe(true)
  await f.recordChecks()
  const first = await brief(f.ctx, "verify"),
    second = await brief(f.ctx, "verify")
  if (!first.ok || !second.ok)
    throw new Error(`Boundary fixture refused: ${JSON.stringify({ first, second })}`)
  const state = await f.reload()
  const record = {
    independent,
    releaseCardChecked: checked,
    blocker,
    phases: [first.data.phase, second.data.phase],
    then_do: first.data.then_do,
    instructions: first.data.instructions,
    assignment: first.data.assignment ?? null,
    needs: (await readNeeds(f.ctx, task)).map((need) => ({
      for: need.for,
      state: need.state,
      kind: need.kind,
    })),
    stage: state.stage,
    verificationCurrent: await verificationCurrent(f.ctx, state),
  }
  observations.push(record)
  return { first: first.data, second: second.data, record }
}

for (const [independent, checked] of [
  [true, true],
  [true, false],
  [false, false],
] as const) {
  test(`candidate: independent review ${independent}, release card checked ${checked}, matching permission Need ends Verify at its question`, async () => {
    const result = await probe(independent, checked, "T4")
    expect(result.record.needs).toEqual([{ for: "T4", state: "open", kind: "permission" }])
    expect(result.record.verificationCurrent).toBe(false)
    expect(result.first.phase).toBe("verify")
    expect(result.first.exit).toMatchObject({ reason: "release_wait" })
    expect(result.second.assignment).toBeUndefined()
    expect(result.record.stage).toBe("verify")
  })
}

test("an unrelated Need must not waive missing staging release validation", async () => {
  const result = await probe(true, true, "T1")
  expect(result.first.phase).toBe("verify")
  expect(result.first.instructions).toContain("Release slice 3 has not passed validation")
  expect(result.first.then_do).toBe("qualitylayer check slice 3")
  expect(result.first.assignment).toBeUndefined()
  expect(result.record.verificationCurrent).toBe(false)
})
