// A Plan's review panel, end to end (the Plan's acceptance test, its scripted steps): Claude Code
// plans, two stand-in reviewers named by the task's extra planners (`task start --planners`) review
// side by side and then answer each other once, and
// the merged list is the Plan's one review file. PATH is closed down to the stand-ins and the system
// tools, and the home is temporary, so no real agent is ever started.
//
// A stand-in prints the stream its agent prints (the test writes each answer's lines up front) and
// keeps every brief it was given. In round one it waits until every expected reviewer has started,
// so a panel that ran its members one after the other would never finish: side by side is proven
// by that wait, not by a clock.

import { beforeAll, test as bunTest, describe, expect } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { chmod, mkdir, readdir } from "node:fs/promises"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { waitForReview } from "../../src/core/review/cross-runs.ts"
import { listTasks, loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { archiveInApp } from "../helpers/archiveInApp.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { runAgent, taskFolder, writePlanBody } from "../helpers/scriptedAgent.ts"
import {
  TASK_FIRST_LOOK,
  TASK_PLAN,
  TASK_PLAN_AGENTS,
  TASK_PLAN_SMALL,
} from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

const REVIEW_TEST_MS = 90_000
const SYSTEM_PATH = "/usr/bin:/bin"

type StandIn = "codex" | "grok" | "pi"
const FOLDERS: Record<StandIn, string> = { codex: ".codex", grok: ".grok", pi: ".pi/agent" }

const running = new AsyncLocalStorage<TmpRepo>()
const repo = new Proxy({} as TmpRepo, {
  get: (_, key) => Reflect.get(running.getStore() as TmpRepo, key),
})

type Setup = {
  installed?: readonly StandIn[]
  /** Second opinion off in Settings: only the task's own extra planners read its Plan. */
  secondOff?: true
}

/** A machine of its own: Claude Code plans, the named stand-ins are set up, Second opinion is on. */
const onItsOwnMachine = (setup: Setup, body: () => Promise<unknown>) => async (): Promise<void> => {
  const own = await tmpRepo()
  try {
    await Bun.write(
      join(own.env.QUALITYLAYER_HOME as string, "config.json"),
      JSON.stringify({
        secondOpinion: { enabled: setup.secondOff !== true },
      }),
    )
    own.env.CLAUDE_CODE_SESSION_ID = "test-session"
    await mkdir(join(own.home, ".claude"), { recursive: true })
    const bin = join(own.root, "bin")
    await mkdir(bin, { recursive: true })
    for (const dir of ["calls", "started", "answers"])
      await mkdir(join(own.root, dir), { recursive: true })
    for (const agent of setup.installed ?? (["codex", "grok", "pi"] as const)) {
      await mkdir(join(own.home, FOLDERS[agent]), { recursive: true })
      await Bun.write(join(bin, agent), standIn(own.root, agent))
      await chmod(join(bin, agent), 0o755)
    }
    own.env.PATH = `${bin}:${SYSTEM_PATH}`
    await running.run(own, body)
  } finally {
    own.cleanup()
  }
}

const test = (name: string, setup: Setup, body: () => Promise<unknown>) =>
  bunTest.concurrent(name, onItsOwnMachine(setup, body), REVIEW_TEST_MS)

/**
 * The stand-in of one agent. It keeps each brief as `calls/<agent>-<n>.brief`, in round one marks
 * itself started and waits for as many started reviewers as `expect` says, then prints the stream
 * `answers/<agent>-<round>.out` holds. Without that file it fails, as a reviewer that stopped.
 */
function standIn(root: string, agent: StandIn): string {
  // Grok takes its brief as a file; Codex and Pi on standard input.
  const brief =
    agent === "grok"
      ? `file=""
while [ $# -gt 0 ]; do
  if [ "$1" = "--prompt-file" ]; then file="$2"; fi
  shift
done
cat "$file" > "$brief"`
      : `cat > "$brief"`
  return `#!/bin/sh
if [ "$1" = "--version" ]; then echo "${agent} 9.9.9"; exit 0; fi
n=$(($(ls "${root}/calls" | grep -c "^${agent}-.*\\.brief$") + 1))
brief="${root}/calls/${agent}-$n.brief"
printf '%s\\n' "$@" > "${root}/calls/${agent}-$n.args"
${brief}
round=1
if grep -q "The second round" "$brief"; then round=2; fi
if [ "$round" = 1 ]; then
  : > "${root}/started/${agent}"
  while [ "$(ls "${root}/started" | wc -l)" -lt "$(cat "${root}/expect")" ]; do sleep 0.05; done
fi
out="${root}/answers/${agent}-$round.out"
if [ ! -f "$out" ]; then echo "${agent} failed on purpose" >&2; exit 1; fi
cat "$out"
`
}

/** The lines an agent prints for a final answer, in its own stream format. */
function stream(agent: StandIn, answer: string): string {
  const lines =
    agent === "codex"
      ? [
          { type: "item.completed", item: { type: "agent_message", text: answer } },
          { type: "turn.completed", usage: { input_tokens: 100, output_tokens: 10 } },
        ]
      : agent === "pi"
        ? [
            {
              type: "message_end",
              message: { role: "assistant", content: [{ type: "text", text: answer }] },
            },
          ]
        : [
            { type: "available_commands", tools: ["read_file", "grep", "list_dir"] },
            { type: "text", data: answer },
            { type: "end", stopReason: "end_turn" },
          ]
  return `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`
}

/** What each stand-in answers per round; a missing round makes that run fail. */
type Script = Partial<Record<StandIn, { 1?: string; 2?: string }>>

async function scripted(script: Script, expectStarted: number): Promise<void> {
  await Bun.write(join(repo.root, "expect"), `${expectStarted}\n`)
  for (const [agent, rounds] of Object.entries(script) as [StandIn, { 1?: string; 2?: string }][])
    for (const round of [1, 2] as const) {
      const answer = rounds[round]
      if (answer !== undefined)
        await Bun.write(join(repo.root, "answers", `${agent}-${round}.out`), stream(agent, answer))
    }
}

/** The briefs a stand-in was given, in the order it was started. */
async function briefsOf(agent: StandIn): Promise<string[]> {
  const names = (await readdir(join(repo.root, "calls")))
    .filter((name) => name.startsWith(`${agent}-`) && name.endsWith(".brief"))
    .sort()
  return Promise.all(names.map((name) => Bun.file(join(repo.root, "calls", name)).text()))
}

/**
 * A task in Plan with a valid draft on disk; by default the Plan names no risk. `small` makes it a
 * small change: asked for, a first look of two files in one area, and a Plan of one slice.
 */
async function designed(
  risky = false,
  small = false,
  startArgs: string[] = [],
): Promise<{ slug: string; folder: string }> {
  const planned = await runAgent(repo, "add a --version flag", {
    stopAt: "plan",
    ...(small ? { overrides: ["+small"] } : {}),
    ...(startArgs.length > 0 ? { startArgs } : {}),
  })
  const folder = taskFolder(repo.repo, planned.taskSlug)
  const agents = risky
    ? `${TASK_PLAN_AGENTS}\n## Risks\n\n- A new dependency on the tokenizer crate. Guarded by: \`tests/version.test.ts\`.\n`
    : TASK_PLAN_AGENTS
  await writePlanBody(
    repo.repo,
    planned.taskSlug,
    small ? TASK_PLAN_SMALL : TASK_PLAN,
    small ? `${agents}\n${TASK_FIRST_LOOK}` : agents,
  )
  return { slug: planned.taskSlug, folder }
}

type Row = { id: string; gate: { locked?: string | null } | null }
const row = async (server: Cockpit): Promise<Row> =>
  ((await server.json("/api/tasks")).tasks as Row[])[0] as Row
const decide = (server: Cockpit, id: string, decision: string): Promise<Response> =>
  server.api(`/api/tasks/${encodeURIComponent(id)}/gate`, {
    method: "POST",
    body: JSON.stringify({ decision }),
  })

async function waitPlanReview(slug?: string) {
  const ctx = realCtx({ cwd: repo.repo, env: repo.env })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const task =
    slug !== undefined
      ? await loadTask(ctx, ref.data, slug)
      : (await listTasks(ctx, ref.data)).find((t) => t.stage === "plan")
  if (!task) throw new Error("no task")
  return waitForReview(ctx, task, "plan")
}

const panelLines = (review: string): string[] =>
  review
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("Panel:"))

