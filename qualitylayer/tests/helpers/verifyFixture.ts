// A task at the Verify stage in an in-memory repository: the Plan built, approved, the checks
// recorded and the judge's record written the way a helper writes it. The core suites about the
// quality pass, the judge and the steps that come before it share it.

import { join } from "node:path"
import { proofOf } from "../../src/core/acceptance.ts"
import type { CheckRecord, CommandRunner } from "../../src/core/checks.ts"
import { writeConfig } from "../../src/core/config.ts"
import type { Answers } from "../../src/core/config-values.ts"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { writeBaseline } from "../../src/core/gate/baseline.ts"
import { approvalFields, buildRevision, documentRevision } from "../../src/core/gate/revision.ts"
import { runStep } from "../../src/core/next/steps.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { ensureDraftDescription } from "../../src/core/ship/closing-record.ts"
import { advance } from "../../src/core/task/machine.ts"
import { ensureBuildLog, ensureVerifyLog } from "../../src/core/task/reconcile.ts"
import { fixRoundsOf } from "../../src/core/task/stages.ts"
import {
  createTask,
  loadTask,
  patchReadme,
  readEvents,
  type Task,
} from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { writeCardsIn } from "./cardFiles.ts"
import { checkKey } from "./check-key.ts"
import { iterationBlock } from "./fixtures.ts"
import { memCtx } from "./memCtx.ts"
import {
  keepRequest,
  replaceBody,
  TASK_CARDS,
  TASK_FIRST_LOOK,
  TASK_PLAN,
  TASK_PLAN_AGENTS,
} from "./taskDocs.ts"
import { WALK_AGENT, WALK_START } from "./verifyRecords.ts"

export type VerifyFixtureOptions = {
  /** This App-gate fixture must not inherit a headless host's terminal default. */
  answers?: Answers
  /** The Plan's Trust boundary line; `none` by default, so security does not run. */
  trust?: string
  /** The user's `task override` words. */
  overrides?: string[]
  /** The quality pass as recorded: a clean Security block on a task with a trust boundary by default, so a suite about the judge meets only the judge. */
  quality?: "done" | "none"
  /** `check all` recorded green at the current revision; true by default. */
  checks?: boolean
  /** Extra environment, such as the agent that runs the session. */
  env?: Record<string, string>
  /** Paths `git check-ignore` reports as ignored. */
  ignored?: string[]
  /** The command the Plan's agents' file runs as Project checks, in place of `bun test`. */
  command?: string
  /** The Plan names one mocked-up screen (`settings`), so Verify compares screens. */
  screens?: boolean
  /** The body of the Plan's Done means (its points and their steps), in place of the fixture's. */
  doneMeans?: string
  /** The Plan file (with or without its own frontmatter), in place of the fixture's. */
  plan?: string
  /** A small change: `profile: small`, a first look of two files in one area, one slice, Size about one slice. */
  small?: boolean
  /** A real directory as the repository root, for a test whose command really runs. */
  repoRoot?: string
  /** Independent review starts enabled in this judge fixture unless a test turns it off. */
  independentReview?: boolean
}

/** The Security review's clean block, as its helper records it. */
export const SECURITY_BLOCK = "### Security\n\n**Result:** done · nothing severe in the change\n"

/**
 * A judge's round for the Plan's two steps, the new minimum: one line per step, one for the diff. The
 * words match `iterationBlock`'s, so the fixture's evidence path is added the same way.
 */
export function pointsBlock(n: number, pass = true): string {
  return [
    `### Iteration ${n}`,
    "",
    "**Judge:** fresh helper",
    "",
    "- [PASS] acceptance A1: observed on the built binary",
    pass
      ? "- [PASS] acceptance A2: unknown flag exits 1"
      : "- [FAIL] acceptance A2: the unknown flag exits 0",
    "- [PASS] review: no swallowed errors; docs: no doc impact",
    "",
    "**Pictures:**",
    "",
    `- \`evidence/it${n}-runtime.txt\` — the flag on the built binary`,
    "",
    "**Try it:**",
    "",
    "1. Print the version: `app --version`",
    "",
    `**Result:** ${pass ? "pass" : "fail"}`,
    "",
  ].join("\n")
}

/** The build's own green runs of the Done means steps, on the code as it stands. */
export async function proveSteps(f: { ctx: Ctx; reload: () => Promise<Task> }): Promise<void> {
  const task = await f.reload()
  const run: CommandRunner = async () => ({ exit: 0, ms: 1, output: "" })
  for (const { id } of (await proofOf(f.ctx, task)).steps)
    await runStep(f.ctx, task, id, "app", run)
}

