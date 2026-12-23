import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const url = (path: string) => JSON.stringify(new URL(`../../src/${path}`, import.meta.url).href)
/** The real hook command with a stand-in code check that records its calls and always has findings. */
const script = `import {mock} from 'bun:test';import {appendFileSync} from 'node:fs';
  const note=(kind)=>async(_ctx,payload)=>{appendFileSync(process.env.QL_TEST_EVENTS,JSON.stringify({kind,event:payload.hook_event_name})+'\\n');return kind==='stop'?'CODE_HEALTH':undefined};
  mock.module(${url("core/code-quality/hook.ts")},()=>({recordQualityEdit:note('edit'),recordQualityBase:note('base'),qualityTurnContinuation:note('stop')}));
  const {hookCmd}=await import(${url("cli/commands/hook.ts")});const{realCtx}=await import(${url("ctx.ts")});await hookCmd(realCtx(),JSON.parse(process.env.QL_TEST_ARGS));`

async function hook(options: {
  args: string[]
  payload: object
  cwd: string
  env: TmpRepo["env"]
  events: string
}): Promise<unknown> {
  const child = Bun.spawn([process.execPath, "-e", script], {
    cwd: options.cwd,
    env: {
      ...options.env,
      QL_TEST_EVENTS: options.events,
      QL_TEST_ARGS: JSON.stringify(options.args),
    },
    stdin: new Blob([JSON.stringify({ cwd: options.cwd, ...options.payload })]),
    stdout: "pipe",
    stderr: "pipe",
  })
  const [out, error, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect({ error, exit }).toEqual({ error: "", exit: 0 })
  return out.trim() === "" ? "" : JSON.parse(out)
}

test("a turn end continues the agent in its own shape and tells the person nothing", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-hook-quality-"))
  await mkdir(join(root, "ql"))
  await writeFile(join(root, "ql/retention.json"), JSON.stringify({ startedAt: Date.now() }))
  const events = join(root, "events.jsonl")
  const run = (args: string[], payload: object, agent: string) =>
    hook({
      args,
      payload: { session_id: "standalone", ...payload },
      cwd: root,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: root,
        USERPROFILE: root,
        QUALITYLAYER_HOME: join(root, "ql"),
        QUALITYLAYER_AGENT: agent,
      },
      events,
    })
  try {
    const block = { decision: "block", reason: "CODE_HEALTH" }
    for (const agent of ["claude-code", "codex"])
      for (const event of ["Stop", "SubagentStop"])
        expect(await run(["live"], { hook_event_name: event }, agent)).toEqual(block)
    expect(await run(["live", "Stop", "--agent", "antigravity"], {}, "antigravity")).toEqual({
      decision: "continue",
      reason: "CODE_HEALTH",
    })
    for (const agent of ["pi", "opencode"]) {
      expect(await run(["stop"], { hook_event_name: "Stop" }, agent)).toEqual(block)
      // Their helpers' stop takes no continuation: it says nothing, and Verify checks the change.
      expect(await run(["live"], { hook_event_name: "SubagentStop" }, agent)).toBe("")
    }
    const interrupted = { hook_event_name: "Stop", reason: "interrupted" }
    expect(await run(["live"], interrupted, "claude-code")).toBe("")

    const edit = { tool_name: "Edit", tool_input: { file_path: "src/app.ts" } }
    expect(await run(["live"], { hook_event_name: "PreToolUse", ...edit }, "claude-code")).toBe("")
    expect(await run(["activity"], { hook_event_name: "PostToolUse", ...edit }, "codex")).toBe("")
    const prompt = { hook_event_name: "UserPromptSubmit", prompt: "hello" }
    expect(await run(["prompt"], prompt, "claude-code")).toBe("")
    const seen = (await readFile(events, "utf8")).trim().split("\n")
    expect(seen.map((line) => JSON.parse(line).kind)).toEqual([
      ...Array(7).fill("stop"),
      "base",
      "edit",
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("with an open workflow question the continuation still reaches the agent, and only the agent", async () => {
  const repo = await tmpRepo()
  const session = "quality-workflow-owner"
  repo.env.CLAUDE_CODE_SESSION_ID = session
  repo.env.QUALITYLAYER_AGENT = "claude-code"
  try {
    await repo.run(["task", "start", "Source hook workflow coexistence"])
    await repo.run([
      "question",
      "ask",
      "--batch",
      JSON.stringify({
        id: "quality-batch",
        questions: [
          { id: "q1", question: "Keep it?", choices: ["Yes", "No"], recommended: 0, points: [1] },
        ],
      }),
    ])
    const reply = await hook({
      args: ["live"],
      payload: { session_id: session, hook_event_name: "Stop" },
      cwd: repo.repo,
      env: repo.env,
      events: join(repo.root, "events.jsonl"),
    })
    expect(reply).toEqual({ decision: "block", reason: "CODE_HEALTH" })
  } finally {
    repo.cleanup()
  }
})
