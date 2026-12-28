import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const REQUEST = "I want to add Microsoft Teams as another connector next to Slack"
const OWNER = "aaaaaaaa-0000-4000-8000-000000000001"
const NEW = "bbbbbbbb-0000-4000-8000-000000000002"
let repo: TmpRepo
let cockpit: Cockpit | null = null

beforeAll(async () => {
  await ensureBuilt()
})
afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  repo?.cleanup()
})

describe("the App follows a new request, not an existing task", () => {
  for (const scenario of ["same session", "another session", "two tasks"]) {
    test(scenario, async () => {
      repo = await tmpRepo()
      expect((await repo.run(["settings", "set", "answers", "app"])).json.ok).toBe(true)
      const owner = { CODEX_THREAD_ID: OWNER }
      const actor = scenario === "same session" ? owner : { CODEX_THREAD_ID: NEW }
      const old = await repo.run(["task", "start", "Lean secure backend storage"], {
        env: owner,
      })
      const oldSlug = String(old.json.task)
      if (scenario === "two tasks")
        await repo.run(["task", "start", "Repair another connector"], {
          env: { CODEX_THREAD_ID: "cccccccc-0000-4000-8000-000000000003" },
        })
      cockpit = await startCockpit(repo)
      const made = await repo.run(["task", "start", REQUEST], { env: actor })
      expect(made.json.ok).toBe(true)
      expect(made.json.created).toBe(true)
      const slug = String(made.json.task)
      expect(slug).not.toBe(oldSlug)
      expect(String(made.json.app)).toContain(encodeURIComponent(slug))
      expect(String(made.json.app)).not.toContain(oldSlug)
      const tasks = (await cockpit.json("/api/tasks")).tasks as { id: string; slug: string }[]
      const fresh = tasks.find((t) => t.slug === slug)
      expect(fresh).toBeDefined()
      const shown = await repo.run(
        [
          "question",
          "show",
          JSON.stringify({
            id: "scope",
            question: "Which Teams rollout first?",
            choices: ["Per workspace", "Per project"],
            recommended: 0,
          }),
        ],
        { env: actor },
      )
      expect(shown.json.ok).toBe(true)
      const page = await cockpit.json(`/api/tasks/${encodeURIComponent(fresh?.id ?? "")}`)
      expect((page.task as { question: { id: string } }).question.id).toBe("scope")
      const answered = await cockpit.api(
        `/api/tasks/${encodeURIComponent(fresh?.id ?? "")}/question/answer`,
        { method: "POST", body: JSON.stringify({ id: "scope", choice: 0 }) },
      )
      expect(answered.status).toBe(200)
      const reply = await repo.run(
        [
          "question",
          "ask",
          JSON.stringify({
            id: "scope",
            question: "Which Teams rollout first?",
            choices: ["Per workspace", "Per project"],
            recommended: 0,
          }),
        ],
        { env: actor },
      )
      expect(reply.json).toMatchObject({ status: "answered", choice: "Per workspace" })
      expect((await repo.run(["next"], { env: actor })).json.task).toBe(slug)
      if (scenario !== "same session") {
        const status = await repo.run(["status"], { env: owner })
        expect((status.json.task as { slug: string }).slug).toBe(oldSlug)
      }
    })
  }
})