/** The task's two extra planners: Codex and Grok, each on a model of its own. */
const PLANNERS = ["--planners", "codex:gpt-planner-a,grok:grok-planner-b"]

/** Two reviewers: two findings the other backs, one it disputes, one raised in the second round. */
const TWO: Script = {
  codex: {
    1: "REVISE: 2 items\n\n1. The acceptance test cannot fail.\n2. The cost row can be lost.",
    2: "3: DISAGREE · a large Plan needs the time\n\nNEW:\n1. Settings never says what a panel costs.",
  },
  grok: {
    1: "REVISE: 1 item\n\n1. One limit for both rounds is too long.",
    2: "1: AGREE\n2: AGREE",
  },
}

describe.skipIf(process.platform === "win32")("a Plan's review panel", () => {
  test("two extra planners start side by side for a Plan without a risk, Approve is locked, each reads the other once, and one list shows who backs what", {}, async () => {
    await scripted(TWO, 2)
    const server = await startCockpit(repo)
    repo.onCleanup(() => server.killSync())
    const { folder } = await designed(false, false, PLANNERS)

    // Acceptance step 1: one review that names both. Each stand-in waits for the other before it
    // answers, so the review only ends when they ran side by side.
    const drafted = await repo.run(["plan", "draft"])
    expect(drafted.json.ok).toBe(true)
    const reviews = drafted.json.reviews as Record<string, unknown>[]
    expect(reviews).toHaveLength(1)
    expect(reviews[0]).toMatchObject({
      point: "plan",
      by: "codex",
      name: "Codex and Grok",
      // Outside the App nothing wakes an ended turn: the planner waits with `gate wait`.
      wait: "qualitylayer gate wait",
    })

    // Acceptance step 2: the gate opens at once and Approve is locked.
    const opened = await repo.run(["gate", "open", "plan"])
    expect(opened.json.ok).toBe(true)
    // The lock line names the panel (and its round while it runs; the stand-ins may be done already).
    expect((await row(server)).gate?.locked ?? "").toContain("the panel's review")
    const early = await decide(server, (await row(server)).id, "approved")
    expect(early.status).toBe(409)
    expect(JSON.stringify(await early.json())).toContain("review_pending")

    const waited = await waitPlanReview()
    expect(waited).toMatchObject({ state: "done", findings: 4 })

    // Acceptance step 3: every stand-in was started exactly twice, and its second brief holds the
    // other reviewer's findings, never its own as theirs.
    const briefs = {
      codex: await briefsOf("codex"),
      grok: await briefsOf("grok"),
    }
    for (const agent of ["codex", "grok"] as const) {
      expect(briefs[agent]).toHaveLength(2)
      expect(briefs[agent][0]).toContain("You are the independent reviewer from another agent")
      expect(briefs[agent][1]).toContain("The second round: answer the other reviewers once")
    }
    expect(briefs.codex[1]).toContain("M1. The acceptance test cannot fail.")
    expect(briefs.codex[1]).toContain("3. [Grok] One limit for both rounds is too long.")
    expect(briefs.codex[1]).not.toContain("[Codex]")
    expect(briefs.grok[1]).toContain("1. [Codex] The acceptance test cannot fail.")
    expect(briefs.grok[1]).toContain("2. [Codex] The cost row can be lost.")

    // Acceptance step 4: one list, with who backs what, and each reviewer's two answers beside it.
    const review = await Bun.file(join(folder, "reviews", "plan.md")).text()
    expect(review).toStartWith(
      "# Plan review by a panel: Codex (gpt-planner-a), Grok (grok-planner-b)",
    )
    expect(review).toContain("REVISE: 4 items")
    expect(panelLines(review)).toEqual([
      "Panel: all · Codex, Grok",
      "Panel: all · Codex, Grok",
      "Panel: split · Grok · Codex disagrees: a large Plan needs the time",
      "Panel: one · Codex, second round",
    ])
    for (const agent of ["codex", "grok"] as const)
      for (const round of [1, 2] as const)
        expect(await Bun.file(join(folder, "reviews", `plan-${agent}-${round}.md`)).exists()).toBe(
          true,
        )
    expect(await Bun.file(join(folder, "reviews", "plan-grok-2.md")).text()).toContain(
      "1: AGREE\n2: AGREE",
    )

    // Acceptance step 5: the planner keeps a finding every reviewer backs. Approve stays locked
    // and the reply names its two moves.
    const file = join(folder, "reviews", "plan.md")
    const disputed = "Answer: Kept · Grok wants one limit per round, Codex one for both"
    await Bun.write(
      file,
      answered(review, [
        "Answer: Taken · step 2 asserts the exit code",
        "Answer: Kept · the row is written before the run",
        `${disputed}; a large Plan needs the time`,
        "Answer: Taken · the Settings hint names the second run",
      ]),
    )
    const kept = await repo.run(["gate", "open", "plan"])
    expect(kept.json.ok).toBe(true)
    expect(String(kept.json.message)).toContain(
      "Finding 2 is backed by every reviewer and cannot be kept without the person: answer Taken, or Answer: Ask · <the question> and ask them.",
    )
    const id = (await row(server)).id
    expect(JSON.stringify(await (await decide(server, id, "approved")).json())).toContain(
      "review_pending",
    )

    // It asks instead: the question reaches the person as a Your call, and Approve is still locked.
    const answers = [
      "Answer: Taken · step 2 asserts the exit code",
      "Answer: Ask · Keep the cost row as it is?",
      `${disputed}; a large Plan needs the time`,
      "Answer: Taken · the Settings hint names the second run",
    ]
    await Bun.write(file, answered(review, answers))
    const batch = {
      id: "plan-asks",
      questions: [
        {
          id: "finding-2",
          points: [1],
          question: "Keep the cost row as it is, or change the Plan?",
          choices: [
            { label: "Keep it", kind: "keep" },
            { label: "Change the Plan", kind: "change" },
          ],
          recommended: 0,
          late: true,
          settles: ["plan:finding:2"],
        },
      ],
    }
    const asked = await repo.run(["question", "ask", "--batch", JSON.stringify(batch)])
    expect(asked.json.ok ? "asked" : JSON.stringify(asked.json)).toBe("asked")
    const turn = `/api/tasks/${encodeURIComponent(id)}/interaction/turn`
    const waiting = JSON.stringify(await server.json(`${turn}/snapshot`))
    expect(waiting).toContain("Keep the cost row as it is, or change the Plan?")
    expect(waiting).toContain('"late":true')
    expect(JSON.stringify(await (await decide(server, id, "approved")).json())).toContain(
      "review_pending",
    )

    // The scripted person keeps the Plan; Kept, with their words, now settles the finding.
    const picked = await server.api(`${turn}/answer`, {
      method: "POST",
      body: JSON.stringify({ batch: "plan-asks", id: "finding-2", choice: 0 }),
    })
    expect(picked.status).toBe(200)
    await repo.run(["comments", "resolve", "all", "--answer", "Kept as you chose."])
    answers[1] = "Answer: Kept · you chose to keep the cost row"
    await Bun.write(file, answered(review, answers))

    // Acceptance step 6: the disputed finding is Kept with both views and the reason, the
    // second-round one Taken; the gate opens unlocked and the Plan is approved.
    const settled = await repo.run(["gate", "open", "plan"])
    expect(settled.json.ok ? "open" : JSON.stringify(settled.json)).toBe("open")
    expect(String(settled.json.message)).not.toContain("needs planner work")
    // The late answer keeps Approve locked until the planner folds it in; the replies name each
    // move, and the planner runs them as given (a refused one fails the test).
    expect(String((await row(server)).gate?.locked)).toContain("folded your answer")
    const runMoves = async (thenDo: unknown) => {
      for (const command of String(thenDo).split("; ")) {
        const words = (command.match(/"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^"|"$/g, ""))
        expect(words[0]).toBe("qualitylayer")
        const ran = await repo.run(
          words
            .slice(1)
            .map((w) => (w === "<what you did>" ? "Kept the cost row as you chose." : w)),
        )
        expect(ran.json.ok ? "ran" : `${command}: ${JSON.stringify(ran.json)}`).toBe("ran")
      }
    }
    // First it reads the answer, which nothing has handed it yet...
    expect(String(settled.json.then_do)).toBe("qualitylayer question poll --batch plan-asks --json")
    await runMoves(settled.json.then_do)
    expect(String((await row(server)).gate?.locked)).toContain("folded your answer")
    // ...then it records what it did with it, and Approve unlocks.
    const read = await repo.run(["gate", "open", "plan"])
    expect(String(read.json.then_do)).toContain("qualitylayer question reply finding-2 --text")
    await runMoves(read.json.then_do)
    expect((await row(server)).gate?.locked ?? null).toBeNull()
    const approved = await decide(server, id, "approved")
    expect(approved.status).toBe(200)
  })

  const ONE_EACH = {
    codex: { 1: "REVISE: 1 item\n\n1. The acceptance test cannot fail.", 2: "2: AGREE" },
    pi: { 1: "REVISE: 1 item\n\n1. No migration is named.", 2: "1: AGREE" },
  }

  // Acceptance step 8: Grok stops in round one, twice. Codex's review stands alone, no second round.
  test("a reviewer that fails is left out and the other's review stands alone with no second round", {}, async () => {
    await scripted({ codex: { 1: ONE_EACH.codex[1] } }, 2)
    const { folder } = await designed(false, false, PLANNERS)
    expect((await repo.run(["plan", "draft"])).json.ok).toBe(true)
    expect(await waitPlanReview()).toMatchObject({
      state: "done",
      findings: 1,
    })
    const review = await Bun.file(join(folder, "reviews", "plan.md")).text()
    expect(review).toStartWith("# Plan review by Codex (gpt-planner-a")
    expect(review).toContain("Grok did not answer, so Codex's review stands alone.")
    expect(panelLines(review)).toEqual([])
    // Grok was tried once more as it was, never a third time.
    expect(await briefsOf("grok")).toHaveLength(2)
    expect(await briefsOf("codex")).toHaveLength(1)
    expect(await Bun.file(join(folder, "reviews", "plan-codex-2.md")).exists()).toBe(false)
  })

  // A task's own extra planners (Max, 11 November 2026): `task start --planners` names up to two
  // agents with the model each reads the Plan on. With Second opinion off in Settings, they still
  // read this task's Plan, as a panel of two, and Codex (not named) is never started.
  test("two extra planners from task start read the Plan as a panel, each on its chosen model and effort", {
    secondOff: true,
  }, async () => {
    await scripted(
      {
        pi: { 1: "REVISE: 1 item\n\n1. No migration is named.", 2: "2: AGREE" },
        grok: { 1: "REVISE: 1 item\n\n1. One limit for both rounds is too long.", 2: "1: AGREE" },
      },
      2,
    )
    const { folder } = await designed(false, false, [
      "--planners",
      "pi:openai-codex/gpt-planner-test:low,grok:grok-planner-test:medium",
    ])
    const drafted = await repo.run(["plan", "draft"])
    expect(drafted.json.ok).toBe(true)
    expect((drafted.json.reviews as Record<string, unknown>[])[0]).toMatchObject({
      name: "Pi and Grok",
    })
    expect(await waitPlanReview()).toMatchObject({
      state: "done",
      findings: 2,
    })
    const review = await Bun.file(join(folder, "reviews", "plan.md")).text()
    expect(review).toStartWith(
      "# Plan review by a panel: Pi (openai-codex/gpt-planner-test · low), Grok (grok-planner-test · medium) · two rounds",
    )
    expect(panelLines(review)).toEqual(["Panel: all · Pi, Grok", "Panel: all · Grok, Pi"])
    expect(await briefsOf("codex")).toHaveLength(0)
    const pi = await Bun.file(join(repo.root, "calls", "pi-1.args")).text()
    expect(pi).toContain("openai-codex/gpt-planner-test\n--thinking\nlow\n")
    const grok = await Bun.file(join(repo.root, "calls", "grok-1.args")).text()
    expect(grok).toContain("grok-planner-test")
    expect(grok).toContain("--reasoning-effort\nmedium\n")
  })

  test("one extra planner reads the Plan alone on its model, and a bug fix refuses --planners", {
    secondOff: true,
  }, async () => {
    await scripted({ codex: { 1: ONE_EACH.codex[1] } }, 1)
    const { folder } = await designed(false, false, ["--planners", "codex:gpt-planner-solo:medium"])
    const drafted = await repo.run(["plan", "draft"])
    expect((drafted.json.reviews as Record<string, unknown>[])[0]).toMatchObject({
      by: "codex",
      name: "Codex",
    })
    expect(await waitPlanReview()).toMatchObject({
      state: "done",
      findings: 1,
    })
    const review = await Bun.file(join(folder, "reviews", "plan.md")).text()
    expect(review).toStartWith("# Plan review by Codex (gpt-planner-solo · medium)")
    expect(await Bun.file(join(repo.root, "calls", "codex-1.args")).text()).toContain(
      'model_reasoning_effort="medium"',
    )
    const bug = await repo.run([
      "task",
      "start",
      "fix the crash",
      "--type",
      "bug",
      "--planners",
      "codex:gpt-planner-solo",
    ])
    expect(bug.json.ok).toBe(false)
    expect(JSON.stringify(bug.json)).toContain("Extra planners are for feature tasks")
  })

  // The planner may be picked after `task start --planners` named its agent: it never reads its own
  // Plan as an extra planner; the other one still does, alone.
  test("the agent that planned is not its own extra planner; the other reads the Plan alone", {
    secondOff: true,
  }, async () => {
    await scripted({ codex: { 1: ONE_EACH.codex[1] } }, 1)
    await Bun.write(join(repo.root, "bin", "claude"), '#!/bin/sh\necho "2.9.9 (Claude Code)"\n')
    await chmod(join(repo.root, "bin", "claude"), 0o755)
    const { slug } = await designed()
    const ctx = realCtx({ cwd: repo.repo, env: repo.env })
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error(ref.error.message)
    const task = await loadTask(ctx, ref.data, slug)
    if (task === null) throw new Error("no task")
    await Bun.write(
      join(task.runtimeDir, "extra-planners.json"),
      JSON.stringify([
        { agent: "claude-code", model: "opus" },
        { agent: "codex", model: "gpt-planner-solo" },
      ]),
    )
    const drafted = await repo.run(["plan", "draft"])
    expect((drafted.json.reviews as Record<string, unknown>[])[0]).toMatchObject({
      by: "codex",
      name: "Codex",
    })
    expect(await waitPlanReview()).toMatchObject({ state: "done", findings: 1 })
  })

  /** Acceptance step 9: Second opinion on, no extra planners: one reviewer, once, only for a risky Plan. */
  test("Second opinion on without extra planners is today's review: one reviewer once for a risky Plan, none without a risk", {}, async () => {
    await scripted({ codex: { 1: ONE_EACH.codex[1] } }, 1)
    const calm = await designed()
    const quiet = await repo.run(["plan", "draft"])
    expect(quiet.json.ok).toBe(true)
    expect(quiet.json.reviews ?? []).toEqual([])
    expect(await readdir(join(repo.root, "calls"))).toEqual([])
    await archiveInApp(repo, calm.slug)

    const { slug, folder } = await designed(true)
    const drafted = await repo.run(["plan", "draft"])
    expect(drafted.json.reviews).toHaveLength(1)
    expect((drafted.json.reviews as Record<string, unknown>[])[0]).toMatchObject({
      by: "codex",
      name: "Codex",
    })
    expect(await waitPlanReview(slug)).toMatchObject({
      state: "done",
      findings: 1,
    })
    const review = await Bun.file(join(folder, "reviews", "plan.md")).text()
    expect(review).toStartWith("# Plan review by Codex (gpt-6.3-astra")
    expect(review).not.toContain("Panel:")
    expect(review).not.toContain("did not answer")
    expect((await readdir(join(repo.root, "calls"))).sort()).toEqual([
      "codex-1.args",
      "codex-1.brief",
    ])
    expect(await Bun.file(join(folder, "reviews", "plan-codex-1.md")).exists()).toBe(false)
  })

  test("a small task's Plan starts no reviewer, with Second opinion on and no extra planners", {}, async () => {
    await scripted(TWO, 2)
    await designed(false, true)
    const drafted = await repo.run(["plan", "draft"])
    expect(drafted.json.ok ? "drafted" : JSON.stringify(drafted.json)).toBe("drafted")
    expect(drafted.json.reviews ?? []).toEqual([])
    expect(await readdir(join(repo.root, "calls"))).toEqual([])
  })
})

/** The review file with the planner's answer written under each finding, in order. */
function answered(review: string, answers: readonly string[]): string {
  let next = 0
  return review
    .split("\n")
    .flatMap((line) =>
      line.trim().startsWith("Panel:") ? [line, `   ${answers[next++] ?? ""}`] : [line],
    )
    .join("\n")
}
