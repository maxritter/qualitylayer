// A plain session's first message brings the repository's lessons, without starting the workflow:
// the built binary against a temp repository and a temp home, the way an agent's hook runs it.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { existsSync, mkdirSync, symlinkSync } from "node:fs"
import { dirname, join } from "node:path"
import { ensureBuilt, type RunResult, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
})
afterAll(() => repo?.cleanup())

/** What a client pipes to `hook prompt` when the person sends a message. */
const message = (session: string, prompt: string): Promise<RunResult> =>
  repo.run(["hook", "prompt"], {
    input: JSON.stringify({
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      cwd: repo.repo,
      prompt,
    }),
  })

/**
 * The first message of a session. The hook gives its lesson lookup two seconds and goes on without
 * the lessons when that runs out; the session is then marked served, with a memory issue, as designed.
 * A loaded machine cannot promise the two seconds, so a message answered that way is sent again in
 * a new session. An empty answer without the issue, or a lookup that runs out every time, still fails.
 */
async function firstMessage(session: string, prompt: string) {
  for (let attempt = 1; ; attempt++) {
    const id = attempt === 1 ? session : `${session}-again${attempt}`
    const reply = await message(id, prompt)
    const served = (await Bun.file(join(repo.home, ".qualitylayer", "memory-sessions.json")).json())
      .sessions[id]
    if (reply.stdout !== "" || served?.memory_issue === undefined || attempt >= 4)
      return { id, reply }
  }
}

test("the first message of a plain session brings the lessons, once, and sessions off silences it", async () => {
  const saved = await repo.run([
    "memory",
    "store",
    "--title",
    "Bound migration locks",
    "--content",
    "Give every migration lock a timeout so a stuck migration cannot hang deploys.",
  ])
  expect(saved.json.ok).toBe(true)

  const { id: session, reply: first } = await firstMessage("s1", "why do migrations hang?")
  expect(first.code).toBe(0)
  const lines = first.stdout.trim().split("\n")
  for (const name of ["memory_search", "memory_read", "memory_save", "qualitylayer memory"])
    expect(lines[0]).toContain(name)
  expect(first.stdout).toMatch(/<qualitylayer-memory-[a-f0-9-]{36}>/)
  expect(first.stdout).toContain("Bound migration locks")

  // The same session again: nothing.
  const second = await message(session, "why do migrations hang?")
  expect(second.code).toBe(0)
  expect(second.stdout).toBe("")

  // A new session whose message matches nothing and no lesson is pinned: the hint line alone, so the
  // agent still learns the tools exist, and no fenced block.
  const { reply: hello } = await firstMessage("s2", "hello")
  expect(hello.stdout.trim().split("\n")).toHaveLength(1)
  expect(hello.stdout).toContain("memory_search")
  expect(hello.stdout).not.toContain("<qualitylayer-memory")
  expect(hello.stdout).not.toContain("Bound migration locks")
  expect(existsSync(join(repo.repo, "docs", "plans"))).toBe(false)
  expect(
    await Array.fromAsync(
      new Bun.Glob("projects/*/tasks/*").scan({ cwd: repo.env.QUALITYLAYER_HOME as string }),
    ),
  ).toEqual([])

  // Pinned, the lesson comes with any message.
  const id = (saved.json.record as { id: string }).id
  expect((await repo.run(["memory", "pin", id])).json.ok).toBe(true)
  const { reply: pinned } = await firstMessage("s-pinned", "hello")
  expect(pinned.stdout).toContain("Bound migration locks")

  const off = await repo.run(["memory", "sessions", "off"])
  expect(off.json.sessions).toBe(false)
  const silent = await message("s3", "why do migrations hang?")
  expect(silent.code).toBe(0)
  expect(silent.stdout).toBe("")

  // An agent without a plugin reaches the lesson through the CLI with nothing but git on PATH.
  const gitOnly = join(repo.root, "git-only")
  mkdirSync(gitOnly)
  const git = Bun.which("git", { PATH: repo.env.PATH }) as string
  if (process.platform !== "win32") symlinkSync(git, join(gitOnly, "git"))
  const path = process.platform === "win32" ? dirname(git) : gitOnly
  const search = await repo.run(["memory", "search", "migrations hang"], { env: { PATH: path } })
  expect(search.json.ok).toBe(true)
  expect((search.json.memories as { id: string }[]).map((m) => m.id)).toContain(id)
})
