// A factory that goes on after the final review and ends in a publication of its own (a repository's
// copy of Zero-downtime migration with a Staged PR stage): the approval stands while that stage waits,
// the sheet publishes what was approved, and the request it opens settles the stage and ends the task.

import { afterEach, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { chmod, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { ensureFinalReview, readGate } from "../../src/core/gate/gate.ts"
import { writeGate } from "../../src/core/gate/gate-types.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { recordApproval } from "../../src/core/ship/landing.ts"
import type { StepResult } from "../../src/core/ship/publish.ts"
import type { PublishFacts } from "../../src/core/ship/publish-facts.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { gateKeyOf, standingOf } from "../../src/core/task/factory-transition.ts"
import { advance } from "../../src/core/task/machine.ts"
import {
  appendEvent,
  loadTask,
  patchReadme,
  registerProject,
  type Task,
} from "../../src/core/task/store.ts"
import { type Result, realCtx } from "../../src/ctx.ts"
import { taskDetail } from "../../src/server/api-detail.ts"
import { taskDecisionRoute } from "../../src/server/task-decision-route.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true })
})

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}

const URL = "https://github.com/acme/web/pull/7"
const ORIGIN = "git@github.com:acme/web.git"
const GH = `#!/bin/sh
case "$1 $2" in
  "auth status") exit 0 ;;
  "api user") echo tester ;;
  "pr create") echo ${URL} ;;
  *) exit 1 ;;
esac
`

