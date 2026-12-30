// The way of every task, walked through the built binary as an agent and the person take it: `task
// start` with the one text, the agreement written, `gate open plan`, the approval, the build, `done`
// until nothing is missing, the approval, the approved commit pushed.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { chmod, mkdir, readdir, rename, symlink } from "node:fs/promises"
import { delimiter, dirname, join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { shipCmd } from "../../src/cli/commands/ship.ts"
import { scannerPath } from "../../src/core/code-quality/scanners/setup.ts"
import { type Result, realCtx } from "../../src/ctx.ts"
import { agentChat, SESSION } from "../helpers/agentChat.ts"
import { approveInCockpit } from "../helpers/cockpit.ts"
import { type FakeGh, installFakeGh } from "../helpers/fakeGh.ts"
import { BINARY, type RunResult, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(240_000)

let repo: TmpRepo
let gh: FakeGh
let slug = ""
let dir = ""
/** The replies of the walk, each looked at by the test it belongs to. */
const said: Record<string, RunResult> = {}

/** Two pixels each way. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNgZGIGIgYIBQAArgAZhy4cnQAAAABJRU5ErkJggg=="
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

let brief = ""
let recorded = ""
const started = (reply: RunResult | undefined) =>
  (reply?.json.start ?? []) as { name: string; brief_file: string }[]

/** A fresh reviewer: it hands in its answer with the command its brief gives, as written there. */
async function reviewer(reply: RunResult, answer: string): Promise<void> {
  const text = await Bun.file(started(reply)[0]?.brief_file ?? "").text()
  const [command = "", first = ""] = /```sh\n([\s\S]*?)\n```/.exec(text)?.[1]?.split("\n") ?? []
  expect(first).not.toBe("")
  const shell = Bun.spawn(["sh", "-c", `${command}\n${answer}\nQL_ANSWER`], {
    cwd: repo.repo,
    env: repo.env,
    stdout: "pipe",
  })
  expect(await new Response(shell.stdout).text()).toContain("Recorded.")
}

/** A secret the program printed and the reviewer quoted. The scanner reports it as Betterleaks does. */
const SECRET = "ql_live_4f9c"
async function installSecretScanner(): Promise<void> {
  const home = join(repo.home, ".qualitylayer")
  const path = scannerPath(realCtx({ env: { QUALITYLAYER_HOME: home } }), "betterleaks")
  if (path === null) throw new Error("no secret scanner for this platform")
  await mkdir(dirname(path), { recursive: true })
  await Bun.write(
    path,
    `#!/bin/sh
rows=""
for file in "$@"; do
  case "$file" in ./*) for line in $(grep -n '${SECRET}' "$file" | cut -d: -f1); do
    rows="$rows,{\\"ruleId\\":\\"key\\",\\"message\\":{\\"text\\":\\"a key\\"},\\"locations\\":[{\\"physicalLocation\\":{\\"artifactLocation\\":{\\"uri\\":\\"$file\\"},\\"region\\":{\\"startLine\\":$line}}}]}"
  done ;; esac
done
echo "{\\"version\\":\\"2.1.0\\",\\"runs\\":[{\\"tool\\":{\\"driver\\":{\\"name\\":\\"betterleaks\\"}},\\"results\\":[$(echo "$rows" | sed 's/^,//')]}]}"
`,
  )
  await chmod(path, 0o755)
}

let kept = ""
let quickRuns = 0
/** What the person's words in the chat did: the approval, then the pull request. */
const words: Result<unknown>[] = []

beforeAll(async () => {
  repo = await tmpRepo()
  const origin = join(repo.root, "origin.git")
  await repo.git(["init", "--quiet", "--bare", origin], repo.root)
  // The repository is GitHub's as far as Git and the scripted gh say; its ssh ends in that folder.
  await repo.git(["remote", "add", "origin", "git@github.com:acme/web.git"])
  const ssh = join(repo.root, "ssh")
  await Bun.write(ssh, `#!/bin/sh\nfor last; do :; done\nexec "\${last%% *}" '${origin}'\n`)
  await chmod(ssh, 0o755)
  await repo.git(["config", "core.sshCommand", ssh])
  gh = installFakeGh(repo.root)
  repo.env.PATH = `${gh.bin}${delimiter}${repo.env.PATH}`
  repo.env.CLAUDE_CODE_SESSION_ID = SESSION
  await installSecretScanner()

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
  // What real repositories hold beside files: a link to a folder, one to nothing, a submodule not fetched.
  await symlink("scripts", join(repo.repo, "tools"))
  await symlink("not-here", join(repo.repo, "dangling"))
  await repo.git(["add", "--all"])
  const commit = (await repo.git(["rev-parse", "HEAD"])).trim()
  await repo.git(["update-index", "--add", "--cacheinfo", `160000,${commit},vendor`])
  await mkdir(join(repo.repo, "vendor"))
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

  // A picture from before the first edit shows the old state, whatever point it is handed in for.
  const picture = join(repo.root, "before.png")
  await Bun.write(picture, Buffer.from(PNG, "base64"))
  said.before = await repo.run(["evidence", "add", picture, "--point", "2"])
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
    `console.log('1.0.0\\n${SECRET}')`,
  ])
  recorded = await Bun.file(join(dir, String(said.proof.json.file))).text()
  // From here on the person has every change read.
  await Bun.write(
    join(repo.home, ".qualitylayer", "config.json"),
    JSON.stringify({ independentReview: { enabled: true, mode: "always" } }),
  )
  // The first look finds a bug and rules on both points; its fix is looked at again, and nothing else.
  said.first = await repo.run(["done", "--leave", "point:2", "--why", "The README is generated."])
  await reviewer(
    said.first,
    `1. **pass**: it printed 1.0.0\n2 fail - the README does not name the flag\n\n## Bugs\n- bug src/version.ts:1 the version is typed in\n  next to ${SECRET}`,
  )
  said.found = await repo.run(["done"])
  await Bun.write(
    join(repo.repo, "src", "version.ts"),
    'import { version } from "../package.json"\nexport { version }\n',
  )
  said.again = await repo.run(["done"])
  brief = await Bun.file(started(said.again)[0]?.brief_file ?? "").text()
  // An answer that rules on nothing is no pass: it comes back to be read, and what is handed in counts.
  await reviewer(said.again, "The version comes from package.json now, that is better.")
  said.unread = await repo.run(["done"])
  await reviewer(said.again, "bugs: none\nnote The version comes from package.json now.")
  said.ready = await repo.run(["done"])
  // The person answers in the agent's own chat, in their words: the change, then its pull request.
  const chat = await agentChat(repo.root, repo.repo, ["ja, passt so", "mach den PR auf"], {
    PATH: String(repo.env.PATH),
    QUALITYLAYER_TASK: slug,
  })
  words.push(await gateCmd(chat, ["decide", "approve", "--asked", "ja, passt so"]))
  // The agent brings a description of its own; the recorded picture goes out with it all the same.
  const own = join(repo.root, "description.md")
  await Bun.write(own, "The tool says which version it is.\n")
  words.push(await shipCmd(chat, ["create", "--asked", "mach den PR auf", "--body-file", own]))
}, 480_000)

