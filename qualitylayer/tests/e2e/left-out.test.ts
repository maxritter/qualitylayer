// The approval covers what the review showed. A file that turns up afterwards, one with a secret's name
// and one the agent left out stay in the checkout, through the built binary and to a bare remote.

import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import { join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { shipCmd } from "../../src/cli/commands/ship.ts"
import { realCtx } from "../../src/ctx.ts"
import { listProjects, taskChanges } from "../../src/server/api.ts"
import { agentChat, SESSION } from "../helpers/agentChat.ts"
import { BUILT, BUILT_TEST, runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { unwrap } from "../helpers/stopWorld.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(240_000)

let repo: TmpRepo
afterAll(() => repo?.cleanup())

test("what came after the review, and a secret's name, never go out with the approved change", async () => {
  repo = await tmpRepo()
  const origin = join(repo.root, "origin.git")
  await repo.git(["init", "--quiet", "--bare", origin], repo.root)
  await repo.git(["remote", "add", "origin", origin])
  await repo.git(["switch", "--quiet", "-c", "feature/version"])
  const put = (path: string, text: string) => Bun.write(join(repo.repo, path), text)

  const { taskSlug } = await runAgent(repo, "add a --version flag to the cli", {
    build: true,
    startArgs: ["--app"],
    env: { CLAUDE_CODE_SESSION_ID: SESSION },
    gate: (target) => (target === "final" ? "leave" : "approve"),
    onLabel: async (label) => {
      if (label !== "implement") return
      // Beside the change while it is checked: a key somebody staged, and a file of nobody known.
      await put(".env.production", "TOKEN=abc\n")
      await repo.git(["add", ".env.production"])
      await put("draft.txt", "not the agent's\n")
    },
  })
  const env = { CLAUDE_CODE_SESSION_ID: SESSION }
  const done = await repo.run(
    ["done", "--leave", "file:draft.txt", "--why", "the person's own", "--task", taskSlug],
    { env },
  )
  expect(done.json).toMatchObject({ ok: true, kind: "ready" })
  expect(done.json.say).toContain("a secret's: .env.production.")
  expect(done.json.say).toContain("draft.txt (the person's own)")

  // The review is open. These came after it: two new files, one of them staged, and a later edit.
  await put(".env.local", "TOKEN=abc\n")
  await put("notes.txt", "mine\n")
  await repo.git(["add", "notes.txt"])
  const built = await Bun.file(join(repo.repo, BUILT)).text()
  await put(BUILT, `${built}export const later = 1\n`)

  // The App shows the files that go out, and no other.
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const [project] = await listProjects(ctx)
  const shown = unwrap(await taskChanges(ctx, `${project?.id}~${taskSlug}`))
  expect(shown.files.map(({ path }) => path).sort()).toEqual([BUILT, BUILT_TEST])

  const chat = await agentChat(repo.root, repo.repo, ["passt so", "mach den PR auf"], {
    PATH: String(repo.env.PATH),
    QUALITYLAYER_TASK: taskSlug,
  })
  const approved = JSON.stringify(
    unwrap(await gateCmd(chat, ["decide", "approve", "--asked", "passt so"])),
  )
  for (const word of ["came after the review", "notes.txt", ".env.local", BUILT])
    expect(approved).toContain(word)
  const create = () => shipCmd(chat, ["create", "--asked", "mach den PR auf"])
  // What the reviewed file holds now was never shown: nothing goes out until it is looked at again.
  expect(await create()).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining(`${BUILT} changed after the review`) },
  })
  await put(BUILT, built)
  const sent = unwrap(await create()) as Record<string, unknown>
  expect(sent).toMatchObject({ done: ["commit", "push"] })
  expect(sent.left_out).toContain("notes.txt")

  const pushed = await repo.git(["diff", "--name-only", "main", "origin/feature/version"])
  expect(pushed.split("\n").sort()).toEqual([BUILT, BUILT_TEST])
  const beside = await repo.git(["status", "--porcelain", "--", ".", ":!docs"])
  expect(beside.split("\n").sort()).toEqual([
    "?? .env.local",
    "?? draft.txt",
    "A  .env.production",
    "A  notes.txt",
  ])
  // The result's file speaks of the same change, and what was proven stays proven.
  const result = await Bun.file(join(taskFolder(repo.repo, taskSlug), "03-verify.md")).text()
  expect(result).not.toContain("not shown")
  expect(result).toContain("draft.txt")
})
