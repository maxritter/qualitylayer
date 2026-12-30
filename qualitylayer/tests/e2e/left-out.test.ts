// The approval covers what the review showed. A file that turns up afterwards, one with a secret's name
// and one the agent left out stay in the checkout, through the built binary and to a bare remote.

import { afterAll, expect, setDefaultTimeout, test } from "bun:test"
import { rm } from "node:fs/promises"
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

const LOGIN = "src/auth/login.mjs"
let repo: TmpRepo
afterAll(() => repo?.cleanup())

test("what came after the review, and a secret's name, never go out with the approved change", async () => {
  repo = await tmpRepo()
  const origin = join(repo.root, "origin.git")
  await repo.git(["init", "--quiet", "--bare", origin], repo.root)
  await repo.git(["remote", "add", "origin", origin])
  await repo.git(["switch", "--quiet", "-c", "feature/version"])
  const env = { CLAUDE_CODE_SESSION_ID: SESSION }
  const put = (path: string, text: string) => Bun.write(join(repo.repo, path), text)

  // Reviewers are due for what is sensitive alone.
  await Bun.write(
    join(repo.home, ".qualitylayer", "config.json"),
    JSON.stringify({ independentReview: { enabled: true, mode: "auto" } }),
  )
  const leave = (file: string, why: string) =>
    repo.run(["done", "--leave", `file:${file}`, "--why", why], { env })

  const { taskSlug, phases, steps } = await runAgent(repo, "add a --version flag to the cli", {
    build: true,
    startArgs: ["--app"],
    env,
    gate: (target) => (target === "final" ? "leave" : "approve"),
    onLabel: async (label) => {
      if (label !== "implement") return
      // Beside the change while it is checked: a key somebody staged, and a file of nobody known.
      await put(".env.production", "TOKEN=abc\n")
      await repo.git(["add", ".env.production"])
      await put("draft.txt", "not the agent's\n")
      // Another repository that was cloned meanwhile never goes in.
      await repo.git(["clone", "--quiet", repo.repo, join(repo.repo, "clone")])
      // One that is committed goes out, and everybody says so.
      await put("prod.env", "TOKEN=abc\n")
      await repo.git(["add", "prod.env"])
      await repo.git(["commit", "--quiet", "-m", "settings", "--", "prod.env"])
      // A file the change uses is no file to leave out; without that use it is, and is still weighed.
      await put(LOGIN, "export const login = 1\n")
      await put("src/total.mjs", 'import { login } from "./auth/login.mjs"\n')
      const refused = await leave(LOGIN, "local helper")
      expect(JSON.stringify(refused.json)).toContain("src/total.mjs uses it")
      await rm(join(repo.repo, "src/total.mjs"))
      await leave(LOGIN, "local helper")
      await leave("draft.txt", "the person's own")
    },
  })
  expect(phases).toContain("verify")
  const [handed] = steps.flatMap(
    ({ result }) => (result.json.start ?? []) as { brief_file: string }[],
  )
  const brief = await Bun.file(handed?.brief_file ?? "").text()
  expect(brief).toContain(`${LOGIN} (local helper)`)
  expect(brief).toContain("whether the change works without them")
  const say = steps.find(({ result }) => result.json.kind === "ready")?.result.json.say
  expect(say).toContain("a secret's: .env.production.")
  expect(say).toContain("draft.txt (the person's own)")
  const ranWith = `Checks ran with .env.production, clone/, draft.txt and 1 more, which are not in this change`
  expect(say).toContain(ranWith)
  expect(say).toContain("hold prod.env")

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
  expect(shown.files.map(({ path }) => path).sort()).toEqual(["prod.env", BUILT, BUILT_TEST])

  const chat = await agentChat(repo.root, repo.repo, ["passt so", "mach den PR auf"], {
    PATH: String(repo.env.PATH),
    QUALITYLAYER_TASK: taskSlug,
  })
  const approved = JSON.stringify(
    unwrap(await gateCmd(chat, ["decide", "approve", "--asked", "passt so"])),
  )
  for (const word of ["came after the review", "notes.txt", ".env.local", BUILT, "prod.env"])
    expect(approved).toContain(word)
  // `done` once more is no way past it: it names what the approval does not cover.
  const again = await repo.run(["done", "--task", taskSlug], { env })
  expect(again.json.say).toContain(`Changed after the review, and not approved as now: ${BUILT}`)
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
  expect(sent.tell_them).toContain("hold prod.env")

  const pushed = await repo.git(["diff", "--name-only", "main", "origin/feature/version"])
  expect(pushed.split("\n").sort()).toEqual(["prod.env", BUILT, BUILT_TEST])
  const beside = await repo.git(["status", "--porcelain", "--", ".", ":!docs"])
  expect(beside.split("\n").sort()).toEqual([
    "?? .env.local",
    "?? clone/",
    "?? draft.txt",
    "?? src/auth/",
    "A  .env.production",
    "A  notes.txt",
  ])
  // The result's file speaks of the same change, and what was proven stays proven.
  const result = await Bun.file(join(taskFolder(repo.repo, taskSlug), "03-verify.md")).text()
  expect(result).not.toContain("not shown")
  expect(result).toContain(ranWith)
})
