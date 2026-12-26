// Spawns the built binary against a temp HOME and temp git repository and
// asserts on the JSON envelope (the v11 pattern: validator behind a --json
// CLI surface, tested through subprocess).

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { reviewFile } from "../../src/core/review/cross.ts"
import { recordPrompt } from "../../src/core/task/prompts.ts"
import { createTask } from "../../src/core/task/store.ts"
import {
  approveInCockpit,
  type Cockpit,
  decideInCockpit,
  startCockpit,
} from "../helpers/cockpit.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import {
  keepRequest,
  replaceBody,
  TASK_CARDS,
  TASK_PLAN,
  TASK_PLAN_AGENTS,
  TASK_PROGRAM_DESIGN,
} from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { withDecision } from "./build-session.ts"

test("gate consent cannot be extracted from a negative or incidental latest message", async () => {
  const w = memCtx({ env: { HOME: "/fake-home/test", CLAUDE_CODE_SESSION_ID: "consent-session" } })
  const repo = await resolveRepo(w.ctx)
  if (!repo.ok) throw new Error("fixture repo missing")
  const task = await createTask(w.ctx, repo.data, "Consent context")
  const get = w.ctx.env.get
  w.ctx.env.get = (key) => (key === "QUALITYLAYER_TASK" ? task.slug : get(key))
  for (const prompt of ["Do not approve this", "implement the approved plan", "Nothing is ready"]) {
    await w.fs.writeFile(
      "/fake-home/test/.claude/projects/-repo/consent-session.jsonl",
      JSON.stringify({
        type: "user",
        sessionId: "consent-session",
        timestamp: w.clock.now(),
        message: { role: "user", content: prompt },
      }),
    )
    await recordPrompt(w.ctx, { session: "consent-session", prompt })
    const result = await gateCmd(w.ctx, [
      "decide",
      "approve",
      "--asked",
      prompt === "Nothing is ready" ? prompt : "approve",
    ])
    expect(result.ok).toBe(false)
    if (!result.ok)
      expect(result.error.message).toMatch(
        prompt === "Nothing is ready" ? /do not approve/ : /ask them to answer in the App/,
      )
  }
})

let repo: TmpRepo
/** The planning agent's own session: what makes a start the agent's, not a script's. */
const PLANNER = { QUALITYLAYER_SESSION: "next-gate-planner" }

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
})

afterAll(() => {
  repo?.cleanup()
})

describe("test isolation", () => {
  test("the child environment carries no inherited GIT_* or session-id variables", () => {
    const keys = Object.keys(repo.env)
    expect(keys.filter((k) => k.startsWith("GIT_")).sort()).toEqual([
      "GIT_CONFIG_NOSYSTEM",
      "GIT_TERMINAL_PROMPT",
    ])
    expect(keys).not.toContain("CLAUDE_CODE_SESSION_ID")
    expect(keys).not.toContain("CLAUDECODE")
    expect(keys).not.toContain("CODEX_THREAD_ID")
  })

  test("HOME points at the temp dir, never the real one", () => {
    expect(repo.env.HOME).toBe(repo.home)
    expect(repo.env.HOME).not.toBe(process.env.HOME)
  })
})

describe("the envelope", () => {
  test("outside a git repository, next fails with not_a_repo", async () => {
    const result = await repo.run(["next", "does not matter"], { cwd: repo.root })
    expect(result.code).toBe(1)
    expect((result.json.error as Record<string, unknown>).code).toBe("not_a_repo")
  })

  test("an unknown command fails with bad_args, and the settings command is gone", async () => {
    for (const args of [["frobnicate"], ["settings", "role=product"]]) {
      const result = await repo.run(args)
      expect(result.code).toBe(1)
      expect((result.json.error as Record<string, unknown>).code).toBe("bad_args")
    }
  })

  test("next with no task and no words says so and names the move that starts one", async () => {
    const result = await repo.run(["next"])
    expect(result.code).toBe(0)
    expect(result.json).toMatchObject({ ok: true, task: null, step: null })
    expect(JSON.stringify(result.json.moves)).toContain("qualitylayer task start")
  })
})