/** A checkout whose ssh to GitHub reaches a bare repository here instead, and a gh that opens request 7. */
async function world() {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "staged-publication-")))
  roots.push(root)
  const [cwd, bare, bin] = [join(root, "repo"), join(root, "web.git"), join(root, "bin")]
  const ctx = realCtx({
    cwd,
    env: {
      HOME: root,
      QUALITYLAYER_HOME: join(root, "home"),
      PATH: `${bin}:${process.env.PATH}`,
      QUALITYLAYER_NO_COCKPIT: "1",
      GIT_AUTHOR_NAME: "T",
      GIT_AUTHOR_EMAIL: "t@e.x",
      GIT_COMMITTER_NAME: "T",
      GIT_COMMITTER_EMAIL: "t@e.x",
    },
  })
  const git = async (...args: string[]) => {
    const run = await ctx.git.run(cwd, args)
    if (run.code !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`)
    return run.stdout.trim()
  }
  await ctx.fs.mkdir(cwd)
  await ctx.fs.mkdir(bin)
  await Bun.write(join(bin, "gh"), GH)
  await chmod(join(bin, "gh"), 0o755)
  await git("init", "-q", "-b", "main")
  await Bun.write(join(cwd, "table.sql"), "one\n")
  await git("add", "-A")
  await git("commit", "-qm", "init")
  await git("init", "-q", "--bare", "-b", "main", bare)
  await git("remote", "add", "origin", ORIGIN)
  // The address stays GitHub's, as the sheet names it; only the connection ends on this computer.
  const ssh = join(bin, "ssh")
  await Bun.write(ssh, `#!/bin/sh\nfor last; do :; done\nexec \${last%% *} "${bare}"\n`)
  await chmod(ssh, 0o755)
  await git("config", "core.sshCommand", ssh)
  await git("push", "-q", "-u", "origin", "main")
  await git("switch", "-q", "-c", "feat/table")
  const repo = unwrap(await resolveRepo(ctx))
  await registerProject(ctx, repo)
  return { ctx, repo, root, cwd, bare, git }
}

type World = Awaited<ReturnType<typeof world>>

const STAGED = `    staged-pr:
      displayName: Staged PR
      worker: lead
      prompt: { file: stages/verify.md }
      gates:
        publish:
          when: The person chose to open the pull request.
          prompt: Show the pull request.
          outputs: Create it, or leave it.
          x-qualitylayer: { kind: publish, action: pr.create }
      to:
        - stage: end
          when: The pull request was created.
          x-qualitylayer: { fact: publish.done, gate: publish }
        - stage: end
          when: The person left it for later.
          x-qualitylayer: { fact: publish.declined, gate: publish }
      x-qualitylayer: { surface: stage }
`

/** A sign-off on staging after the final review, which can send the change back to `back`. */
const signOff = (back: string) => `    staging:
      displayName: Staging sign-off
      worker: lead
      prompt: { file: stages/verify.md }
      gates:
        staging:
          prompt: Try it on staging.
          outputs: Sign off, or send it back.
          x-qualitylayer: { kind: approve }
      to:
        - stage: ${back}
          when: The person sent it back.
          x-qualitylayer: { fact: gate.changes-requested, gate: staging }
        - stage: end
          when: The person signed off.
          x-qualitylayer: { fact: gate.approved, gate: staging }
      x-qualitylayer: { surface: stage }
`

/** The repository's own migration factory: Plan, build, Verify, and `last` as its last stage. */
async function stagedFactory({ ctx, cwd, git }: World, last: string) {
  const init = ["init", "staged", "--template", "migration-zero-downtime", "--mode", "eject"]
  unwrap(await factoryCmd(ctx, init))
  const file = join(cwd, ".qualitylayer/factories/staged/factory.yaml")
  const text = await Bun.file(file).text()
  const whole = last.includes("publish.done")
    ? text
    : text.replace(/^ {2}pr:\n[\s\S]*?(?=^ {2}triggers:)/m, "")
  const own = whole
    .replace(/^ {4}dry-run:\n[\s\S]*?(?=^ {4}verify:\n)/m, "")
    .replace("to: dry-run", "to: verify")
    .replace(/ {8}publish:\n(?: {10}.*\n)+/, "")
    .replace(
      /- stage: end\n( +when: The person approved the change\.)/,
      `- stage: ${/^ {4}(\S+):/.exec(last)?.[1]}\n$1`,
    )
  await Bun.write(file, `${own.trimEnd()}\n${last}`)
  await git("add", "-A")
  await git("commit", "-qm", "factory")
  await git("branch", "-f", "main")
}

/** The migration task approved in its final review, with its change only in the working tree. */
async function atLastStage(w: World, last = STAGED) {
  const { ctx, repo, cwd } = w
  await stagedFactory(w, last)
  const args = ["Add a table", "--factory", "staged", "--app"]
  const { task: slug } = unwrap(await startTaskCmd(ctx, args)) as { task: string }
  const load = async (): Promise<Task> => {
    const task = await loadTask(ctx, repo, slug)
    if (!task) throw new Error("Missing task")
    return task
  }
  const run = async () => {
    const now = await readTaskFactoryRun(ctx, (await load()).runtimeDir)
    if (!now?.executingAttemptId) throw new Error("Nothing runs")
    return now
  }
  unwrap(await advance(ctx, await load(), "gate_approved"))
  // The commit the build starts from, as `build start` records it.
  const base = (await ctx.git.run(cwd, ["rev-parse", "HEAD"])).stdout.trim()
  await patchReadme(ctx, await load(), { base })
  await Bun.write(join(cwd, "table.sql"), "two\n")
  unwrap(await advance(ctx, await load(), "tasks_complete"))
  const reviewed = await load()
  await writeGate(ctx, reviewed, {
    id: "approved-review",
    target: "final",
    opened: 1,
    decision: "approved",
    decided: 2,
    settled: true,
    settledAt: 3,
  } as Parameters<typeof writeGate>[2])
  await recordApproval(ctx, reviewed, "feat/table")
  unwrap(await advance(ctx, reviewed, "gate_approved"))
  const attempt = String((await run()).executingAttemptId)
  unwrap(await factoryCmd(ctx, ["complete", "--attempt", attempt]))
  return { slug, load, run }
}

async function publish({ ctx, repo }: World, slug: string, body?: Record<string, unknown>) {
  const response = await taskDecisionRoute(
    ctx,
    `${repo.id}~${slug}`,
    ["api", "tasks", "id", "publish"],
    new Request("http://localhost/", {
      method: body ? "POST" : "GET",
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    true,
  )
  return (await response?.json()) as PublishFacts & { ok: boolean; result: StepResult }
}

test("the approval stands at the staged pull request, whose sheet publishes it and ends the task", async () => {
  const w = await world()
  const { slug, load, run } = await atLastStage(w)
  expect((await run()).executingStageId).toBe("staged-pr")
  // Opening the page looks at the final review: it is approved, and no new one opens over it.
  await ensureFinalReview(w.ctx, await load())
  expect(await readGate(w.ctx, await load())).toMatchObject({
    id: "approved-review",
    decision: "approved",
  })

  const facts = await publish(w, slug)
  expect(facts).toMatchObject({ how: "create", branch: "feat/table", base: "main" })
  expect(facts.files).toEqual([{ path: "table.sql", status: "changed" }])
  let commit = ""
  const step = async (name: string) => {
    const { result } = await publish(w, slug, {
      step: name,
      revision: facts.revision,
      to: facts.to,
      ...(commit ? { commit } : {}),
      message: "Add the table",
      title: "Add a table",
      body: "## Why\n\nReports need it.",
      base: "main",
      draft: true,
    })
    if (!result.done) throw new Error(`${result.why} ${result.output ?? ""}`)
    return result
  }
  const made = await step("commit")
  if ("commit" in made) commit = made.commit
  await step("push")
  expect(await step("create")).toMatchObject({ url: URL })
  expect(await w.git("ls-remote", "origin", "refs/heads/feat/table")).toContain(
    await w.git("rev-parse", "HEAD"),
  )
  const done = await load()
  expect(done.stage).toBe("shipped")
  expect(await readTaskFactoryRun(w.ctx, done.runtimeDir)).toMatchObject({ status: "completed" })
})

test("approved files that changed again are not published from there either", async () => {
  const w = await world()
  const { slug } = await atLastStage(w)
  await Bun.write(join(w.cwd, "table.sql"), "three\n")
  const facts = await publish(w, slug)
  expect(facts.blocked).toMatchObject({ review: true })
  const { result } = await publish(w, slug, {
    step: "commit",
    revision: facts.revision,
    to: facts.to,
    message: "Add the table",
  })
  expect(result).toMatchObject({ done: false, state: "Nothing was committed or pushed." })
  expect(await w.git("rev-list", "--count", "main..HEAD")).toBe("0")
})

test("an archived task publishes nothing until it is restored", async () => {
  const w = await world()
  const { slug, load } = await atLastStage(w)
  const { revision, to } = await publish(w, slug)
  const click = { step: "commit", revision, to, message: "Add the table" }
  await setArchived(w.ctx, await load(), true)
  expect(JSON.stringify(await publish(w, slug, click))).toContain("creating its pull request")
  expect(await w.git("rev-list", "--count", "main..HEAD")).toBe("0")
  await setArchived(w.ctx, await load(), false)
  expect((await publish(w, slug, click)).result).toMatchObject({ done: true })
})

for (const back of ["implement", "verify"])
  test(`a change sent back to ${back} after its final review is approved by the person again`, async () => {
    const w = await world()
    const { ctx } = w
    const { slug, load, run } = await atLastStage(w, signOff(back))
    const now = await run()
    const { attempt, gate } = standingOf(now)
    if (!attempt || !gate) throw new Error("Nothing waits on staging")
    const sent = await advance(ctx, await load(), {
      expectedRevision: now.revision,
      inputId: "sent-back",
      event: {
        type: "gate.decided",
        decision: "changes-requested",
        decidedBy: "app",
        gateKey: gateKeyOf(now, attempt, gate),
      },
    })
    if (!sent.ok) throw new Error(sent.message)
    await Bun.write(join(w.cwd, "table.sql"), "never seen by the person\n")
    if (back === "implement") unwrap(await advance(ctx, await load(), "tasks_complete"))
    await appendEvent(ctx, await load(), { event: "verify_result", passed: true, iteration: 2 })
    expect((await run()).executingStageId).toBe("verify")

    const detail = unwrap(await taskDetail(ctx, `${w.repo.id}~${slug}`, { proofFiles: false }))
    expect(detail.stage).toBe("verify")
    expect((await run()).executingStageId).toBe("verify")
    const asked = await readGate(ctx, await load())
    expect(asked).toMatchObject({ target: "final", decision: "pending" })
    expect(asked?.id).not.toBe("approved-review")
  }, 20_000)
