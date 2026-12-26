import { expect, test } from "bun:test"
import { join } from "node:path"
import { writeConfig } from "../../src/core/config.ts"
import { releaseWaiting } from "../../src/core/judge-environment.ts"
import { readNeeds, recordNeed } from "../../src/core/need/need.ts"
import { brief, verifyVerbCmd } from "../../src/core/next.ts"
import { quotedBlock } from "../../src/core/quoted.ts"
import { verificationCurrent } from "../../src/core/verification.ts"
import { FIXTURE_CARDS } from "../helpers/fixtures.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

/** A release slice after the two of the build, and its card. */
const withRelease = (cards: string, n: number, id: string, title: string, check: string) =>
  cards
    .replace(
      "#### T1",
      `### Slice ${n}: ${title}

**Release:** yes

- [ ] ${id} ${title}

**Validation:** automated: \`${check}\`

#### T1`,
    )
    .replace(
      "## Proof order",
      `#### ${id}
- **Objective:** ${title}.
- **Files:** none
- **Done when:**
  - it reports this commit

## Proof order`,
    )

/** A reply's step text: inline, or the file a long one is kept in. */
async function words(
  f: Awaited<ReturnType<typeof verifyFixture>>,
  data: Record<string, unknown>,
): Promise<string> {
  const ref = data.instructions_ref
  return typeof ref === "string" ? f.ctx.fs.readFile(ref) : String(data.instructions)
}

const releasePlan = withRelease(FIXTURE_CARDS, 3, "T4", "Deploy staging", "check-staging-version")

test("release validation must pass at HEAD before judges are assigned", async () => {
  const f = await verifyFixture(releasePlan)
  const refused = await verifyVerbCmd(f.ctx, "judge")
  if (!refused.ok) throw new Error(refused.error.message)
  expect(refused.data.assignment).toBeUndefined()
  expect(await words(f, refused.data)).toContain(
    "Release slice 3 has not passed validation at head",
  )
  expect(refused.data.then_do).toBe("qualitylayer check slice 3")
  const path = join(f.task.runtimeDir, "checks.json")
  const before = JSON.parse(await f.ctx.fs.readFile(path))
  const record = { ...before[0], scope: "slice 3", command: "check-staging-version", head: "head" }
  await f.ctx.fs.writeFile(path, JSON.stringify([...before, record]))
  const ready = await verifyVerbCmd(f.ctx, "judge")
  expect(ready.ok && ready.data.assignment).toBeString()
  f.commitCode()
  const stale = await verifyVerbCmd(f.ctx, "judge")
  expect(stale.ok && stale.data.assignment).toBeUndefined()
})

/** Records the release slice's validation at the current commit, passing or failing. */
async function validated(f: Awaited<ReturnType<typeof verifyFixture>>, exit: number) {
  const path = join(f.task.runtimeDir, "checks.json")
  const before = JSON.parse(await f.ctx.fs.readFile(path))
  const record = {
    ...before[0],
    scope: "slice 3",
    command: "check-staging-version",
    head: "head",
    exit,
  }
  await f.ctx.fs.writeFile(path, JSON.stringify([...before, record]))
}

test("a stale release asks the lead to redeploy the granted target, never main or production", async () => {
  const f = await verifyFixture(releasePlan)
  const waiting = await verifyVerbCmd(f.ctx, "judge")
  if (!waiting.ok) throw new Error(waiting.error.message)
  const text = await words(f, waiting.data)
  expect(text).toContain("redeploy this commit only to the target named by T4")
  expect(text).toContain("A release label or a validation result is not a grant")
  expect(text).toContain("never main, a merge, a pull request merge or production")
  expect(text).toContain("--for T4")
  // A preview built from the task branch is a granted target too; the push still opens no PR.
  expect(text).toContain("push only that branch and open no pull request")
  expect(waiting.data.then_do).toBe("qualitylayer check slice 3")
  expect((await f.reload()).stage).toBe("verify")
})

test("a release validation that failed at this commit says so and still offers the way to the person's review", async () => {
  const f = await verifyFixture(releasePlan)
  await validated(f, 1)
  const reply = await verifyVerbCmd(f.ctx, "judge")
  if (!reply.ok) throw new Error(reply.error.message)
  expect(await words(f, reply.data)).toContain("its validation already failed at this commit")
  expect(await words(f, reply.data)).toContain("qualitylayer need --kind permission")
  expect((await f.reload()).stage).toBe("verify")
})