describe("startup", () => {
  test("words after next create nothing; task start creates the task at Plan", async () => {
    const read = await repo.run(["next", "add a --version flag"])
    expect(read.json).toMatchObject({ ok: true, task: null })
    expect(String(read.json.meant)).toContain("qualitylayer task start")
    expect((await repo.run(["tasks"])).json.tasks).toHaveLength(0)
    // The agent's session starts it: a start with no session is a script's, which waits on Home.
    const result = await repo.run(
      ["task", "start", "add a --version flag", "--title", "Binary version flag", "--app"],
      { env: PLANNER },
    )
    expect(result.json).toMatchObject({ ok: true, phase: "plan", created: true })
    expect(typeof result.json.task).toBe("string")
    expect((await repo.run(["tasks"])).json.tasks).toHaveLength(1)
  })

  test("a handback closes the created task and preserves its Plan", async () => {
    const result = await repo.run(["task", "handback", "a one-line typo"], { env: PLANNER })
    expect(result.json).toMatchObject({ ok: true, phase: "handback", done: true })
    expect(result.json.reason).toBe("a one-line typo")
    expect((await repo.run(["tasks"])).json.tasks).toEqual([
      expect.objectContaining({ task: result.json.task, status: "abandoned" }),
    ])
  })
})

describe("one task from the Plan to the start of the build against the built binary", () => {
  let taskSlug = ""
  const folder = () => join(repo.repo, "docs", "plans", taskSlug)

  /** What a click on an item's answer does in the App: the token-guarded comments route, as the browser calls it. */
  const answerInApp = (cockpit: Cockpit) => async (comments: unknown[]) => {
    const tasks = (await cockpit.json("/api/tasks")).tasks as { id: string; slug: string }[]
    const id = tasks.find((t) => t.slug === taskSlug)?.id ?? ""
    return cockpit.api(`/api/tasks/${encodeURIComponent(id)}/comments`, {
      method: "PUT",
      body: JSON.stringify({ doc: "01-plan.md", comments }),
    })
  }

  const startTask = async () => {
    const result = await repo.run(
      ["task", "start", "add a --version flag", "--title", "Version flag", "--app"],
      { env: PLANNER },
    )
    taskSlug = result.json.task as string
    return result
  }

  /** The Plan and its agents' file written over what the task started with. */
  const writePlan = async (plan: string = withDecision(TASK_PLAN)) => {
    const path = join(folder(), "01-plan.md")
    await Bun.write(path, replaceBody(await Bun.file(path).text(), plan))
    const agents = join(folder(), "agents/01-plan.md")
    await Bun.write(agents, keepRequest(await Bun.file(agents).text(), TASK_PLAN_AGENTS))
  }

  // The tests below that need the gate open bring it there themselves when they run alone (`-t`),
  // and find it there already after the tests before them.
  const reachOpenGate = async () => {
    if (taskSlug === "") await startTask()
    if ((await repo.run(["status"])).json.gate) return
    await writePlan()
    await repo.run(["plan", "draft"])
    await repo.run(["gate", "open", "plan"])
  }

  test("task start creates the task at Plan, with its document", async () => {
    const result = await startTask()
    expect(result.json.ok).toBe(true)
    expect(result.json.phase).toBe("plan")
    expect(taskSlug).toContain("version-flag")
    expect(result.json.then_do).toBe("qualitylayer plan draft")
    const next = await repo.run(["next"])
    expect(next.json.moves).toContainEqual({
      command: "qualitylayer plan draft",
      does: "validate the Plan; start the enabled review or reuse its existing run",
      by: "agent",
    })
    // git resolves the symlinked macOS tmpdir, so compare real paths.
    expect(result.json.document).toBe(
      join(realpathSync(repo.repo), "docs", "plans", taskSlug, "01-plan.md"),
    )
    // The Plan file holds the task's identity from its start: its template names every section.
    expect(await Bun.file(String(result.json.document)).text()).toContain("## Done means")
  })

  test("a gate target that is a file or an old step is refused with the usage of the two gates", async () => {
    for (const target of ["01-plan.md", "02-implement.md", "03-verify.md", "review"]) {
      const result = await repo.run(["gate", "open", target])
      expect(result.code).toBe(1)
      expect(String((result.json.error as Record<string, unknown>).message)).toContain(
        "usage: qualitylayer gate open plan | final",
      )
    }
  })

  test("an App answer stays private until submitted, then reaches the agent until it is resolved", async () => {
    await reachOpenGate()
    const cockpit = await startCockpit(repo)
    repo.onCleanup(() => {
      void cockpit.kill()
    })
    const answer = answerInApp(cockpit)
    expect((await answer([{ item: "plan:decision:d1", kind: "agree", remark: "" }])).status).toBe(
      200,
    )
    const unsent = await repo.run(["next"])
    expect(unsent.json.waiting_for).toBe("the person's approval of the Plan")
    expect(unsent.json.comments).toBeUndefined()
    // While the gate is open the answer stays the person's: nothing reaches the agent yet.
    expect((await repo.run(["comments", "take"])).json.comments).toEqual([])
    expect(await decideInCockpit(repo, "changes", { slug: taskSlug })).toMatchObject({
      status: 200,
      json: { ok: true, decision: "changes" },
    })
    const delivered = await repo.run(["comments", "take"])
    expect(delivered.json.comments).toEqual([
      expect.objectContaining({ item: "plan:decision:d1", kind: "agree" }),
    ])
    // The agent has applied it; an unresolved comment would hold the gate shut.
    expect((await repo.run(["comments", "resolve", "all"])).json.ok).toBe(true)
    expect((await repo.run(["comments", "take"])).json.comments).toEqual([])
  })

  test("the type and ui flag are the task's while it is planned; overrides take the vocabulary only", async () => {
    expect((await repo.run(["task", "set", "ui=false"])).json.ok).toBe(true)
    const override = await repo.run(["task", "override", "-second-opinion"])
    expect(override.json).toMatchObject({ ok: true, overrides: ["-second-opinion"] })
    // The last word about a rule replaces the earlier one.
    const back = await repo.run(["task", "override", "+second-opinion"])
    expect(back.json.overrides).toEqual(["+second-opinion"])
    // A removed mechanism's word is no longer vocabulary.
    for (const removed of ["+frobnicate", "+checkpoint", "-cold-read", "+slice-helpers"])
      expect((await repo.run(["task", "override", removed])).json.ok).toBe(false)
    // Leave the task as the scaling rules set it.
    await repo.run(["task", "override", "-second-opinion"])
    const frame = parseDoc(await Bun.file(join(folder(), "01-plan.md")).text()).frontmatter
    expect(frame?.overrides).toEqual(["-second-opinion"])
  })

  test("the gate opens on a valid Plan; an agent's own approve approves nothing", async () => {
    await writePlan(TASK_PLAN)
    const drafted = await repo.run(["plan", "draft"])
    expect(drafted.json).toMatchObject({ ok: true, drafted: true })
    expect(drafted.json.then_do).toBe("qualitylayer gate open plan")
    const opened = await repo.run(["gate", "open", "plan"], {
      env: { CLAUDE_CODE_SESSION_ID: "abc" },
    })
    expect(opened.json.ok).toBe(true)
    expect(String(opened.json.message)).not.toMatch(/https?:\/\/(?:localhost|127\.0\.0\.1)/i)
    expect(opened.json.chat_review).toEqual([])
    expect(opened.stdout.indexOf('"message"')).toBeLessThan(opened.stdout.indexOf('"chat_review"'))
    const [gateFile] = await Array.fromAsync(
      new Bun.Glob("projects/*/tasks/*/gate.json").scan({ cwd: join(repo.home, ".qualitylayer") }),
    )
    expect(
      await Bun.file(join(repo.home, ".qualitylayer", gateFile as string)).json(),
    ).toMatchObject({ target: "01-plan.md", decision: "pending", session: "abc" })
    const refused = await repo.run(["gate", "decide", "approve"])
    expect(refused.code).toBe(1)
    expect((refused.json.error as Record<string, unknown>).message).toContain(
      "Approve in the QualityLayer App, or type approve in this chat",
    )
    expect((await repo.run(["status"])).json.gate).toMatchObject({ target: "01-plan.md" })
  })

  test("gate open hands off the complete Plan to header approval without automatic consent questions", async () => {
    const opened = await repo.run(["gate", "open", "plan"], {
      env: { CLAUDE_CODE_SESSION_ID: "abc" },
    })
    expect(opened.json.ok).toBe(true)
    expect(opened.json.chat_review).toEqual([])
    expect(typeof opened.json.message).toBe("string")
    expect(String(opened.json.message)).not.toContain("question ask")
    expect(String(opened.json.message)).not.toContain("question tool")
  })

  test("while the gate is open, next reports no app_answers: the answers arrive with the decision", async () => {
    await reachOpenGate()
    const cockpit = await startCockpit(repo)
    const answer = answerInApp(cockpit)
    await answer([{ item: "plan:decision:d1", kind: "agree", remark: "" }])
    const waiting = await repo.run(["next"])
    expect(waiting.json.waiting_for).toBe("the person's approval of the Plan")
    expect(waiting.json.app_answers).toBeUndefined()
    await answer([])
  })

  test("after the approval the task waits for build start before writing Implement files", async () => {
    await approveInCockpit(repo)
    const again = await repo.run(["next"])
    expect(again.json.ok).toBe(true)
    expect(JSON.stringify(again.json.moves)).toContain("qualitylayer build start")
    expect(await Bun.file(join(folder(), "02-implement.md")).exists()).toBe(false)
    expect(await Bun.file(join(folder(), "agents/02-implement.md")).exists()).toBe(false)
  })

  test("build start starts the build session, which writes the cards; then the first card and its contract", async () => {
    const cutting = await repo.run(["build", "start", "--task", taskSlug])
    expect(cutting.json.phase).toBe("implement")
    expect(String(cutting.json.record_in)).toEndWith(join("agents", "02-implement.md"))
    expect(await Bun.file(join(folder(), "02-implement.md")).exists()).toBe(true)
    // The build session cuts the cards from the Plan and adds the program design the first card names.
    await Bun.write(String(cutting.json.record_in), TASK_CARDS)
    const record = join(folder(), "02-implement.md")
    await Bun.write(
      record,
      `${(await Bun.file(record).text()).trimEnd()}\n\n${TASK_PROGRAM_DESIGN}`,
    )
    const started = await repo.run(["brief", "implement"])
    expect(started.json.phase).toBe("implement")
    expect(started.json.next_task).toMatchObject({ id: "T1" })
    expect(String(started.json.task_card)).toContain("T1 Embed the version at build time")
    expect(String(started.json.contract)).toContain("The build passes the version in as a define")
    // A started build is read without naming the task.
    expect((await repo.run(["next"])).json.step).toBe("implement")
  })

  test("gate decide after the Plan is approved says it is already decided and points to next", async () => {
    const decided = await repo.run(["gate", "decide", "changes", "name the flag"])
    expect(decided.code).toBe(0)
    expect(decided.json).toMatchObject({ already: true, decided: "approved" })
  })

  test("once the Plan is approved, the task's type is part of it", async () => {
    const refused = await repo.run(["task", "set", "type=bugfix"])
    expect(refused.json.ok).toBe(false)
  })
})

