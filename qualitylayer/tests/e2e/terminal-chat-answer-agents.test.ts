// A Terminal task's question answered by typing in the agent's chat (Cursor has no picker; an
// Antigravity person may type instead of picking): the batch binds the chat the command names in its environment, and
// `question answered` proves the reply against the latest message in that chat's own transcript.
// The fixtures stand in for the agent's variables and record under a temp HOME; no real agent runs.

import { expect, test } from "bun:test"
import { appendFile, mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { cursorProjectSlug } from "../../src/core/agents/storage.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { answeredQuestions } from "../../src/core/task/question.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { runInAgent } from "../helpers/agentProcess.ts"
import { walkTaskTo } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const CURSOR_CHAT = "5ef8fa0e-6c91-4ef1-a043-fc3bee876899"
const ANTIGRAVITY_CONVERSATION = "0dfbe8a0-74d6-4534-a5f7-fa9a3ee8d710"

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
/** Cursor's `Thursday, Oct 22, 2026, 1:06 PM (UTC+0)`: the minute only, in UTC for the fixture. */
function cursorStamp(at: Date): string {
  const hour = at.getUTCHours()
  const minute = String(at.getUTCMinutes()).padStart(2, "0")
  return `${DAYS[at.getUTCDay()]}, ${MONTHS[at.getUTCMonth()]} ${at.getUTCDate()}, ${at.getUTCFullYear()}, ${hour % 12 || 12}:${minute} ${hour < 12 ? "AM" : "PM"} (UTC+0)`
}

type Fixture = {
  agent: "cursor" | "antigravity"
  session: string
  env: Record<string, string>
  record: (home: string, cwd: string) => string
  typed: (words: string) => unknown
}

const FIXTURES: Fixture[] = [
  {
    agent: "cursor",
    session: CURSOR_CHAT,
    // What Cursor's agent terminal sets: no CURSOR_PROJECT_DIR, which only its hooks get.
    env: { CURSOR_AGENT: "1", CURSOR_CONVERSATION_ID: CURSOR_CHAT },
    record: (home, cwd) =>
      join(
        home,
        ".cursor",
        "projects",
        cursorProjectSlug(cwd),
        "agent-transcripts",
        CURSOR_CHAT,
        `${CURSOR_CHAT}.jsonl`,
      ),
    typed: (words) => ({
      role: "user",
      message: {
        content: [
          {
            type: "text",
            text: `<timestamp>${cursorStamp(new Date())}</timestamp>\n<user_query>\n${words}\n</user_query>`,
          },
        ],
      },
    }),
  },
  {
    agent: "antigravity",
    session: ANTIGRAVITY_CONVERSATION,
    env: { ANTIGRAVITY_CONVERSATION_ID: ANTIGRAVITY_CONVERSATION },
    record: (home) =>
      join(
        home,
        ".gemini",
        "antigravity-cli",
        "brain",
        ANTIGRAVITY_CONVERSATION,
        ".system_generated",
        "logs",
        "transcript.jsonl",
      ),
    typed: (words) => ({
      step_index: 3,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      status: "DONE",
      created_at: new Date().toISOString(),
      content: `<USER_REQUEST>\n${words}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: now.\n</ADDITIONAL_METADATA>`,
    }),
  },
]

for (const fixture of FIXTURES) {
  test.concurrent(`${fixture.agent}: a question batch binds the chat and the typed answer in it settles the question`, async () => {
    const repo = await tmpRepo()
    try {
      Object.assign(repo.env, fixture.env)
      const record = fixture.record(repo.home, repo.repo)
      await mkdir(dirname(record), { recursive: true })
      await appendFile(record, `${JSON.stringify(fixture.typed("Plan a --lines flag."))}\n`)

      const started = await repo.run(["task", "start", "count lines with a flag", "--terminal"])
      expect(started.json.ok, started.stdout).toBe(true)
      const asked = await repo.run([
        "question",
        "ask",
        "--batch",
        JSON.stringify({
          id: "discuss-1",
          questions: [
            {
              id: "q1",
              question: "Should empty input count as 0 lines or 1 empty line?",
              choices: ["0 lines", "1 empty line"],
              recommended: 0,
              points: [],
            },
          ],
        }),
      ])
      expect(asked.json.ok, asked.stdout).toBe(true)
      const batch = asked.json.batch as { agent: string; session: string }
      // The batch names the agent and the chat, as the command's environment does.
      expect(batch.agent).toBe(fixture.agent)
      expect(batch.session).toBe(fixture.session)
      // Cursor has no picker: its questions come as a numbered turn in the chat. Antigravity asks
      // in its own picker; an answer typed in its chat still settles the question.
      expect((asked.json.chat_questions as { agent: string }).agent).toBe(
        fixture.agent === "cursor" ? "other" : "antigravity",
      )

      // A reply that is not in the chat's record changes nothing.
      const early = await repo.run(["question", "answered", "0 lines", "--id", "q1", "--json"])
      expect(early.json.ok).toBe(false)
      expect(String(early.json.message ?? early.stdout)).toContain(
        "Quote the person's words exactly as they typed them in this chat since the question was asked",
      )

      await appendFile(record, `${JSON.stringify(fixture.typed("0 lines"))}\n`)
      const wrong = await repo.run(["question", "answered", "1 empty line", "--id", "q1", "--json"])
      expect(wrong.json.ok).toBe(false)
      const answered = await repo.run(["question", "answered", "0 lines", "--id", "q1", "--json"])
      expect(answered.json.ok, answered.stdout).toBe(true)

      const ctx = realCtx({ env: repo.env, cwd: repo.repo })
      const found = await resolveRepo(ctx)
      if (!found.ok) throw new Error(found.error.message)
      const task = await loadTask(ctx, found.data, String(started.json.task))
      if (!task) throw new Error("fixture task missing")
      const saved = (await answeredQuestions(ctx, task)).find((answer) => answer.id === "q1")
      expect(saved?.choice).toBe("0 lines")
    } finally {
      repo.cleanup()
    }
  }, 60_000)
}

const APPROVE_PLAN = {
  id: "review-approve-plan",
  points: [],
  question: "Approve the Plan?",
  choices: ["Approve Plan", "Give feedback", "Show the Plan"],
  recommended: 0,
}

/** A Terminal task at its Plan gate, with the approval question the agent registered from `gate open`. */
async function atPlanApproval(fixture: Fixture) {
  const repo = await tmpRepo()
  Object.assign(repo.env, fixture.env)
  const record = fixture.record(repo.home, repo.repo)
  await mkdir(dirname(record), { recursive: true })
  await appendFile(record, `${JSON.stringify(fixture.typed("Plan a --version flag."))}\n`)
  const walked = await walkTaskTo(repo, "Add a --version flag", "plan-gate", undefined, [
    "--terminal",
  ])
  const gateId = String(walked.reply.gateId)
  const asked = await repo.run([
    "question",
    "ask",
    JSON.stringify({ ...APPROVE_PLAN, gate: "01-plan.md", gateId }),
  ])
  expect(asked.json.ok, asked.stdout).toBe(true)
  const id = `${APPROVE_PLAN.id}-${gateId}`
  const type = (words: string) => appendFile(record, `${JSON.stringify(fixture.typed(words))}\n`)
  const answer = (words: string) => repo.run(["question", "answered", words, "--id", id, "--json"])
  const decision = async () => {
    const [file] = await Array.fromAsync(
      new Bun.Glob("projects/*/tasks/*/gate.json").scan({ cwd: join(repo.home, ".qualitylayer") }),
    )
    const gate = await Bun.file(join(repo.home, ".qualitylayer", String(file))).json()
    return String(gate.decision)
  }
  const settled = async () => ({ json: { decision: await decision() } })
  return { repo, id, type, answer, decision, settled, slug: walked.slug }
}

for (const fixture of FIXTURES) {
  test.concurrent(`${fixture.agent}: a typed Approve at the Plan approves it, as the exact label and its number do`, async () => {
    const plan = await atPlanApproval(fixture)
    try {
      // Words that fit no choice, or two, change nothing and name the options.
      await plan.type("Looks fine, I guess")
      const foreign = await plan.answer("Looks fine, I guess")
      expect(foreign.json.ok).toBe(false)
      const none = String(foreign.json.message ?? foreign.stdout)
      expect(none).toContain("1. Approve Plan, 2. Give feedback, 3. Show the Plan")
      await plan.type("Plan")
      const both = await plan.answer("Plan")
      expect(both.json.ok).toBe(false)
      const ambiguous = String(both.json.message ?? both.stdout)
      expect(ambiguous).toContain("1. Approve Plan")
      expect(ambiguous).toContain("3. Show the Plan")
      expect(ambiguous).not.toContain("Give feedback")
      expect(await plan.decision()).toBe("pending")

      // Words the person never typed are never theirs: the agent may not turn "Approve" into "1"
      // or into the label.
      await plan.type("Approve")
      for (const words of ["1", "Approve Plan", "Give feedback"]) {
        const other = await plan.answer(words)
        expect(other.json.ok, other.stdout).toBe(false)
        expect(String(other.json.message ?? other.stdout)).toContain("Quote the person's words")
      }
      expect(await plan.decision()).toBe("pending")

      const approved = await plan.answer("Approve")
      expect(approved.json.ok, approved.stdout).toBe(true)
      expect((await plan.settled()).json.decision).toBe("approved")
    } finally {
      plan.repo.cleanup()
    }
  }, 120_000)

  test.concurrent(`${fixture.agent}: gate decide approved --asked takes the typed Approve from the chat's own record`, async () => {
    const plan = await atPlanApproval(fixture)
    try {
      await plan.type("Approve")
      const decide = async (words: string) => {
        const args = ["gate", "decide", "approved", "--asked", words]
        const [answer] = await runInAgent(plan.repo, [{ args }], { agent: fixture.agent })
        return answer
      }
      const other = await decide("Approve plan now")
      expect(other?.json.ok).toBe(false)
      expect(await plan.decision()).toBe("pending")
      const approved = await decide("Approve")
      expect(approved?.json.ok, approved?.stdout).toBe(true)
      expect((await plan.settled()).json.decision).toBe("approved")
    } finally {
      plan.repo.cleanup()
    }
  }, 120_000)

  test.concurrent(`${fixture.agent}: the option number and the exact label approve the Plan as typed`, async () => {
    for (const typed of ["1", "Approve Plan"]) {
      const plan = await atPlanApproval(fixture)
      try {
        await plan.type(typed)
        const approved = await plan.answer(typed)
        expect(approved.json.ok, approved.stdout).toBe(true)
        expect((await plan.settled()).json.decision).toBe("approved")
      } finally {
        plan.repo.cleanup()
      }
    }
  }, 120_000)

  test.concurrent(`${fixture.agent}: a typed Give feedback does not approve the Plan`, async () => {
    const plan = await atPlanApproval(fixture)
    try {
      await plan.type("feedback")
      const said = await plan.answer("feedback")
      expect(said.json.ok, said.stdout).toBe(true)
      expect(await plan.decision()).toBe("pending")
    } finally {
      plan.repo.cleanup()
    }
  }, 120_000)
}
