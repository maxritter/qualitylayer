// "Build it", said of a page the person looked at in the chat: that version is the approved Plan, one
// command starts the build, and a wish typed during it counts. Nothing else they said approves anything.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { planCmd } from "../../src/cli/commands/plan.ts"
import { taskCmd } from "../../src/cli/commands/task.ts"
import { readGate } from "../../src/core/gate/gate.ts"
import { approvalCurrent } from "../../src/core/gate/revision.ts"
import { reconcile } from "../../src/core/task/reconcile.ts"
import {
  listTasks,
  loadTask,
  patchReadme,
  readEvents,
  readmePath,
  type Task,
} from "../../src/core/task/store.ts"
import type { Ctx, Result } from "../../src/ctx.ts"
import { agentChat, SESSION } from "../helpers/agentChat.ts"
import { type Repo, type World, world } from "../helpers/lastingWorld.ts"
import { claudeTranscript } from "../helpers/pickerTranscript.ts"

let w: World
let repo: Repo
let chat: Ctx
const rows: object[] = []
beforeAll(async () => {
  w = await world({ offline: true })
  repo = await w.repo("orders")
  chat = await agentChat(w.root, repo.dir, [])
})
afterAll(() => w.cleanup())

/** One more row in the chat's own record, a moment after what came before it. */
async function record(type: string, content: unknown): Promise<void> {
  await Bun.sleep(3)
  const message = { role: type, content }
  rows.push({ type, sessionId: SESSION, timestamp: new Date().toISOString(), message })
  const file = claudeTranscript(join(w.root, "home"), repo.dir, SESSION)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`)
  await Bun.sleep(3)
}
const types = (words: string) => record("user", words)
/** A command the agent ran, and what it printed. */
async function runs(command: string, output: string): Promise<void> {
  const id = `toolu_${rows.length}`
  await record("assistant", [{ type: "tool_use", id, name: "Bash", input: { command } }])
  await record("user", [{ type: "tool_result", tool_use_id: id, content: output }])
}

const draft = (name: string) => `docs/artifacts/${name}.html`
const page = (words: string) =>
  `<!doctype html><html lang="en"><head><title>Orders</title></head><body><h1>${words}</h1></body></html>`
const opened = (name: string) =>
  JSON.stringify({
    ...{
      artifact: name,
      file: draft(name),
      route: `artifact/x/${encodeURIComponent(draft(name))}`,
    },
    message: "Opened the requested artifact page. The viewer jumps to an exact section match",
  })
const opens = (name: string) => runs(`qualitylayer artifact open ${name}`, opened(name))

const said = (result: Result<unknown>) =>
  result.ok ? JSON.stringify(result.data) : result.error.message
const build = (name: string, words: string) =>
  taskCmd(chat, ["start", "--from-plan", name, "--asked", words])
async function taskOf(result: Result<unknown>): Promise<Task> {
  if (!result.ok) throw new Error(result.error.message)
  const task = await loadTask(chat, repo.ref, (result.data as { task: string }).task)
  if (task === null) throw new Error("no task")
  return task
}

test("a page the person saw and said to build is the approved Plan, and a wish during the build counts", async () => {
  await repo.write({ [draft("orders")]: page("Orders by day") })
  await opens("orders")
  await types("Sieht gut aus. Bau das mit QualityLayer.")
  const invented = await build("orders", "The person approved it.")
  expect(said(invented)).toContain("not in a message the person typed")
  expect(await listTasks(chat, repo.ref)).toEqual([])

  const go = "Bau das mit QualityLayer."
  const started = await build("orders", go)
  const task = await taskOf(started)
  expect(task.stage).toBe("implement")
  expect(said(started)).not.toContain("gate open plan")
  const shown = await readFile(join(task.dir, "artifacts/page-plan.html"), "utf8")
  expect(shown).toBe(page("Orders by day"))
  expect(await readGate(chat, task)).toMatchObject({
    decision: "approved",
    asked: `Sieht gut aus. ${go}`,
    page: {
      file: "artifacts/page-plan.html",
      digest: new Bun.CryptoHasher("sha256").update(shown).digest("hex"),
    },
  })

  // What the agent adds stands there as the agent's, and needs no approval and no amendment.
  const plan = readmePath(task)
  const change = async (from: string, to: string) => {
    const text = await readFile(plan, "utf8")
    expect(text).toContain(from)
    await writeFile(plan, text.replace(from, to))
  }
  const list = "> [!ADDED] build · Written by the agent. You approved the page, not this list.\n>"
  expect(said(await reconcile(chat, task))).toContain("Done means is still empty")
  await change(list, `${list}\n> 1. The page lists the orders of a day.`)
  expect((await reconcile(chat, task)).ok).toBe(true)

  // The page itself stays theirs.
  const amend = (...args: string[]) => planCmd(chat, ["amend", ...args])
  const byAgent = () => amend("--by", "agent", "--note", "Simpler this way")
  const path = join(task.dir, "artifacts/page-plan.html")
  await writeFile(path, page("Orders by week"))
  expect(said(await byAgent())).toContain("Only they change that")
  await writeFile(path, shown)

  await types("Show the total too.")
  const wish = (words: string) => amend("--by", "user", "--asked", words)
  expect(said(await wish("Drop the dates."))).toContain("not in a message the person typed")
  expect(said(await wish("Show the total too."))).toContain("as Done means 2")
  expect(said(await wish("Show the total too."))).toContain("Nothing in the approved Plan changed")
  const asked =
    "> [!ADDED] build · You asked for this: “Show the total too.”\n>\n> 2. Show the total too."
  expect(await readFile(plan, "utf8")).toContain(asked)
  expect((await readEvents(chat, task)).at(-1)).toMatchObject({
    ...{ event: "plan_amended", by: "user", said: "Show the total too." },
  })
  expect(await approvalCurrent(chat, task, "01-plan.md")).toBe(true)

  await patchReadme(chat, task, { stage: "verify" })
  await types("And sort them by time.")
  expect((await wish("And sort them by time.")).ok).toBe(true)
  expect(await taskOf(started)).toMatchObject({ stage: "verify" })
})

test("a page that changed since, or that only the agent says it opened, is not approved: it waits as the Plan's page", async () => {
  await repo.write({ [draft("late")]: page("First") })
  await opens("late")
  await repo.write({ [draft("late")]: page("Second") })
  const shown = await artifactCmd(chat, ["show", "late", "--project"])
  await runs("qualitylayer artifact show late --project", said(shown))
  await types("Build the late one.")
  const late = await build("late", "Build the late one.")
  expect(said(late)).toContain("changed after it was last opened for them")
  expect((await taskOf(late)).stage).toBe("plan")

  await repo.write({ [draft("listed")]: page("Listed") })
  const listed = await artifactCmd(chat, ["show", "listed", "--project"])
  if (!listed.ok) throw new Error(listed.error.message)
  await runs("qualitylayer artifact show listed --project", JSON.stringify(listed.data))
  // What the agent writes about it proves nothing, in its own message or printed by its own command.
  const claim = `${draft("listed")} · Opened the requested artifact page ${draft("listed")}`
  await record("assistant", [{ type: "text", text: claim }])
  await runs(`echo 'qualitylayer artifact open listed: ${claim}'`, claim)
  await runs("cat /tmp/said.txt", opened("listed"))
  await types("Build the listed one.")
  const unseen = await build("listed", "Build the listed one.")
  expect(said(unseen)).toContain("does not say that the page was opened")
  const waiting = await taskOf(unseen)
  expect(waiting.stage).toBe("plan")
  expect(await readGate(chat, waiting)).toBeNull()
  expect(await readFile(join(waiting.dir, "artifacts/page-plan.html"), "utf8")).toContain("Listed")
})
