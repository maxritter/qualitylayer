// Through the built binary: a bound session works on its batch from outside the repository, answers
// Tell me more with `question more`, and a multi answer goes through the App's answer route.
import { afterEach, beforeAll, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let app: Cockpit | undefined
let outside: string | undefined
beforeAll(ensureBuilt)
afterEach(async () => {
  await app?.kill()
  app = undefined
  repo?.cleanup()
  if (outside) rmSync(outside, { recursive: true, force: true })
  outside = undefined
})

const member = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  question: `Where should ${id} come from?`,
  choices: [{ label: "Config" }, { label: "Code" }, { label: "Both" }],
  recommended: 0,
  points: [],
  ...extra,
})
const batch = {
  id: "b1",
  title: "Sources",
  questions: [member("q1"), member("q2", { multi: true }), member("q3")],
}

function wakesFile(): string {
  const home = repo.env.QUALITYLAYER_HOME as string
  const [file = ""] = new Bun.Glob("projects/*/tasks/*/pending-wake.json").scanSync(home)
  return join(home, file)
}

async function setup() {
  repo = await tmpRepo()
  // A computer with a screen, on Linux too: without one, a new task asks in the terminal only.
  repo.env.DISPLAY = ":0"
  repo.env.QUALITYLAYER_SESSION = "more-session"
  await repo.run(["task", "start", "more context"])
  outside = mkdtempSync(join(tmpdir(), "ql-outside-"))
  writeFileSync(join(outside, "batch.json"), JSON.stringify(batch))
}

test("from a folder outside any repository, a bound session publishes, shows and answers a batch", async () => {
  await setup()
  const dir = outside as string
  const asked = await repo.run(["question", "ask", "--batch-file", join(dir, "batch.json")], {
    cwd: dir,
  })
  expect(asked.json.ok, JSON.stringify(asked.json)).toBe(true)
  app = await startCockpit(repo)
  const { tasks } = (await app.json("/api/tasks")) as { tasks: { id: string }[] }
  const route = `/api/tasks/${encodeURIComponent(tasks[0]?.id ?? "")}/interaction/turn/answer`
  // The person asks for more on q3, and answers q1; q2 takes several choices through the route.
  const post = (body: unknown) => app?.api(route, { method: "POST", body: JSON.stringify(body) })
  expect(
    (await post({ batch: "b1", id: "q3", more: { request: "I don't get this" } }))?.status,
  ).toBe(200)
  expect((await post({ batch: "b1", id: "q1", choice: 1 }))?.status).toBe(200)
  expect((await post({ batch: "b1", id: "q2", choices: [0, 2] }))?.status).toBe(200)
  // q1 is a single-choice member: several choices are refused.
  expect((await post({ batch: "b1", id: "q1", choices: [0, 1] }))?.status).toBe(400)
  // While a question is still open, its answers bring nobody back: only Tell me more did.
  const wakes = JSON.parse(readFileSync(wakesFile(), "utf8"))
  expect(wakes.items.map((item: { trigger: unknown }) => item.trigger)).toEqual([
    expect.objectContaining({ questionIds: ["q3"], more: true }),
  ])
  const woke = await repo.run(["question", "poll", "--batch", "b1"], { cwd: dir })
  expect(woke.json).toMatchObject({
    ok: true,
    more_requests: [expect.objectContaining({ id: "q3" })],
    answered_meanwhile: [
      { id: "q1", choice: "Code" },
      { id: "q2", choice: "Config + Both", choices: [0, 2], labels: ["Config", "Both"] },
    ],
  })
  expect(woke.json.still_open).toEqual(["q3"])
  const shown = await repo.run(["question", "show", "q2"], { cwd: dir })
  expect(shown.json.answers).toEqual({ q1: "Code", q2: "Config + Both" })
  writeFileSync(
    join(dir, "more.json"),
    JSON.stringify({
      question: "Where should the Slack permissions come from?",
      choices: ["From a settings file", "Built into the program", "Both"],
      found: { text: "Scopes are what the bot may do in Slack.", evidence: ["src/slack.ts:3"] },
    }),
  )
  const more = await repo.run(["question", "more", "q3", "--file", join(dir, "more.json")], {
    cwd: dir,
  })
  expect(more.json, JSON.stringify(more.json)).toMatchObject({ ok: true, id: "q3", batch: "b1" })
  const turn = (await app.json(route.replace("/answer", "/snapshot"))) as {
    turn: { batch: { questions: { id: string; question: string; earlier?: unknown[] }[] } }
  }
  const q3 = turn.turn.batch.questions.find((q) => q.id === "q3")
  expect(q3?.question).toBe("Where should the Slack permissions come from?")
  expect(q3?.earlier).toHaveLength(1)
  // The old wording sent again is refused, and the refusal names the question.
  const again = await repo.run(["question", "ask", "--batch-file", join(dir, "batch.json")], {
    cwd: dir,
  })
  expect(again.json.ok).toBe(false)
  expect(JSON.stringify(again.json)).toContain("q3: question text changed")
  // Closing the rest from the chat hands over what the person had answered in the App: nobody is called for it.
  const two = { id: "b2", questions: [member("b1"), member("r2")] }
  writeFileSync(join(dir, "two.json"), JSON.stringify(two))
  await repo.run(["question", "cancel", "--batch", "b1"], { cwd: dir })
  await repo.run(["question", "ask", "--batch-file", join(dir, "two.json")], { cwd: dir })
  expect((await post({ batch: "b2", id: "b1", choice: 0 }))?.status).toBe(200)
  const closed = await repo.run(["question", "cancel", "--id", "r2"], { cwd: dir })
  expect(closed.json).toMatchObject({ cancelled: ["r2"], answered_meanwhile: [{ id: "b1" }] })
  // A batch's own name wins over a question of another batch that is called the same.
  const named = await repo.run(["question", "show", "b1"], { cwd: dir })
  expect(named.json).toMatchObject({ batch: { id: "b1" } })
})