afterAll(() => repo?.cleanup())

test("a task goes from the request to its pushed commit with three commands and two approvals", async () => {
  expect(said.start?.json).toMatchObject({ ok: true, phase: "task" })
  expect(String(said.start?.json.instructions)).toContain("qualitylayer done")
  // Nothing is built or checked before the person approved.
  expect(said.early?.json.ok).toBe(false)
  expect(said.open?.json.ok).toBe(true)
  expect(said.approved?.json).toMatchObject({ decision: "approved", then_do: "qualitylayer done" })
  expect(said.ready?.json).toMatchObject({ ok: true, kind: "ready" })
  expect(words).toMatchObject([
    { ok: true, data: { decision: "approved" } },
    { ok: true, data: { done: ["commit", "push", "create"] } },
  ])
  expect(await Bun.file(join(dir, "01-plan.md")).text()).toContain("stage: shipped")
  // No page was drawn: the request shows the picture the result file does, from a branch of its own.
  const body = await Bun.file(join(gh.state, "body.md")).text()
  expect(body).toStartWith("The tool says which version it is.\n\n![Before](")
  const [, commit, path] =
    /!\[Before\]\(https:\/\/github\.com\/acme\/web\/blob\/(\w+)\/(\S+)\?raw=true\)\\\n\*Before\*/.exec(
      body,
    ) ?? []
  const branches = await repo.git(["ls-remote", "--heads", "origin", "pr-assets/*"])
  expect(branches).toContain(String(commit))
  expect(await repo.git(["ls-tree", "-r", "--name-only", String(commit)])).toBe(String(path))
})

test("`done` names what is missing, and nothing counts that was not run or shown", async () => {
  // The first check was over when \`done\` was killed: its result is kept, and it ran once on that code.
  expect(kept).toContain(QUICK)
  expect(quickRuns).toBe(1)
  expect(missingIds(said.missing)).toEqual([`check:${SLOW}`, "point:1", "point:2"])
  expect(said.before?.json).toMatchObject({ ok: true, note: expect.stringContaining("proves no") })
  expect(said.proof?.json.passed).toBe(true)
})

test("the approved commit holds what a shell made, nothing of the person's, and no record keeps a secret", async () => {
  const committed = await repo.git([
    "log",
    "--name-only",
    "--format=",
    "main..origin/feature/version",
  ])
  expect(committed).toContain("src/version.ts")
  expect(committed).not.toContain("notes.txt")
  expect(await repo.git(["status", "--porcelain", "--", "notes.txt"])).toContain("notes.txt")
  // The task's folder stays the person's to commit: what the proof and the reviewer wrote there is clean.
  expect(committed).not.toContain("docs/plans")
  expect(recorded).toContain(SECRET)
  const records = join(dir, "records")
  const texts = await Promise.all(
    (await readdir(records)).map((name) => Bun.file(join(records, name)).text()),
  )
  expect(texts.join("\n")).toContain("the README does not name the flag")
  expect(texts.join("\n")).not.toContain(SECRET)
})

test("a fresh reviewer reads the whole change once, then only what failed and what was fixed", () => {
  expect(said.first?.json).toMatchObject({
    kind: "review",
    start: [{ name: "Independent review" }],
  })
  // A point left with a reason stays left; the bug has to be fixed.
  expect(missingIds(said.found)).toEqual([expect.stringMatching(/^finding:/)])
  expect(said.again?.json).toMatchObject({
    kind: "review",
    start: [{ name: "Independent review" }],
  })
  expect(brief).toContain("This is a second look")
  // The words around the secret are gone, and the bug still has to be fixed where it was seen.
  expect(brief).toContain("src/version.ts:1 The reviewer quoted a secret here")
  expect(brief).not.toContain(SECRET)
  expect(brief).not.toContain("Rule on these points")
  expect(missingIds(said.unread)).toEqual([expect.stringMatching(/^review:/)])
})
