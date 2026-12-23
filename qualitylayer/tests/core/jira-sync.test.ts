// Jira sync without a credential of QualityLayer's own: the agent posts, or a fake `acli`/`jira` that
// takes the real commands and answers as they do. Nothing reaches the network or the real HOME.

import { afterAll, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  buildJiraSyncPayload,
  postJiraSync,
  readJiraLocalConfig,
} from "../../src/core/integrations/jira-sync.ts"
import { projectRuntimeDir } from "../../src/core/paths.ts"
import { appendEvent, createTask } from "../../src/core/task/store.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { memCtx } from "../helpers/memCtx.ts"

const URL_ = "https://acme.atlassian.net/browse/PAY-412"
const TICKET = { key: "PAY-412", url: URL_, host: "acme.atlassian.net" }
const SECRET = "secret-token-9f3a"

const bin = mkdtempSync(join(tmpdir(), "ql-jira-bin-"))
const calls = join(bin, "calls.log")
const signedOut = join(bin, "signed-out")
afterAll(() => rmSync(bin, { recursive: true, force: true }))

const record = (program: string) => `const fs = require("node:fs")
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify([${JSON.stringify(program)}, ...args]) + "\\n")
if (fs.existsSync(${JSON.stringify(signedOut)})) {
  process.stderr.write("unauthorized: use 'auth login' to authenticate\\n")
  process.exit(1)
}
const issue = JSON.stringify({ key: "PAY-412", fields: { summary: "Rotate certificates", description: "Staging expires Friday." } })
const is = (...words) => words.every((word, at) => args[at] === word)
`
fakeExecutable(
  bin,
  "acli",
  `${record("acli")}
if (is("jira", "workitem", "view", "PAY-412", "--json")) process.stdout.write(issue)
else if (is("jira", "workitem", "comment", "create", "--key", "PAY-412", "--body")) process.stdout.write("Comment added to PAY-412\\n")
else process.exit(1)
`,
)
fakeExecutable(
  bin,
  "jira",
  `${record("jira")}
if (is("issue", "view", "PAY-412", "--raw")) process.stdout.write(issue)
else if (is("issue", "comment", "add", "PAY-412")) process.stdout.write("Comment added to issue PAY-412\\n")
else process.exit(1)
`,
)

const made = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [])
const ran = () => made().map((line) => JSON.parse(line) as string[])

async function setup(config?: string) {
  rmSync(calls, { force: true })
  rmSync(signedOut, { force: true })
  const mem = memCtx({ cwd: "/repo", env: { PATH: bin } })
  const repo = { root: "/repo", id: "repo-1234567890ab", commonDir: "/repo/.git" }
  await mem.fs.mkdir("/repo/.git")
  const task = await createTask(mem.ctx, repo, "Rotate certificates", {
    title: "Rotate certificates",
    type: "feature",
    answers: "app",
  })
  const file = join(projectRuntimeDir(mem.ctx, repo.id), "jira.local.json")
  if (config !== undefined) await mem.fs.writeFile(file, config)
  return { mem, repo, task, file }
}

const local = (config: Record<string, string>) =>
  JSON.stringify({ baseUrl: "https://acme.atlassian.net/", ...config })

test("without a config the summary goes to the agent, with the plan's amendments", async () => {
  const { mem, task } = await setup()
  await appendEvent(mem.ctx, task, {
    event: "plan_amended",
    by: "user",
    note: "Added multi-turn benchmark check",
  })
  const result = await postJiraSync(mem.ctx, task, TICKET)
  if (!result.ok) throw new Error(result.error.message)
  expect(result.data.mode).toBe("agent")
  expect(result.data.markdown).toContain("PAY-412")
  expect(result.data.markdown).toContain("Added multi-turn benchmark check")
  expect(ran()).toEqual([])
})

test("what the agents noted while they worked stays out of Jira", async () => {
  const { mem, task } = await setup()
  const agreed = { event: "plan_amended", by: "user", note: "Two retries, not three" } as const
  await appendEvent(mem.ctx, task, agreed)
  await appendEvent(mem.ctx, task, {
    event: "plan_amended",
    by: "agent",
    note: "Use /private/tmp/fixture/notes from session demo-run-42",
  })
  const { markdown } = await buildJiraSyncPayload(mem.ctx, task, TICKET)
  expect(markdown).toEndWith("**Scope & Acceptance Criteria updates:**\n- Two retries, not three")
})

test("a jira.local.json holding a token is ignored: agent mode, nothing sent, nothing repeated", async () => {
  // A token file from an earlier version, and a broken one: neither is an error.
  const files = [
    local({ authMode: "pat", token: SECRET, email: "someone@acme.test", cliProgram: "acli" }),
    `{ "token": "${SECRET}", `,
  ]
  for (const content of files) {
    const { mem, repo, task, file } = await setup(content)
    // memCtx refuses network calls through ctx; the global fetch is watched too.
    const real = globalThis.fetch
    let fetched = 0
    globalThis.fetch = (async () => {
      fetched += 1
      throw new Error("no network")
    }) as unknown as typeof fetch
    try {
      const result = await postJiraSync(mem.ctx, task, TICKET)
      expect(result).toMatchObject({ ok: true, data: { mode: "agent" } })
      expect(JSON.stringify([result, await readJiraLocalConfig(mem.ctx, repo.id)])).not.toContain(
        SECRET,
      )
    } finally {
      globalThis.fetch = real
    }
    expect(fetched).toBe(0)
    expect(ran()).toEqual([])
    expect(await mem.fs.readFile(file)).toBe(content)
    const holding = [...mem.fs.files].filter(([, text]) => text.includes(SECRET))
    expect(holding.map(([path]) => path)).toEqual([file])
  }
})

test("cli mode posts through the person's acli or jira, never passing a token on", async () => {
  for (const program of ["acli", "jira"]) {
    const { mem, task } = await setup(
      local({ authMode: "cli", cliProgram: program, token: SECRET }),
    )
    const result = await postJiraSync(mem.ctx, task, TICKET)
    if (!result.ok) throw new Error(result.error.message)
    expect(result.data).toMatchObject({ mode: "direct-cli", receipt: { ticketKey: "PAY-412" } })
    expect(ran().map((args) => args[0])).toEqual([program])
    expect(ran()[0]).toContain(result.data.markdown)
    expect(made().join("\n")).not.toContain(SECRET)

    writeFileSync(signedOut, "")
    const refused = await postJiraSync(mem.ctx, task, TICKET)
    expect(refused).toMatchObject({
      ok: false,
      error: { message: `${program} failed to post comment to PAY-412.` },
    })
  }
})