export async function verifyFixture(
  cards: string = TASK_CARDS,
  options: VerifyFixtureOptions = {},
) {
  let diff =
    "diff --git a/src/main.ts b/src/main.ts\n--- a/src/main.ts\n+++ b/src/main.ts\n+version()\n"
  let rejectCommit = false
  let touched: string[] = []
  /** What `git log --format=%h %s` reports: the commits after a commit a reader names. */
  let commitLog: string[] = []
  let head = "head"
  let commits = 0
  let dirty = false
  const newFiles = new Map<string, string>()
  const mem = memCtx({
    ...(options.repoRoot !== undefined ? { repoRoot: options.repoRoot } : {}),
    ...(options.env !== undefined ? { env: options.env } : {}),
    gitRun: (args) => {
      if (args[0] === "ls-files")
        return {
          code: 0,
          stdout: [
            ...(args.includes("--cached") ? ["src/main.ts", "scripts/build.ts"] : []),
            ...newFiles.keys(),
          ]
            .map((p) => `${p}\0`)
            .join(""),
          stderr: "",
        }
      if (args[0] === "diff" && args.includes("--no-index")) {
        const path = args[args.length - 1] ?? ""
        return {
          code: 1,
          stdout: `--- /dev/null\n+++ b/${path}\n+${newFiles.get(path) ?? ""}\n`,
          stderr: "",
        }
      }
      // The plan folder is tracked here, so the closing record is committed.
      if (args[0] === "check-ignore") {
        const hit = args.filter((a) => (options.ignored ?? []).includes(a))
        return {
          code: hit.length > 0 ? 0 : 1,
          stdout: hit.map((p) => `${p}\n`).join(""),
          stderr: "",
        }
      }
      if (args[0] === "log" && args.includes("--reverse"))
        return { code: 0, stdout: commitLog.map((line) => `${line}\n`).join(""), stderr: "" }
      // The files a fix touched since a commit.
      if (args[0] === "diff" && args.includes("--name-only"))
        return { code: 0, stdout: touched.map((p) => `${p}\n`).join(""), stderr: "" }
      if (args[0] === "commit" && rejectCommit)
        return { code: 1, stdout: "", stderr: "commit hook rejected" }
      if (args[0] === "diff" && !args.includes("--quiet"))
        return {
          code: 0,
          stdout: args.includes("--numstat") || args.includes("--name-status") ? "" : diff,
          stderr: "",
        }
      // A committed fix moves HEAD: the judged commit then differs from it.
      if (args[0] === "diff" && args.includes("--quiet") && args.includes("HEAD"))
        return {
          code: args[2] === "HEAD" ? (dirty ? 1 : 0) : args[2] === head ? 0 : 1,
          stdout: "",
          stderr: "",
        }
      // Two commits: a commit after the judged one changed code (every fixture commit does).
      if (args[0] === "diff" && args.includes("--quiet") && args[2]?.startsWith("head"))
        return { code: args[2] === args[3] ? 0 : 1, stdout: "", stderr: "" }
      if (args[0] === "rev-parse") return { code: 0, stdout: `${head}\n`, stderr: "" }
      // The fixture's commits are `head`, `head-1`, `head-2`, …: a range counts the steps between two.
      if (args[0] === "rev-list" && args[1] === "--count") {
        const at = (name = "") =>
          name === "HEAD" ? commits : name === "head" ? 0 : Number(name.replace(/^head-/, ""))
        const [from, to] = (args[2] ?? "").split("..")
        return { code: 0, stdout: `${Math.max(0, at(to) - at(from))}\n`, stderr: "" }
      }
      return undefined
    },
  })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  if (options.independentReview !== false) {
    await writeConfig(mem.ctx, { independentReview: { enabled: true, mode: "always" } })
  }
  // The files the fixtures cite; references-resolve checks they exist when an amendment is validated.
  await mem.ctx.fs.writeFile(join(mem.repoRoot, "src", "main.ts"), "// fixture\n")
  await mem.ctx.fs.writeFile(join(mem.repoRoot, "scripts", "build.ts"), "// fixture\n")
  let task: Task = await createTask(mem.ctx, repo.data, "Add a --version flag", {
    type: "feature",
    answers: options.answers ?? "app",
  })
  const dir = task.dir
  const small = options.small === true
  await patchReadme(mem.ctx, task, {
    base: "base",
    ...(options.overrides !== undefined ? { overrides: options.overrides } : {}),
    ...(small ? { profile: "small" } : {}),
  })
  if (small) task = { ...task, profile: "small" }
  const command = options.command ?? "bun test"
  const planFile = join(dir, "01-plan.md")
  const agentsFile = join(dir, "agents/01-plan.md")
  const planned = (options.plan ?? TASK_PLAN)
    .replace("**Trust boundary:** none", `**Trust boundary:** ${options.trust ?? "none"}`)
    .replace(
      "about 2 slices and 3 tasks",
      small ? "about 1 slice and 2 tasks" : "about 2 slices and 3 tasks",
    )
    .replace(/(## Done means\n\n)[\s\S]*?(?=## Scope)/, (head) =>
      options.doneMeans === undefined ? head : `## Done means\n\n${options.doneMeans}\n\n`,
    )
  const plan = planned.replace(
    "## Approach",
    options.screens === true
      ? '## Interface\n\n```wireframe\nname: settings\nsurface: desktop\n\n<div class="screen">Settings</div>\n```\n\n## Approach'
      : "## Approach",
  )
  await mem.ctx.fs.writeFile(planFile, replaceBody(await mem.ctx.fs.readFile(planFile), plan))
  // The Plan's agents' file keeps the request; the first look at the code is its Findings.
  await mem.ctx.fs.writeFile(
    agentsFile,
    keepRequest(
      await mem.ctx.fs.readFile(agentsFile),
      `${TASK_PLAN_AGENTS.replaceAll("bun test", command)}${small ? `\n${TASK_FIRST_LOOK}` : ""}`,
    ),
  )
  // Every task is built: no box is left open.
  const whole = cards.replaceAll("- [ ]", "- [x]")
  // A small change is one slice: the second slice and its card are not in its cards.
  const built = small
    ? whole
        .replace(/### Slice 2:[\s\S]*?(?=#### T1)/, "")
        .replace(/#### T3[\s\S]*?(?=## Proof order)/, "")
    : whole
  for (const event of ["gate_approved", "tasks_complete"] as const) {
    const advanced = await advance(mem.ctx, task, event)
    if (!advanced.ok) throw new Error(`advance ${event}: ${advanced.error.message}`)
    task = advanced.data
  }
  // The build's files as the build starts, then the cards the build session wrote.
  await ensureBuildLog(mem.ctx, task)
  await writeCardsIn(mem.ctx.fs, dir, built)
  // The Plan's gate approves the Plan file, as the gate does.
  await mem.ctx.fs.writeFile(
    planFile,
    patchFrontmatter(await mem.ctx.fs.readFile(planFile), {
      status: "approved",
      approved: true,
      review_digest: await documentRevision(mem.ctx, task, "01-plan.md"),
      ...(await approvalFields(mem.ctx, task, "01-plan.md")),
    }),
  )
  await writeBaseline(mem.ctx, task)
  // Both Verify files as Verify start writes them; a security block, when the fixture holds one, stands under Security.
  await ensureVerifyLog(mem.ctx, task)
  if (!(options.quality === "none" || options.trust === undefined || options.trust === "none"))
    await mem.ctx.fs.writeFile(
      join(dir, "agents/03-verify.md"),
      appendToSection(
        await mem.ctx.fs.readFile(join(dir, "agents/03-verify.md")),
        "Security",
        SECURITY_BLOCK,
      ),
    )
  const reload = async () => {
    const current = await loadTask(mem.ctx, repo.data, task.slug)
    if (!current) throw new Error("task missing")
    return current
  }
  /**
   * `check all` as the CLI records it, green or red, at the code as it stands. `output` is what the
   * command printed, kept as the run's log (a red run names its failing tests there).
   */
  const recordChecks = async (exit = 0, output?: string) => {
    const current = await reload()
    const log = join(current.runtimeDir, "checks", `fixture-${mem.clock.now()}-${exit}.log`)
    if (output !== undefined) await mem.ctx.fs.writeFile(log, output)
    const record: CheckRecord = {
      ...(output !== undefined ? { log } : {}),
      key: (await checkKey(mem.ctx, current, "bun test")) ?? undefined,
      head,
      scope: "all",
      command: "bun test",
      exit,
      revision: await buildRevision(mem.ctx, current),
      at: mem.clock.now(),
      ran: true,
    }
    const path = join(current.runtimeDir, "checks.json")
    const before = (await mem.ctx.fs.exists(path))
      ? (JSON.parse(await mem.ctx.fs.readFile(path)) as CheckRecord[])
      : []
    await mem.ctx.fs.writeFile(path, `${JSON.stringify([...before, record], null, 2)}\n`)
  }
  if (options.checks !== false) await recordChecks()
  /** Fix helpers are gone: nothing to deliver before the session commits. */
  const finishFix = async () => {}
  /** `check all` at the code as it stands, then the judge's round, as the build session runs them. */
  const judge = async (
    pass = true,
    submit = true,
    judgeOptions: { recordChecks?: boolean; block?: (n: number, pass: boolean) => string } = {},
  ) => {
    if (judgeOptions.recordChecks !== false) await recordChecks()
    const assignment = await verifyVerbCmd(mem.ctx, "judge")
    if (!assignment.ok) throw new Error(assignment.error.message)
    const payload = assignment.data
    if (typeof payload.assignment !== "string")
      throw new Error(`no judge assigned: ${String(payload.instructions).slice(0, 200)}`)
    const n = Number(payload.iteration)
    const path = String(payload.record_in)
    const before = (await mem.ctx.fs.exists(path))
      ? await mem.ctx.fs.readFile(path)
      : "## Verification\n"
    const block = (
      judgeOptions.block ?? ((k, ok) => iterationBlock(k, ok, false, `it${k}-runtime.txt`))
    )(n, pass)
      .replaceAll(
        "all steps as expected",
        `all steps as expected — \`evidence/it${n}-runtime.txt\``,
      )
      .replaceAll(
        "observed on the built binary",
        `observed on the built binary — \`evidence/it${n}-runtime.txt\``,
      )
      .replaceAll("unknown flag exits 1", `unknown flag exits 1 — \`evidence/it${n}-runtime.txt\``)
    await mem.ctx.fs.mkdir(String(payload.evidence))
    await mem.ctx.fs.writeFile(
      join(String(payload.evidence), `it${n}-runtime.txt`),
      "Command: app --version\nOutput: 1.0.0\nExit: 0\n",
    )
    // The judge writes its round at the end of the Verification section, as its brief says.
    await mem.ctx.fs.writeFile(
      path,
      appendToSection(
        before,
        "Verification",
        block.replace(
          `### Iteration ${n}`,
          `### Iteration ${n}\n\n**Assignment:** ${String(payload.assignment)}\n**Revision:** ${String(payload.revision)}`,
        ),
      ),
    )
    return submit ? verifyVerbCmd(mem.ctx, "judge") : assignment
  }
  return {
    ...mem,
    task,
    reload,
    /** Where the fix rounds stand, from the task's events. */
    rounds: async () => fixRoundsOf(await readEvents(mem.ctx, await reload())),
    judge,
    finishFix,
    recordChecks,
    changeCode: (addition = "+changed()\n") => {
      dirty = true
      diff += addition
      mem.fs.files.set(join(mem.repoRoot, "src/main.ts"), diff)
    },
    /** The files the next commit touches, as `git diff --name-only` reports them. */
    touch: (...files: string[]) => {
      touched = files
    },
    /** The commits (`<short sha> <subject>`) `git log` reports after the commit a reader names. */
    logCommits: (...lines: string[]) => {
      commitLog = lines
    },
    commitCode: () => {
      dirty = false
      diff += "+fixed()\n"
      head = `head-${++commits}`
      mem.fs.files.set(join(mem.repoRoot, "src/main.ts"), diff)
    },
    moveUnrelatedHead: () => {
      head = `head-${++commits}`
    },
    addNewFile: async (path: string, content: string) => {
      newFiles.set(path, content)
      await mem.ctx.fs.writeFile(join(mem.repoRoot, path), content)
    },
    rejectCommit: (value: boolean) => {
      rejectCommit = value
    },
  }
}

/**
 * The Verify document as QualityLayer creates it, with the agent's sections written over the
 * guidance: what the final gate asks of a finished Verify. `extra` is added at its end.
 */
export async function writeAgentVerify(
  f: Awaited<ReturnType<typeof verifyFixture>>,
  extra = "",
): Promise<string> {
  const task = await f.reload()
  await ensureDraftDescription(f.ctx, task)
  const path = join(task.dir, "03-verify.md")
  let text = await f.ctx.fs.readFile(path)
  for (const [heading, body] of Object.entries(WALK_AGENT))
    text = text.replace(
      new RegExp(`<!-- optional section "${heading}"[^\\n]*-->`),
      () => `## ${heading}\n\n${body}`,
    )
  text = text.replace("<!-- /ql:code -->", `<!-- /ql:code -->\n\n${WALK_START}`)
  text += extra
  await f.ctx.fs.writeFile(path, text)
  return text
}