describe("the fix after a failed judge carries the second opinion's open findings", () => {
  let verifyRepo: TmpRepo
  beforeEach(async () => {
    verifyRepo = await tmpRepo()
  })
  afterEach(() => verifyRepo.cleanup())

  const REVIEW = [
    "# Codex review of the change",
    "",
    "1. `src/main.ts:12` prints the version before it checks the flag, so an unknown flag still exits 0.",
    "   Answer: Taken · the flag is checked first now.",
    "2. `src/cli.ts:40` reads the argument list twice, so a repeated flag counts double.",
    "3. `src/cli.ts:7` keeps a path in the usage line.",
    "   Answer: Ask · Should the usage line name the install folder?",
    "4. The usage text says nothing about the exit code.",
    "",
    "Verdict: fix first",
    "",
  ].join("\n")

  test("every finding with no Answer line is a gap of the fix, its file and line the subject; Taken, Kept and Ask are answered", async () => {
    // The second opinion's review is in before the judge's record is read: the build stops at the
    // judge's turn, and the fix after its failed round is the next reply. The judge's record is
    // agents/03-verify.md; the review file is found through the task's folder.
    const atJudge = await runAgent(verifyRepo, "add a --version flag", {
      build: true,
      stopAt: "verify",
    })
    const dir = taskFolder(verifyRepo.repo, atJudge.taskSlug)
    await mkdir(join(dir, "reviews"), { recursive: true })
    await Bun.write(reviewFile({ dir }, "verify"), REVIEW)
    const failed = await runAgent(verifyRepo, "", { build: true, verify: [false], stopAt: "fix" })
    const again = failed.final
    const gaps = again.json.gaps as { source: string; subject: string; text: string }[]
    const opinion = gaps.filter((g) => g.source === "second opinion")
    expect(opinion.map((g) => g.subject)).toEqual(["src/cli.ts:40", ""])
    expect(opinion[0]?.text).toContain("reads the argument list twice")
    expect(opinion[1]?.text).toContain("exit code")
    // The judge's own gap is still there, and the build session fixes them all itself.
    expect(gaps.some((g) => g.source.startsWith("judge "))).toBe(true)
    expect(again.json.helper).toBeUndefined()
  })
})