test("a need recorded on the release task ends Verify with its question; an unrelated need does not skip the redeploy", async () => {
  const f = await verifyFixture(releasePlan)
  const other = await recordNeed(f.ctx, f.task, {
    for: "T1",
    kind: "secret",
    words: "A Stripe test key. The payment test calls Stripe.",
    check: "STRIPE_KEY",
  })
  expect(other.ok).toBe(true)
  const still = await verifyVerbCmd(f.ctx, "judge")
  expect(still.ok && still.data.then_do).toBe("qualitylayer check slice 3")
  const asked = await recordNeed(f.ctx, f.task, {
    for: "T4",
    kind: "permission",
    words: "Allow a deploy to staging. The live API checks need the current version.",
  })
  expect(asked.ok).toBe(true)
  const reply = await verifyVerbCmd(f.ctx, "judge")
  if (!reply.ok) throw new Error(reply.error.message)
  expect(reply.data.phase).toBe("verify")
  expect(reply.data.exit).toMatchObject({ reason: "release_wait" })
  expect(reply.data.question).toMatchObject({ id: expect.stringMatching(/^verify-exit-/) })
  expect((await f.reload()).stage).toBe("verify")
})

test("with the independent review off, a need on the release task ends Verify with its question, not another check slice", async () => {
  const f = await verifyFixture(releasePlan)
  await writeConfig(f.ctx, { independentReview: { enabled: false } })
  const waiting = await brief(f.ctx, "verify")
  expect(waiting.ok && waiting.data.then_do).toBe("qualitylayer check slice 3")
  const asked = await recordNeed(f.ctx, f.task, {
    for: "T4",
    kind: "permission",
    words: "Allow a deploy to staging. The live API checks need the current version.",
  })
  expect(asked.ok).toBe(true)
  const reply = await brief(f.ctx, "verify")
  if (!reply.ok) throw new Error(reply.error.message)
  expect(reply.data.phase).toBe("verify")
  expect(reply.data.exit).toMatchObject({ reason: "release_wait" })
  const task = await f.reload()
  expect(task.stage).toBe("verify")
})

/** The release fixture with a need recorded on its deploy task, T4. */
async function blockedRelease(independent: boolean, outline = releasePlan) {
  const f = await verifyFixture(outline)
  await writeConfig(f.ctx, { independentReview: { enabled: independent } })
  const asked = await recordNeed(f.ctx, f.task, {
    for: "T4",
    kind: "permission",
    words: "Allow a deploy to staging. Its live validation cannot run before it is deployed.",
  })
  expect(asked.ok).toBe(true)
  return f
}

/** Nothing was settled for the person: the need stays open and nothing counts as verified. */
async function nothingSettled(f: Awaited<ReturnType<typeof verifyFixture>>) {
  const task = await f.reload()
  expect((await readNeeds(f.ctx, task))[0]?.state).toBe("open")
  expect(await verificationCurrent(f.ctx, task)).toBe(false)
}

/** Where Verify stands after a reply: its phase, and Verify's mode when it turned to the person. */
const phaseOf = (reply: Awaited<ReturnType<typeof brief>>) =>
  reply.ok ? `${String(reply.data.phase)}${reply.data.mode === "yours" ? ":yours" : ""}` : "refused"

for (const independent of [true, false])
  test(`another release that can still be validated is not skipped for a blocked one (independent review ${independent ? "on" : "off"})`, async () => {
    const outline = withRelease(releasePlan, 4, "T5", "Deploy the preview", "check-preview-version")
    const f = await blockedRelease(independent, outline)
    await f.recordChecks()
    const reply = await brief(f.ctx, "verify")
    expect(phaseOf(reply)).not.toBe("verify:yours")
    expect(reply.ok && reply.data.then_do).toBe("qualitylayer check slice 4")
    await nothingSettled(f)
  })

for (const independent of [true, false])
  test(`the project checks run before a blocked release defers (independent review ${independent ? "on" : "off"})`, async () => {
    const f = await blockedRelease(independent)
    await f.ctx.fs.remove(join(f.task.runtimeDir, "checks.json"))
    expect(phaseOf(await brief(f.ctx, "verify"))).not.toBe("verify:yours")
    await nothingSettled(f)
  })

test("a release validation that passed in part is not described as failed", async () => {
  const f = await verifyFixture(
    releasePlan.replace(
      "automated: `check-staging-version`",
      "automated: `check-staging-version`; `check-staging-health`",
    ),
  )
  await f.recordChecks()
  const path = join(f.task.runtimeDir, "checks.json")
  const before = JSON.parse(await f.ctx.fs.readFile(path))
  const passed = {
    ...before[0],
    scope: "slice 3",
    command: "check-staging-version",
    head: "head",
    ran: true,
    exit: 0,
  }
  await f.ctx.fs.writeFile(path, JSON.stringify([...before, passed]))
  const wait = await releaseWaiting(f.ctx, f.task)
  expect(wait).not.toBeNull()
  expect(wait?.instructions).not.toContain("validation already failed")
  expect(wait?.instructions).toContain("the deployed version is stale")
})

