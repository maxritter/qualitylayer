import { afterEach, beforeAll, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { buildHelpers } from "../helpers/buildSuite.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { iterationBlock } from "../helpers/fixtures.ts"
import { fixtureOutputPath, runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder } from "../helpers/walkedRepo.ts"

let repo: TmpRepo
beforeAll(ensureBuilt)
afterEach(async () => {
  await repo?.cleanup()
})

// One scripted walk to Verify's stop; each test works on a copy of it.
const walk = ladder({ rungs: ["verify"] })

/** The task as the scripted agent left it at Verify's stop, in a repository of this test's own. */
async function atVerify() {
  const walked = await walk.at("verify")
  repo = walked.repo
  return walked.trace
}

test("a deployment-blocked round ends Verify at its environment exit and spends no judge run", async () => {
  await atVerify()
  const assigned = await buildHelpers(() => repo).assignJudge()
  expect(assigned.assignment).toBeString()
  const evidence = fixtureOutputPath(repo, assigned.evidence, "judge evidence")
  const path = fixtureOutputPath(repo, assigned.record_in, "judge record_in")
  await mkdir(evidence, { recursive: true })
  await Bun.write(
    join(evidence, "deploy.txt"),
    "Local staging fixture: deployment failed; version endpoint unavailable\n",
  )
  const block = iterationBlock(1, true, false, "deploy.txt")
    .replace("### Iteration 1", `### Iteration 1\n\n**Assignment:** ${String(assigned.assignment)}`)
    .replace(
      "[PASS] scenario 1: all steps as expected",
      "[FAIL] scenario 1: environment: local staging deployment failed",
    )
    .replaceAll("all steps as expected", "all steps as expected — `evidence/deploy.txt`")
    .replace(
      "local staging deployment failed",
      "local staging deployment failed — `evidence/deploy.txt`",
    )
    .replace("observed on the built binary", "observed on the built binary — `evidence/deploy.txt`")
    .replace("unknown flag exits 1", "unknown flag exits 1 — `evidence/deploy.txt`")
    // The point the scenario proves cannot pass while the scenario fails.
    .replace(
      "[PASS] done 1:",
      "[FAIL] done 1: environment: local staging deployment failed — `evidence/deploy.txt`;",
    )
    .replace("**Result:** pass", "**Result:** fail")
  await Bun.write(path, `${await Bun.file(path).text()}\n${block}`)
  const judges = (assigned.helpers ?? (assigned.helper ? [assigned.helper] : [])) as {
    id: string
    role: string
  }[]
  for (const judge of judges.filter((helper) => helper.role === "judge"))
    expect((await repo.run(["progress", "done", "--agent", judge.id])).json.ok).toBe(true)
  const blocked = (await repo.run(["verify", "judge"])).json
  // The review turns to the person only when every point passes: a blocked environment ends Verify at its exit.
  expect(blocked.phase).toBe("verify")
  expect(blocked.exit).toMatchObject({ reason: "environment" })
  expect(JSON.stringify(blocked.exit)).toContain("local staging deployment failed")
}, 180_000)

test("check all and the Verify verbs show a same-SHA CI parity warning from a local gh fixture", async () => {
  await atVerify()
  const head = (await repo.git(["rev-parse", "HEAD"])).trim()
  // Like the real `gh`, name the branch the pull request comes from: a task follows only its own
  // branch's pull request.
  const branch = (await repo.git(["branch", "--show-current"])).trim()
  const pull = {
    number: 7,
    title: "Version",
    url: "https://github.com/fixture/repo/pull/7",
    state: "OPEN",
    headRefName: branch,
    headRefOid: head,
    statusCheckRollup: [
      { name: "Validate Bazel dependencies are up to date", conclusion: "FAILURE" },
    ],
  }
  const ghHome = join(repo.root, "gh-home.txt")
  fakeExecutable(
    join(repo.root, "stubs"),
    "gh",
    `await Bun.write(${JSON.stringify(ghHome)}, process.env.HOME ?? ""); console.log(${JSON.stringify(JSON.stringify(pull))})\n`,
  )
  const checked = (await repo.run(["check", "all"])).json
  expect(checked.passed).toBe(true)
  expect(checked.warnings).toEqual([
    expect.stringContaining("Validate Bazel dependencies are up to date"),
  ])
  expect(await Bun.file(ghHome).text()).toBe(repo.home)
  // `next` only reads; the verbs carry the warning, as `check all` did.
  const warned = (await repo.run(["verify", "judge"])).json
  expect(JSON.stringify(warned.warnings)).toContain(
    `check all passed at ${head}, but PR #7 CI failed`,
  )
  fakeExecutable(
    join(repo.root, "stubs"),
    "gh",
    `console.log(${JSON.stringify(JSON.stringify({ ...pull, headRefOid: "older-sha" }))})\n`,
  )
  expect((await repo.run(["check", "all"])).json.warnings).toBeUndefined()
}, 180_000)

test("release validation against the deployed commit gates the real judge command", async () => {
  const trace = await atVerify()
  const statePath = join(repo.root, "staging.json")
  fakeExecutable(
    join(repo.root, "stubs"),
    "staging-check",
    `
const state = await Bun.file(${JSON.stringify(statePath)}).json()
const head = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim()
console.log(JSON.stringify({ deploy: state.status, deployed: state.head, expected: head }))
process.exit(state.status === "ready" && state.head === head ? 0 : 1)
`,
  )
  const details = join(taskFolder(repo.repo, trace.taskSlug), "agents", "02-implement.md")
  await Bun.write(
    details,
    (await Bun.file(details).text())
      .replace(
        "### Slice 2: The help text lists the flag",
        "### Slice 2: The help text lists the flag\n\n**Release:** yes",
      )
      .replace(
        "**Validation:** automated: `bun test` · manual: read the help output once",
        "**Validation:** automated: `staging-check` · manual: inspect staging",
      ),
  )
  expect(
    (
      await repo.run([
        "plan",
        "amend",
        "--by",
        "agent",
        "--note",
        "require deployed-version validation before judges",
      ])
    ).json.ok,
  ).toBe(true)
  const resumed = await runAgent(repo, "", { build: true, stopAt: "verify" })
  expect(resumed.final.json.phase).toBe("verify")
  const head = (await repo.git(["rev-parse", "HEAD"])).trim()
  await Bun.write(statePath, JSON.stringify({ status: "queued", head }))
  expect((await repo.run(["check", "slice", "2"])).json.passed).toBe(false)
  const queued = (await repo.run(["verify", "judge"])).json
  expect(queued.assignment).toBeUndefined()
  expect(queued.then_do).toBe("qualitylayer check slice 2")
  await Bun.write(statePath, JSON.stringify({ status: "ready", head: "older-version" }))
  expect((await repo.run(["check", "slice", "2"])).json.passed).toBe(false)
  expect((await repo.run(["verify", "judge"])).json.assignment).toBeUndefined()
  await Bun.write(statePath, JSON.stringify({ status: "ready", head }))
  expect((await repo.run(["check", "slice", "2"])).json.passed).toBe(true)
  const finalChecks = (await repo.run(["verify", "judge"])).json
  expect(finalChecks.assignment).toBeUndefined()
  expect(finalChecks.command).toBeString()
  expect((await buildHelpers(() => repo).assignJudge()).assignment).toBeString()
}, 180_000)
