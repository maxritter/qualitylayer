// The way of every task, walked through the built binary as an agent and the person take it: `task
// start` with the one text, the agreement written, `gate open plan`, the approval, the build, `done`
// until nothing is missing, the approval, the approved commit pushed.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { mkdir, rename } from "node:fs/promises"
import { join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { shipCmd } from "../../src/cli/commands/ship.ts"
import type { Result } from "../../src/ctx.ts"
import { agentChat, SESSION } from "../helpers/agentChat.ts"
import { approveInCockpit } from "../helpers/cockpit.ts"
import { BINARY, type RunResult, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(240_000)

let repo: TmpRepo
let slug = ""
let dir = ""
/** The replies of the walk, each looked at by the test it belongs to. */
const said: Record<string, RunResult> = {}

const QUICK = "bun scripts/quick.ts"
const SLOW = "bun scripts/slow.ts"
const missingIds = (reply: RunResult | undefined) =>
  ((reply?.json.missing ?? []) as { id: string }[]).map(({ id }) => id)

const AGREEMENT = `The CLI prints its version, so people can name the build they report.

## Done means

1. \`cli --version\` prints the version from package.json.
2. The README names the flag.

## Out

Nothing else about the CLI changes.
`

/** The agreement in the file \`task start\` made: its own sections and the checks' line stay below. */
async function agree(): Promise<void> {
  const path = join(dir, "01-plan.md")
  const text = await Bun.file(path).text()
  await Bun.write(
    path,
    text
      .replace(/^## Summary\n[\s\S]*?(?=^## Decisions$)/m, `## Summary\n\n${AGREEMENT}\n`)
      .replace(/^\*\*Project checks:\*\*.*$/m, `**Project checks:** \`${QUICK}\` · \`${SLOW}\``),
  )
}

/** \`done\` started and killed once its first check is over, as an agent's time limit does. */
async function killedDone(): Promise<string> {
  const records = join(
    repo.home,
    ".qualitylayer",
    "projects",
    readdirSync(join(repo.home, ".qualitylayer", "projects")).find((name) =>
      existsSync(join(repo.home, ".qualitylayer", "projects", name, "tasks", slug)),
    ) ?? "",
    "tasks",
    slug,
    "checks.json",
  )
  const running = Bun.spawn([BINARY, "done", "--json"], {
    cwd: repo.repo,
    env: repo.env,
    stdout: "ignore",
    stderr: "ignore",
  })
  while (!existsSync(records) || !readFileSync(records, "utf8").includes(QUICK)) await Bun.sleep(50)
  running.kill(9)
  await running.exited
  return readFileSync(records, "utf8")
}

let kept = ""
let quickRuns = 0
/** What the person's words in the chat did: the approval, then the pull request. */
const words: Result<unknown>[] = []

beforeAll(async () => {
  repo = await tmpRepo()
  const origin = join(repo.root, "origin.git")
  await repo.git(["init", "--quiet", "--bare", origin], repo.root)
  await repo.git(["remote", "add", "origin", origin])
  repo.env.CLAUDE_CODE_SESSION_ID = SESSION

  const ran = join(repo.root, "quick-ran")
  await mkdir(join(repo.repo, "scripts"), { recursive: true })
  await Bun.write(
    join(repo.repo, "scripts", "quick.ts"),
    `import { appendFileSync } from "node:fs"\nappendFileSync(${JSON.stringify(ran)}, "x")\n`,
  )
  await Bun.write(
    join(repo.repo, "scripts", "slow.ts"),
    `import { existsSync } from "node:fs"\nwhile (!existsSync(${JSON.stringify(join(repo.root, "go"))})) await Bun.sleep(50)\nif (!existsSync("src/version.ts")) process.exit(1)\n`,
  )
  await Bun.write(join(repo.repo, "notes.txt"), "committed\n")
  await repo.git(["add", "--all"])
  await repo.git(["commit", "--quiet", "-m", "start"])
  await repo.git(["switch", "--quiet", "-c", "feature/version"])
  // The person's own unfinished note, there before the task: it is never part of the change.
  await Bun.write(join(repo.repo, "notes.txt"), "the person's own\n")

  said.start = await repo.run(["task", "start", "add a --version flag", "--app"])
  slug = String(said.start.json.task)
  dir = join(repo.repo, "docs", "plans", slug)
  said.early = await repo.run(["done"])
  await agree()
  said.open = await repo.run(["gate", "open", "plan"])
  await approveInCockpit(repo, { slug })
  said.approved = await repo.run(["gate", "wait"])

  // The build: files a shell makes, which no edit tool ever names.
  await mkdir(join(repo.repo, "src"), { recursive: true })
  await Bun.write(join(repo.repo, "src", "wrong.ts"), "export const version = '1'\n")
  kept = await killedDone()
  await Bun.write(join(repo.root, "go"), "")
  said.missing = await repo.run(["done"])
  quickRuns = (await Bun.file(ran).text()).length
  await rename(join(repo.repo, "src", "wrong.ts"), join(repo.repo, "src", "version.ts"))
  said.proof = await repo.run([
    "evidence",
    "add",
    "--point",
    "1",
    "--",
    "bun",
    "-e",
    "console.log('1.0.0')",
  ])
  said.left = await repo.run(["done", "--leave", "point:2", "--why", "The README is generated."])
  // The person answers in the agent's own chat, in their words: the change, then its pull request.
  const chat = await agentChat(repo.root, repo.repo, ["ja, passt so", "mach den PR auf"], {
    PATH: String(repo.env.PATH),
    QUALITYLAYER_TASK: slug,
  })
  words.push(await gateCmd(chat, ["decide", "approve", "--asked", "ja, passt so"]))
  words.push(await shipCmd(chat, ["create", "--asked", "mach den PR auf"]))
}, 480_000)

afterAll(() => repo?.cleanup())

test("a task goes from the request to its pushed commit with three commands and two approvals", async () => {
  expect(said.start?.json).toMatchObject({ ok: true, phase: "task" })
  expect(String(said.start?.json.instructions)).toContain("qualitylayer done")
  // Nothing is built or checked before the person approved.
  expect(said.early?.json.ok).toBe(false)
  expect(said.open?.json.ok).toBe(true)
  expect(said.approved?.json).toMatchObject({ decision: "approved", then_do: "qualitylayer done" })
  expect(said.left?.json).toMatchObject({ ok: true, kind: "ready" })
  expect(words).toMatchObject([
    { ok: true, data: { decision: "approved" } },
    { ok: true, data: { done: ["commit", "push"] } },
  ])
  expect(await Bun.file(join(dir, "01-plan.md")).text()).toContain("stage: shipped")
})

test("`done` names what is missing, and nothing counts that was not run or shown", async () => {
  // The first check was over when \`done\` was killed: its result is kept, and it ran once on that code.
  expect(kept).toContain(QUICK)
  expect(quickRuns).toBe(1)
  expect(missingIds(said.missing)).toEqual([`check:${SLOW}`, "point:1", "point:2"])
  expect(said.proof?.json.ok).toBe(true)
})

test("the approved commit holds what a shell made and nothing the person had lying there", async () => {
  const committed = await repo.git([
    "log",
    "--name-only",
    "--format=",
    "main..origin/feature/version",
  ])
  expect(committed).toContain("src/version.ts")
  expect(committed).not.toContain("notes.txt")
  expect(await repo.git(["status", "--porcelain", "--", "notes.txt"])).toContain("notes.txt")
})
