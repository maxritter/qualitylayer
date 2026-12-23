// A comment on the task cards left after the planning session stopped. The build session may start
// hours later: its first `build start --task` lists the comment as one to take, and `comments resolve`
// answers it. The comment is left over the App's own route, as the browser leaves it.

import { afterEach, beforeAll, expect, test } from "bun:test"
import { rename, symlink } from "node:fs/promises"
import { join } from "node:path"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { walkTaskTo } from "../helpers/taskWalk.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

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

type Listed = { id: string; doc: string; remark: string }

const listed = (json: Record<string, unknown>): Listed[] =>
  Array.isArray(json.comments) ? (json.comments as Listed[]) : []

test("quoted App feedback on a linked task reaches comments take in an outside terminal", async () => {
  repo = await tmpRepo()
  const session = { QUALITYLAYER_SESSION: "quoted-feedback-terminal" }
  const started = await repo.run(["task", "start", "Review the quoted question", "--terminal"], {
    env: session,
  })
  expect(started.json.ok).toBe(true)
  const slug = String(started.json.task)
  const quote = "| Question | Answer |\n| --- | --- |\n| Which ticket? | DEMO-123 |"
  const folder = join(repo.repo, "docs", "plans")
  const document = join(folder, slug, "01-plan.md")
  await Bun.write(document, `${await Bun.file(document).text()}\n## Questions\n${quote}\n`)
  const source = join(repo.repo, "linked-plans-source")
  await rename(folder, source)
  await symlink(source, folder, process.platform === "win32" ? "junction" : "dir")
  cockpit = await startCockpit(repo)
  const { tasks } = (await cockpit.json("/api/tasks")) as { tasks: { id: string; slug: string }[] }
  const id = tasks.find((task) => task.slug === slug)?.id
  expect(id).toBeDefined()
  const remark = "Use the correct project ticket before building."
  const sent = await cockpit.api(
    `/api/tasks/${encodeURIComponent(String(id))}/interaction/docs/thread`,
    {
      method: "POST",
      body: JSON.stringify({ doc: "01-plan.md", section: "questions", quote, remark }),
    },
  )
  expect(sent.status).toBe(200)
  const taken = await repo.run(["comments", "take", "--task", slug, "--json"], { env: session })
  expect(taken.json.ok).toBe(true)
  expect(listed(taken.json)).toHaveLength(1)
  expect(listed(taken.json)[0]).toMatchObject({ doc: "01-plan.md", remark })
  const comment = (
    taken.json.comments as { quote: string; where: { section: string | null; original: string } }[]
  )[0]
  expect(comment?.quote).toBe(quote)
  expect(comment?.where).toMatchObject({ section: null, original: "questions" })
})

test("a comment on the cards reaches the build session's start and is answered", async () => {
  repo = await tmpRepo()
  cockpit = await startCockpit(repo)
  // The Plan is approved and the build session wrote the cards; nothing is built yet.
  const { slug } = await walkTaskTo(repo, "Add a --version flag", "implement")

  const { tasks } = (await cockpit.json("/api/tasks")) as { tasks: { id: string; slug: string }[] }
  const id = tasks.find((task) => task.slug === slug)?.id
  expect(id).toBeDefined()

  const put = await cockpit.api(`/api/tasks/${encodeURIComponent(String(id))}/comments`, {
    method: "PUT",
    body: JSON.stringify({
      doc: "02-implement.md",
      comments: [{ quote: "One constant, one branch", remark: "name the flag's exit code too" }],
    }),
  })
  expect(put.status).toBe(200)

  // The build session starts with `build start --task <task>`: its first reply names the comment.
  const first = await repo.run(["build", "start", "--task", slug], {
    env: { QUALITYLAYER_SESSION: "build-session" },
  })
  expect(first.json.ok).toBe(true)
  expect(first.json.phase).toBe("implement")
  // The reply names the waiting comment and says what to run; `comments take` hands it over.
  expect(first.json.local_comments).toBe(1)
  expect(String(first.json.instructions)).toContain("comments take")
  const taken = await repo.run(["comments", "take"], {
    env: { QUALITYLAYER_SESSION: "build-session" },
  })
  const comments = listed(taken.json)
  expect(comments.map((c) => c.remark)).toEqual(["name the flag's exit code too"])
  expect(comments[0]?.doc).toBe("02-implement.md")

  const resolved = await repo.run(
    ["comments", "resolve", String(comments[0]?.id), "--answer", "named in the cards"],
    { env: { QUALITYLAYER_SESSION: "build-session" } },
  )
  expect(resolved.json.ok).toBe(true)
  expect(resolved.json.resolved).toHaveLength(1)

  // Answered: the step's next reply no longer lists it.
  const second = await repo.run(["brief", "implement", "--task", slug], {
    env: { QUALITYLAYER_SESSION: "build-session" },
  })
  expect(second.json.ok).toBe(true)
  expect(second.json.local_comments).toBeUndefined()
})