test("environment-only failures end Verify with its question without spending a fix round", async () => {
  const f = await verifyFixture()
  const assigned = await f.judge(true, false)
  if (!assigned.ok) throw new Error(assigned.error.message)
  const path = String(assigned.data.record_in)
  const original = await f.ctx.fs.readFile(path)
  await f.ctx.fs.writeFile(
    path,
    original
      .replace(
        /- \[PASS\] acceptance (A\d): [^\n]+/g,
        (_, step: string) =>
          `- [FAIL] acceptance ${step}: environment: staging deploy failed before these steps — \`evidence/it1-runtime.txt\``,
      )
      .replace(
        /- \[PASS\] done 1: [^\n]+/,
        "- [FAIL] done 1: environment: staging deploy failed before the flag ran — `evidence/it1-runtime.txt`",
      )
      .replace("**Result:** pass", "**Result:** fail"),
  )
  const blocked = await verifyVerbCmd(f.ctx, "judge")
  if (!blocked.ok) throw new Error(blocked.error.message)
  expect(blocked.data.phase).toBe("verify")
  expect(blocked.data.exit).toMatchObject({
    reason: "environment",
    open: expect.arrayContaining([
      expect.objectContaining({ source: "judge", text: expect.stringContaining("environment:") }),
    ]),
  })
  const task = await f.reload()
  expect(task.stage).toBe("verify")
  expect(task.iterations).toBe(1)
  expect((await f.rounds()).judgeRuns).toBe(0)
  expect(await verificationCurrent(f.ctx, task)).toBe(false)
})

test("a captured environment-only acceptance step ends Verify with its question without a code-fix round", async () => {
  const f = await verifyFixture()
  const assigned = await f.judge(true, false)
  if (!assigned.ok) throw new Error(assigned.error.message)
  const path = String(assigned.data.record_in)
  await f.ctx.fs.writeFile(
    path,
    (await f.ctx.fs.readFile(path))
      .replace(
        /- \[PASS\] acceptance A1: [^\n]+/,
        "- [MISSING] acceptance A1: environment: the provider account is unavailable — `evidence/it1-runtime.txt`",
      )
      .replace("**Result:** pass", "**Result:** fail"),
  )
  const reply = await verifyVerbCmd(f.ctx, "judge")
  if (!reply.ok) throw new Error(reply.error.message)
  expect(reply.data.phase).toBe("verify")
  expect(reply.data.helper).toBeUndefined()
  expect(reply.data.gaps).toBeUndefined()
  expect(reply.data.exit).toMatchObject({
    reason: "environment",
    open: expect.arrayContaining([
      expect.objectContaining({ source: "judge", text: expect.stringContaining("environment:") }),
    ]),
  })
  const task = await f.reload()
  expect((await f.rounds()).judgeRuns).toBe(0)
  expect(await verificationCurrent(f.ctx, task)).toBe(false)
})

test("a code failure alongside an environment failure still spends a full run", async () => {
  const f = await verifyFixture()
  const assigned = await f.judge(false, false)
  if (!assigned.ok) throw new Error(assigned.error.message)
  const path = String(assigned.data.record_in)
  await f.ctx.fs.writeFile(
    path,
    (await f.ctx.fs.readFile(path))
      .replace(
        /- \[PASS\] acceptance A1: [^\n]+/,
        "- [FAIL] acceptance A1: environment: deploy failed — `evidence/it1-runtime.txt`",
      )
      .replace(
        /- \[PASS\] done 1: [^\n]+/,
        "- [FAIL] done 1: environment: deploy failed — `evidence/it1-runtime.txt`",
      ),
  )
  const reply = await brief(f.ctx, "verify")
  if (!reply.ok) throw new Error(reply.error.message)
  expect((await f.rounds()).judgeRuns).toBe(1)
  // A failed judgement keeps the task in Verify, fixing (plan §3.2).
  expect(reply.data.phase).toBe("verify")
  expect(reply.data.mode).toBe("fixing")
  expect(reply.data.gaps).toEqual([
    expect.objectContaining({ subject: "dod T2", text: quotedBlock("the flag prints nothing") }),
  ])
  expect(reply.data.unverified_environment).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        subject: "acceptance A1",
        text: expect.stringContaining("environment:"),
      }),
      expect.objectContaining({ subject: "done 1", text: expect.stringContaining("environment:") }),
    ]),
  )
})

test("an environment label without captured proof cannot skip verification", async () => {
  const f = await verifyFixture()
  const assigned = await f.judge(true, false)
  if (!assigned.ok) throw new Error(assigned.error.message)
  const path = String(assigned.data.record_in)
  await f.ctx.fs.writeFile(
    path,
    (await f.ctx.fs.readFile(path))
      .replace(
        /- \[PASS\] acceptance A1: [^\n]+/,
        "- [MISSING] acceptance A1: environment: an unsupported claim without proof",
      )
      .replace("**Result:** pass", "**Result:** fail"),
  )
  const reply = await verifyVerbCmd(f.ctx, "judge")
  if (!reply.ok) throw new Error(reply.error.message)
  // A failed judgement keeps the task in Verify, fixing (plan §3.2).
  expect(reply.data.phase).toBe("verify")
  expect(reply.data.mode).toBe("fixing")
  expect(reply.data.gaps).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        text: quotedBlock("environment: an unsupported claim without proof"),
      }),
    ]),
  )
  expect(reply.data.unverified_environment).toBeUndefined()
})
