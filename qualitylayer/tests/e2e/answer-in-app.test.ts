// Answer in the App, through the real binary and the real server: the agent runs `question ask`,
// which waits; the App reads the question from the task's detail and answers over HTTP exactly as
// the card does; the agent's command returns with the answer. The complete Plan is approved
// through the App's gate endpoint after genuine explicit questions are answered. Temp HOME.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { writePlanBody } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let cockpit: Cockpit
let slug = ""

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  repo.env.CLAUDE_CODE_SESSION_ID = "session-e2e"
  const made = await repo.run(["task", "start", "add a --version flag", "--app"])
  slug = made.json.task as string
  cockpit = await startCockpit(repo)
}, 120_000)

afterAll(async () => {
  await cockpit?.kill()
  repo?.cleanup()
})

/** `question ask` as the agent runs it, in the background. */
function ask(json: Record<string, unknown>) {
  const proc = Bun.spawn([BINARY, "question", "ask", JSON.stringify(json), "--json"], {
    cwd: repo.repo,
    env: repo.env,
    stdout: "pipe",
    stderr: "pipe",
  })
  return (async () =>
    JSON.parse(await new Response(proc.stdout).text()) as Record<string, unknown>)()
}

async function taskId(): Promise<string> {
  const tasks = (await cockpit.json("/api/tasks")).tasks as { id: string; slug: string }[]
  return encodeURIComponent(tasks.find((t) => t.slug === slug)?.id ?? "")
}

/** The task's detail until its card shows question `id`. */
async function cardShows(id: string): Promise<Record<string, unknown>> {
  for (let i = 0; i < 200; i++) {
    const detail = (await cockpit.json(`/api/tasks/${await taskId()}`)).task as Record<
      string,
      unknown
    >
    const question = detail.question as { id: string } | null
    if (question?.id === id) return detail
    await Bun.sleep(50)
  }
  throw new Error(`the card never showed ${id}`)
}

const answer = async (body: Record<string, unknown>) =>
  (await cockpit
    .api(`/api/tasks/${await taskId()}/question/answer`, {
      method: "POST",
      body: JSON.stringify(body),
    })
    .then((r) => r.json())) as Record<string, unknown>

describe("a question asked in the App", () => {
  test("the agent's ask returns the choice the card sent over HTTP", async () => {
    const q = {
      id: "q1",
      question: "Print the version with or without the v?",
      why: "Scripts compare it; the tag has the v.",
      choices: ["Without the v", "With the v"],
      recommended: 0,
      ahead: 2,
    }
    expect(await ask(q)).toMatchObject({ ok: true, status: "waiting", id: "q1" })
    const detail = await cardShows("q1")
    expect(detail.question).toMatchObject({
      question: "Print the version with or without the v?",
      agent: "claude-code",
      front: true,
    })
    // A wrong id is refused and the question stays open.
    expect((await answer({ id: "q0", choice: 0 })).ok).toBe(false)
    expect((await answer({ id: "q1", choice: 1 })).ok).toBe(true)
    expect(await ask(q)).toMatchObject({ ok: true, status: "answered", choice: "With the v" })
    const after = (await cockpit.json(`/api/tasks/${await taskId()}`)).task as Record<
      string,
      unknown
    >
    expect(after.question).toBeNull()
    expect((after.answeredQuestions as { via?: string }[]).at(-1)?.via).toBe("app")
  })
})

describe("the Plan review in the App", () => {
  test("an explicit Plan choice is answered before the App approves the complete Plan", async () => {
    await writePlanBody(repo.repo, slug, TASK_PLAN, TASK_PLAN_AGENTS)
    expect((await repo.run(["plan", "draft"])).json.ok).toBe(true)
    const opened = await repo.run(["gate", "open", "plan"])
    expect(opened.json.ok).toBe(true)
    expect(opened.json.chat_review).toEqual([])
    const pending = (await cockpit.json(`/api/tasks/${await taskId()}`)).task as {
      gate: { id: string; round: number; decision: string }
    }
    expect(pending.gate.decision).toBe("pending")
    const explicitQ = {
      id: "explicit-plan-choice",
      question: "Keep --version on the root command only?",
      choices: ["Root command only", "Every subcommand"],
      recommended: 0,
      // In the Plan only a review's own question may be asked: it names the gate it belongs to.
      gate: "01-plan.md",
      gateId: opened.json.gateId,
    }
    expect(await ask(explicitQ)).toMatchObject({ ok: true, status: "waiting" })
    // A review's own question is kept under its id and the gate's, so a reopened gate asks it afresh.
    const asked = `explicit-plan-choice-${String(opened.json.gateId)}`
    await cardShows(asked)
    expect((await answer({ id: asked, choice: 0 })).ok).toBe(true)
    expect(await ask(explicitQ)).toMatchObject({ status: "answered", choice: "Root command only" })
    const approval = await cockpit.api(`/api/tasks/${await taskId()}/gate`, {
      method: "POST",
      body: JSON.stringify({
        decision: "approved",
        gateId: pending.gate.id,
        round: pending.gate.round,
      }),
    })
    expect(approval.status).toBe(200)
    const next = await repo.run(["next"])
    expect(next.json).toMatchObject({ ok: true, stage: "implement" })
  })
})
