import { afterAll, expect, test } from "bun:test"
import { cpSync, existsSync, rmSync } from "node:fs"
import { chmod, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { excludeArtifacts } from "../../src/core/artifact/store.ts"
import { patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import {
  ensureFinalReview,
  pendingDecision,
  readGate,
  record,
  saveDecision,
  settle,
} from "../../src/core/gate/gate.ts"
import {
  approvalFields,
  buildRevision,
  documentRevision,
  evidenceRevision,
  gateRevision,
} from "../../src/core/gate/revision.ts"
import { recordNeed } from "../../src/core/need/need.ts"
import { shipVerb } from "../../src/core/next.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { readShipRecord, writeShipRecord } from "../../src/core/ship/choice.ts"
import { closeTask } from "../../src/core/ship/closing-record.ts"
import {
  appendEvent,
  createTask,
  loadTask,
  patchReadme,
  readEvents,
  readmeFrontmatter,
  type Task,
} from "../../src/core/task/store.ts"
import {
  readAssignment,
  verificationContextRevision,
  verificationCurrent,
} from "../../src/core/verification.ts"
import { err, realCtx } from "../../src/ctx.ts"
import { iterationBlock } from "../helpers/fixtures.ts"
import { verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

async function fixture(passed = false) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-closing-record-git-")))
  const repo = join(root, "repo")
  const home = join(root, "home")
  await mkdir(repo)
  await mkdir(home)
  const env = {
    ...process.env,
    HOME: home,
    QUALITYLAYER_HOME: join(home, ".qualitylayer"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  }
  const git = async (...args: string[]) => {
    const child = Bun.spawn(["git", ...args], { cwd: repo, env, stdout: "pipe", stderr: "pipe" })
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    if (code !== 0) throw new Error(`${args[0]}: ${stderr}`)
    return stdout
  }
  await git("init", "-q")
  await git("config", "user.name", "Closure fixture")
  await git("config", "user.email", "closure@example.invalid")
  await mkdir(join(repo, "src"))
  await writeFile(join(repo, "src", "main.ts"), "approved A\n")
  await writeFile(join(repo, "side.txt"), "unrelated base\n")
  await writeFile(join(repo, "other.txt"), "base\n")
  await git("add", "other.txt", "side.txt", "src/main.ts")
  await git("commit", "-qm", "base")
  const base = (await git("rev-parse", "HEAD")).trim()
  const ctx = realCtx({ env, cwd: repo })
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error(found.error.message)
  let task = await createTask(ctx, found.data, "Keep the closing records", { type: "feature" })
  task = { ...task, stage: "verify" }
  if (passed) task = { ...task, iterations: 1 }
  await patchReadme(ctx, task, { base, stage: "verify" })
  if (passed) await patchReadme(ctx, task, { iterations: 1 })
  const folder = `docs/plans/${task.slug}`
  await writeFile(join(task.dir, "02-implement.md"), "# Implement\n")
  await writeFile(
    join(task.dir, "agents/03-verify.md"),
    passed
      ? `# Verify\n\n## Verification\n\n${iterationBlock(1, true, false, "fixture.txt").replace("### Iteration 1", "### Iteration 1\n\n**Assignment:** fixture-judge")}\n`
      : "# Verify\n\n- [MISSING] done 1: The runtime check was not run.\n",
  )
  if (passed)
    await writeFile(
      join(task.runtimeDir, "verification.json"),
      JSON.stringify({
        id: "fixture-judge",
        iteration: 1,
        result: "pass",
        revision: "source-A",
        context: "fixture",
      }),
    )
  await git("add", "--", folder)
  await git("commit", "-qm", "tracked task records")
  await writeFile(join(task.dir, "02-implement.md"), "# Implement\n\nA tracked record changed.\n")
  await writeFile(
    join(task.dir, "03-verify.md"),
    passed
      ? "# Verify\n\n## Why\n\nApproved source A.\n\n## Checks\n\nSource A passed the synthetic fixture checks.\n"
      : "# Verify\n\n## Why\n\nThe current change.\n\n## Checks\n\nThe runtime check remains unverified.\n",
  )
  await mkdir(join(task.dir, "records"))
  await mkdir(join(task.dir, "reviews"))
  await writeFile(join(task.dir, "records", "check.txt"), "The check was not run.\n")
  await writeFile(
    join(task.dir, "reviews", "independent.md"),
    "The runtime check remains missing.\n",
  )
  await writeFile(join(repo, "other.txt"), "another session staged this\n")
  await git("add", "other.txt")
  const staged = await git("diff", "--cached", "--binary")
  const hook = join(repo, ".git", "hooks", "pre-commit")
  await writeFile(
    hook,
    `#!/bin/sh\nset -eu\nprintf 'ran\\n' >> "$GIT_DIR/closure-hook-runs"\ngit diff --cached --name-only > "$GIT_DIR/closure-hook-files"\ngit cat-file -e ':${folder}/03-verify.md'\nif test -f "$GIT_DIR/reject-close"; then exit 1; fi\n`,
  )
  await chmod(hook, 0o755)
  return { root, repo, task, ctx, git, staged, folder, env }
}

/**
 * Commit exactly these paths of the fixture's working tree, leaving what another session staged
 * staged. The fixture's setup does not need the writer under test, so plain Git makes the commit.
 */
async function commitOnly(
  f: Awaited<ReturnType<typeof fixture>>,
  paths: string[],
  message: string,
) {
  await f.git("add", "--", ...paths)
  await f.git("commit", "-q", "--no-verify", "--only", "-m", message, "--", ...paths)
  return (await f.git("rev-parse", "HEAD")).trim()
}

type Gate = Awaited<ReturnType<typeof buildGate>>
/** Each distinct approved workflow is built once per file: its folder is kept and put back. */
const kept = new Map<string, { copy: string; gate: Gate }>()
afterAll(() => {
  for (const { copy } of kept.values()) rmSync(copy, { recursive: true, force: true })
  kept.clear()
})

/**
 * A complete synthetic approved workflow on real Git; no real judge or provider is invoked. Built
 * once per kind and restored for every test that closes the same one, at its own path (a
 * repository's id is a hash of its path).
 */
async function fullGate(
  unverified = false,
  scoped: boolean | "tracked" | "records" = false,
  artifact = false,
): Promise<Gate> {
  const key = JSON.stringify([unverified, scoped, artifact])
  const slot = kept.get(key)
  if (slot !== undefined && !existsSync(slot.gate.root)) {
    cpSync(slot.copy, slot.gate.root, {
      recursive: true,
      verbatimSymlinks: true,
      preserveTimestamps: true,
    })
    // A test may replace parts of its context: each gets its own.
    return { ...slot.gate, ctx: realCtx({ env: slot.gate.env, cwd: slot.gate.repo }) }
  }
  const gate = await buildGate(unverified, scoped, artifact)
  if (slot === undefined) {
    const copy = `${gate.root}.fixture`
    cpSync(gate.root, copy, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true })
    kept.set(key, { copy, gate })
  }
  return gate
}

async function buildGate(
  unverified: boolean,
  scoped: boolean | "tracked" | "records",
  artifact: boolean,
) {
  const f = await fixture(true)
  const example = await verifyFixture()
  await example.judge()
  await writeAgentVerify(example)
  const base = (await readmeFrontmatter(f.ctx, f.task)).base
  if (typeof base !== "string") throw new Error("Missing real fixture base")
  for (const [path, content] of example.fs.files) {
    const target = path.startsWith(`${example.task.dir}/`)
      ? join(f.task.dir, path.slice(example.task.dir.length + 1))
      : path.startsWith(`${example.task.runtimeDir}/`)
        ? join(f.task.runtimeDir, path.slice(example.task.runtimeDir.length + 1))
        : null
    if (!target) continue
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
  }
  await patchReadme(f.ctx, f.task, { base, stage: "verify", iterations: 1, title: f.task.title })
  await mkdir(join(f.repo, "scripts"))
  await writeFile(join(f.repo, "scripts", "build.ts"), "// Synthetic fixture build entry.\n")
  const sourceCommit = await commitOnly(
    f,
    [f.folder, "scripts/build.ts"],
    "synthetic code A and records",
  )
  await writeFile(join(f.task.runtimeDir, "slice-commits.json"), JSON.stringify([sourceCommit]))
  if (artifact) {
    // The Plan shows a section of the task's artifact, which QualityLayer keeps out of git.
    await excludeArtifacts(f.ctx, join(f.repo, ".git"), "task")
    await mkdir(join(f.task.dir, "artifacts"), { recursive: true })
    await writeFile(
      join(f.task.dir, "artifacts", "task-list.html"),
      '<main id="task-list"><h1>Tasks</h1></main>\n',
    )
    const plan = join(f.task.dir, "01-plan.md")
    await writeFile(
      plan,
      `${await readFile(plan, "utf8")}\n<!-- ql:artifact artifacts/task-list.html#task-list -->\n**Artifact: Task list.**\n<!-- /ql:artifact -->\n`,
    )
  }
  const planFile = join(f.task.dir, "01-plan.md")
  await writeFile(
    planFile,
    patchFrontmatter(await readFile(planFile, "utf8"), {
      status: "approved",
      approved: true,
      review_digest: await documentRevision(f.ctx, f.task, "01-plan.md"),
      ...(await approvalFields(f.ctx, f.task, "01-plan.md")),
    }),
  )
  await commitOnly(f, [f.folder], "synthetic Plan approval")
  const assignment = await readAssignment(f.ctx, f.task)
  if (!assignment) throw new Error("Missing synthetic passing receipt")
  const revision = await buildRevision(f.ctx, f.task)
  const context = await verificationContextRevision(f.ctx, f.task)
  await writeFile(
    join(f.task.runtimeDir, "verification.json"),
    JSON.stringify({
      ...assignment,
      revision,
      context,
      requirements: await gateRevision(f.ctx, f.task, "01-plan.md"),
      inputs: undefined,
    }),
  )
  const checks = join(f.task.runtimeDir, "checks.json")
  await writeFile(
    checks,
    JSON.stringify(
      JSON.parse(await readFile(checks, "utf8")).map((row: Record<string, unknown>) => ({
        ...row,
        revision,
      })),
    ),
  )
  const verify = join(f.task.dir, "agents/03-verify.md")
  await writeFile(
    verify,
    (await readFile(verify, "utf8")).replaceAll(assignment.revision, revision),
  )
  await commitOnly(f, [f.folder], "synthetic source-matched verification")
  const scopedProof = scoped
    ? `${scoped === "records" ? "records" : "evidence"}/closing-scoped.txt`
    : undefined
  if (scopedProof) {
    // The passing round cites a proof it captured after the last commit, as the judge's record does:
    // the receipt binds it, and git never holds it.
    const original = await readFile(verify, "utf8")
    expect(original).toContain("- [PASS] dod T2: observed")
    await writeFile(
      verify,
      original.replace(
        "- [PASS] dod T2: observed",
        `- [PASS] dod T2: observed — \`${scopedProof}\``,
      ),
    )
    await mkdir(dirname(join(f.task.dir, scopedProof)), { recursive: true })
    await writeFile(
      join(f.task.dir, scopedProof),
      "The owned scoped check passed after the last commit.\n",
    )
    const receipt = join(f.task.runtimeDir, "verification.json")
    await writeFile(
      receipt,
      JSON.stringify({
        ...JSON.parse(await readFile(receipt, "utf8")),
        proof: { [scopedProof]: await evidenceRevision(f.ctx, join(f.task.dir, scopedProof)) },
      }),
    )
    expect(await f.git("ls-files", "--", `${f.folder}/${scopedProof}`)).toBe("")
    if (scoped === "tracked")
      await commitOnly(f, [`${f.folder}/${scopedProof}`], "synthetic captured proof")
  }
  expect(await verificationCurrent(f.ctx, f.task)).toBe(true)
  if (unverified)
    expect(
      (
        await recordNeed(f.ctx, f.task, {
          for: "T2",
          kind: "account",
          words: "A dummy account is unavailable. Its owner can provide it.",
        })
      ).ok,
    ).toBe(true)
  const gate = await ensureFinalReview(f.ctx, f.task)
  if (!gate) throw new Error("Missing Review")
  // The approval as saved and not yet applied: each test applies it under its own conditions.
  const approval = await saveDecision(f.ctx, f.task, "approved", {
    by: "cockpit",
    gateId: gate.id,
    revision: gate.revision,
  })
  expect(approval.ok, JSON.stringify(approval)).toBe(!unverified)
  const approved = await readGate(f.ctx, f.task)
  if (!approved) throw new Error("Missing saved approval")
  await writeFile(join(f.repo, ".git", "closure-hook-runs"), "")
  return { ...f, approved, scopedProof }
}

test("real closing preserves current untracked scoped proof without requiring an evidence commit", async () => {
  const f = await fullGate(false, true)
  try {
    if (!f.scopedProof) throw new Error("Missing untracked scoped proof fixture")
    const proof = `${f.folder}/${f.scopedProof}`
    const contents = await readFile(join(f.task.dir, f.scopedProof), "utf8")
    const result = await settle(f.ctx, f.task, f.approved, { app: true })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect((await readmeFrontmatter(f.ctx, f.task)).stage).toBe("shipped")
    expect((await readGate(f.ctx, f.task))?.id).toBe(f.approved.id)
    expect((await readGate(f.ctx, f.task))?.settled).toBe(true)
    expect(await f.git("diff", "--cached", "--binary")).toBe(f.staged)
    expect(await f.git("ls-files", "--", proof)).toBe("")
    expect(await f.git("ls-tree", "-r", "--name-only", "HEAD", "--", proof)).toBe("")
    expect(await f.git("ls-files", "--others", "--", proof)).toContain(proof)
    expect(await readFile(join(f.task.dir, f.scopedProof), "utf8")).toBe(contents)
    expect(await verificationCurrent(f.ctx, f.task)).toBe(true)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test("real closing reads the Plan's artifact live, since git never holds it", async () => {
  const f = await fullGate(false, false, true)
  try {
    const artifact = `${f.folder}/artifacts/task-list.html`
    expect(await f.git("check-ignore", "--", artifact)).toContain(artifact)
    const result = await settle(f.ctx, f.task, f.approved, { app: true })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect((await readmeFrontmatter(f.ctx, f.task)).stage).toBe("shipped")
    expect(await f.git("ls-tree", "-r", "--name-only", "HEAD", "--", artifact)).toBe("")
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test("real closing keeps the person's approval when the Plan's git-excluded artifact changed after it", async () => {
  const f = await fullGate(false, false, true)
  try {
    const head = (await f.git("rev-parse", "HEAD")).trim()
    await writeFile(
      join(f.task.dir, "artifacts", "task-list.html"),
      '<main id="task-list"><h1>A different design</h1></main>\n',
    )
    const result = await settle(f.ctx, f.task, f.approved, { app: true })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect((await readmeFrontmatter(f.ctx, f.task)).stage).toBe("shipped")
    expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
    expect((await f.git("rev-parse", "HEAD")).trim()).toBe(head)
    expect(await f.git("diff", "--cached", "--binary")).toBe(f.staged)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test("real closing preserves an approved local proof without requiring it in Git", async () => {
  const f = await fullGate(false, "records")
  try {
    if (!f.scopedProof) throw new Error("Missing scoped proof fixture")
    const proof = `${f.folder}/${f.scopedProof}`
    const exclude = join(f.repo, ".git", "info", "exclude")
    await writeFile(exclude, `${await readFile(exclude, "utf8")}\n/${proof}\n`)
    expect(await f.git("check-ignore", "--", proof)).toContain(proof)
    const head = (await f.git("rev-parse", "HEAD")).trim()
    const result = await settle(f.ctx, f.task, f.approved, { app: true })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect((await readmeFrontmatter(f.ctx, f.task)).stage).toBe("shipped")
    expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
    expect((await f.git("rev-parse", "HEAD")).trim()).toBe(head)
    expect(await f.git("diff", "--cached", "--binary")).toBe(f.staged)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

// The person's approval always saves and stays (Max, 10 November 2026): owned code committed after
// it does not take it back, and closing leaves the shared index and the untracked proof alone.
test("real closing keeps the approval when owned code changed after it, without touching the shared index", async () => {
  const f = await fullGate(false, true)
  try {
    if (!f.scopedProof) throw new Error("Missing untracked scoped proof fixture")
    await writeFile(
      join(f.repo, "scripts", "build.ts"),
      "// The owned code changed after approval and was committed by hand.\n",
    )
    await f.git("commit", "--no-verify", "-m", "manual change", "--", "scripts/build.ts")
    const head = (await f.git("rev-parse", "HEAD")).trim()
    const result = await settle(f.ctx, f.task, f.approved, { app: true })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect((await readmeFrontmatter(f.ctx, f.task)).stage).toBe("shipped")
    expect((await f.git("rev-parse", "HEAD")).trim()).toBe(head)
    expect(await f.git("diff", "--cached", "--binary")).toBe(f.staged)
    expect(await f.git("ls-files", "--", `${f.folder}/${f.scopedProof}`)).toBe("")
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

// Until 10 November 2026 an approved final gate found at Verify was retired into history and a new
// approval was asked for. A saved approval is never retired (Max): it closes the task from Verify
// too, as approved, since the recheck did not finish. These two tests asserted the retirement.
// Three steps: "back at Verify" is Verify rechecking, a pass that a `verify_reopened` record reopened.
test("a final approval left while Verify rechecks closes the task, with nothing retired", async () => {
  const f = await fullGate(false, true)
  try {
    if (!f.scopedProof) throw new Error("Missing scoped proof")
    const head = (await f.git("rev-parse", "HEAD")).trim()
    await writeFile(join(f.task.runtimeDir, "closing-pending"), `${f.approved.id}\n`)
    await appendEvent(f.ctx, f.task, { event: "verify_reopened", from: "verify", to: "verify" })
    await writeFile(
      join(f.task.dir, f.scopedProof),
      "The output changed after the saved approval.\n",
    )
    const verifying = { ...f.task, stage: "verify" as const }
    const applied = await settle(f.ctx, verifying, f.approved, { app: true })
    expect(applied.ok, JSON.stringify(applied)).toBe(true)
    const kept = await readGate(f.ctx, verifying)
    expect(kept?.id).toBe(f.approved.id)
    expect(kept?.decision).toBe("approved")
    expect(kept?.settled).toBe(true)
    const repo = await resolveRepo(f.ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    const reloaded = await loadTask(f.ctx, repo.data, verifying.slug)
    expect(reloaded?.stage).toBe("shipped")
    if (!reloaded) throw new Error("Missing reloaded task")
    expect(await pendingDecision(f.ctx, reloaded)).toBeNull()
    expect(await f.ctx.fs.exists(join(verifying.runtimeDir, "closing-pending"))).toBe(false)
    expect((await readmeFrontmatter(f.ctx, verifying)).stage).toBe("shipped")
    // The recheck it was in did not finish: the record claims the approval, not a pass.
    expect((await readmeFrontmatter(f.ctx, verifying)).status).toBe("approved")
    expect(
      (await readEvents(f.ctx, verifying)).some((event) => event.event === "gate_superseded"),
    ).toBe(false)
    expect((await f.git("rev-parse", "HEAD")).trim()).toBe(head)
    expect(await f.git("diff", "--cached", "--binary")).toBe(f.staged)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test("the agent's ship applies a final approval found while Verify rechecks: no second approval is asked for", async () => {
  const f = await fullGate()
  try {
    await writeFile(join(f.task.runtimeDir, "closing-pending"), `${f.approved.id}\n`)
    await appendEvent(f.ctx, f.task, { event: "verify_reopened", from: "verify", to: "verify" })
    const verifying = { ...f.task, stage: "verify" as const }
    expect(await verificationCurrent(f.ctx, verifying)).toBe(true)
    const resumed = await shipVerb({ ...f.ctx, managedRunPurpose: "task" })
    expect(resumed.ok, JSON.stringify(resumed)).toBe(true)
    if (!resumed.ok) throw new Error(resumed.error.message)
    expect(resumed.data.handed_off).not.toBe(true)
    expect((await readmeFrontmatter(f.ctx, verifying)).stage).toBe("shipped")
    const kept = await readGate(f.ctx, verifying)
    expect(kept?.id).toBe(f.approved.id)
    expect(kept?.decision).toBe("approved")
    expect(kept?.settled).toBe(true)
    expect(
      (await readEvents(f.ctx, verifying)).some((event) => event.event === "gate_superseded"),
    ).toBe(false)
    // The same approval sent again from the page is no error and changes nothing.
    expect(
      (
        await record(f.ctx, verifying, "approved", {
          by: "cockpit",
          gateId: f.approved.id,
          revision: f.approved.revision,
        })
      ).ok,
    ).toBe(true)
    expect((await readmeFrontmatter(f.ctx, verifying)).stage).toBe("shipped")
    expect(await f.git("diff", "--cached", "--binary")).toBe(f.staged)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test("a crash after writing the closing record retries the same approval and receipt exactly once", async () => {
  const f = await fullGate()
  try {
    await writeShipRecord(f.ctx, f.task, { choice: "commands" })
    const write = f.ctx.fs.atomicWrite
    let interrupted = false
    f.ctx.fs.atomicWrite = async (path, content, options) => {
      if (
        !interrupted &&
        path === join(f.task.runtimeDir, "gate.json") &&
        JSON.parse(content).settled === true
      ) {
        interrupted = true
        throw new Error("Synthetic crash before saving settled approval")
      }
      return write(path, content, options)
    }
    await expect(settle(f.ctx, f.task, f.approved, { app: true })).rejects.toThrow(
      "Synthetic crash",
    )
    f.ctx.fs.atomicWrite = write
    const head = (await f.git("rev-parse", "HEAD")).trim()
    // Atomic single-file settle commits gate.json first: crashing on gate.json leaves it unsettled
    // so retrying converges cleanly to shipped with one closing receipt.
    expect((await readGate(f.ctx, f.task))?.settled).not.toBe(true)
    const repo = await resolveRepo(f.ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    const current = await loadTask(f.ctx, repo.data, f.task.slug)
    expect(current?.stage).toBe("verify")
    if (!current) throw new Error("Missing canonical retry task")
    expect((await settle(f.ctx, current, f.approved, { app: true })).ok).toBe(true)
    const ready = await readFile(join(f.task.runtimeDir, "closing-ready.json"), "utf8")
    const shipped = await readFile(join(f.task.runtimeDir, "ship.json"), "utf8")
    expect((await readmeFrontmatter(f.ctx, current)).stage).toBe("shipped")
    expect((await readGate(f.ctx, current))?.id).toBe(f.approved.id)
    expect((await readGate(f.ctx, current))?.settled).toBe(true)
    expect(await f.ctx.fs.exists(join(current.runtimeDir, "closing-pending"))).toBe(false)
    expect(await readFile(join(current.runtimeDir, "closing-ready.json"), "utf8")).toBe(ready)
    expect(await readFile(join(current.runtimeDir, "ship.json"), "utf8")).toBe(shipped)
    expect((await readShipRecord(f.ctx, current))?.choice).toBe("commands")
    expect((await f.git("rev-parse", "HEAD")).trim()).toBe(head)
    expect(
      (await readEvents(f.ctx, current)).some((event) => event.event === "gate_superseded"),
    ).toBe(false)
    expect(await f.git("diff", "--cached", "--binary")).toBe(f.staged)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test("an actual remote clone closes its approved record without invoking a rejecting commit hook", async () => {
  const source = await fullGate()
  try {
    const clone = join(source.root, "normal-retry-clone")
    await source.git("clone", "--quiet", source.repo, clone)
    const git = (...args: string[]) => source.git("-C", clone, ...args)
    await git("config", "user.name", "Remote clone fixture")
    await git("config", "user.email", "clone@example.invalid")
    const ctx = realCtx({
      cwd: clone,
      env: { ...source.env, QUALITYLAYER_HOME: join(source.root, "clone-home") },
    })
    const found = await resolveRepo(ctx)
    if (!found.ok) throw new Error(found.error.message)
    const task = await loadTask(ctx, found.data, source.task.slug)
    if (!task) throw new Error("The cloned workflow was not loaded")
    await mkdir(dirname(task.runtimeDir), { recursive: true })
    await cp(source.task.runtimeDir, task.runtimeDir, { recursive: true })
    await rm(join(task.runtimeDir, "gate.json"), { force: true })
    await rm(join(task.runtimeDir, "events.ndjson"), { force: true })
    // Verify's mode is read from the record: the pass that stands turns the page to the person.
    await appendEvent(ctx, task, { event: "verify_result", passed: true, iteration: 1 })
    await patchReadme(ctx, task, { base_ref: (await git("branch", "--show-current")).trim() })
    await writeFile(join(clone, "other.txt"), "another session staged this\n")
    await git("add", "other.txt")
    const staged = await git("diff", "--cached", "--binary")
    const gate = await ensureFinalReview(ctx, task)
    if (!gate?.finalReview) throw new Error("Missing cloned Review")
    expect(
      (
        await record(ctx, task, "approved", {
          by: "cockpit",
          gateId: gate.id,
          revision: gate.revision,
        })
      ).ok,
    ).toBe(true)
    const approved = await readGate(ctx, task)
    if (!approved) throw new Error("Missing cloned approval")
    const hook = join(clone, ".git", "hooks", "pre-commit")
    await writeFile(
      hook,
      `#!/bin/sh\nset -eu\nif test ! -f "$GIT_DIR/refused-once"; then\n  printf once > "$GIT_DIR/refused-once"\n  exit 1\nfi\n`,
    )
    await chmod(hook, 0o755)
    const before = await git("rev-parse", "HEAD")
    expect((await settle(ctx, task, approved, { app: true })).ok).toBe(true)
    expect((await readGate(ctx, task))?.id).toBe(approved.id)
    expect((await readGate(ctx, task))?.settled).toBe(true)
    expect((await readmeFrontmatter(ctx, task)).stage).toBe("shipped")
    expect((await readmeFrontmatter(ctx, task)).status).toBe("verified")
    expect(await git("diff", "--cached", "--binary")).toBe(staged)
    expect(await git("rev-parse", "HEAD")).toBe(before)
    expect(await ctx.fs.exists(join(clone, ".git", "refused-once"))).toBe(false)
  } finally {
    await rm(source.root, { recursive: true, force: true })
  }
})

test("closing writes tracked and new workflow records without staging, committing or running hooks", async () => {
  const f = await fixture()
  try {
    const head = (await f.git("rev-parse", "HEAD")).trim()
    const index = await f.git("write-tree")
    await writeFile(join(f.repo, ".git", "reject-close"), "a hook must not be invoked\n")
    const result = await closeTask(f.ctx, { ...f.task, stage: "shipped" } as Task)
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect((await f.git("rev-parse", "HEAD")).trim()).toBe(head)
    expect(await f.git("write-tree")).toBe(index)
    expect(await f.git("diff", "--cached", "--binary")).toBe(f.staged)
    expect(await f.ctx.fs.exists(join(f.repo, ".git", "closure-hook-runs"))).toBe(false)
    expect(await readFile(join(f.task.dir, "03-verify.md"), "utf8")).toContain("current change")
    expect(await f.ctx.fs.exists(join(f.task.dir, "records", "pull-request-body.md"))).toBe(true)
    expect((await readmeFrontmatter(f.ctx, f.task)).status).toBe("approved")
    const ready = await readFile(join(f.task.runtimeDir, "closing-ready.json"), "utf8")
    expect((await closeTask(f.ctx, f.task)).ok).toBe(true)
    expect(await readFile(join(f.task.runtimeDir, "closing-ready.json"), "utf8")).toBe(ready)
    expect((await f.git("rev-parse", "HEAD")).trim()).toBe(head)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test("closing still checks live source authority before writing its record", async () => {
  const f = await fixture()
  try {
    const before = await readFile(join(f.task.dir, "01-plan.md"), "utf8")
    const head = await f.git("rev-parse", "HEAD")
    let checked = ""
    const result = await closeTask(f.ctx, f.task, {
      authority: async (checkout) => {
        checked = checkout
        return err({ code: "review_pending", message: "Approved source changed" })
      },
    })
    expect(result).toMatchObject({ ok: false, error: { code: "review_pending" } })
    expect(checked).toBe(f.repo)
    expect(await readFile(join(f.task.dir, "01-plan.md"), "utf8")).toBe(before)
    expect(await f.ctx.fs.exists(join(f.task.runtimeDir, "closing-ready.json"))).toBe(false)
    expect(await f.git("rev-parse", "HEAD")).toBe(head)
    expect(await f.git("diff", "--cached", "--binary")).toBe(f.staged)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})
