import { afterEach, expect, test } from "bun:test"
import { copyFile } from "node:fs/promises"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { BINARY, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let server: Cockpit | null = null
let agent: ReturnType<typeof Bun.spawn> | null = null
afterEach(async () => {
  agent?.kill()
  if (agent) await agent.exited
  agent = null
  await server?.kill()
  server = null
  repo?.cleanup()
})
test("an open App detects a dead fixture process without a new hook or manual reload", async () => {
  repo = await tmpRepo()
  const trace = await runAgent(repo, "detect a quiet process death", {
    build: true,
    stopAt: "implement",
  })
  const session = "shell-death-fixture"
  const payload = {
    hook_event_name: "UserPromptSubmit",
    session_id: session,
    turn_id: "death",
    cwd: repo.repo,
  }
  const script = join(repo.root, "fixture-agent.ts")
  const native = join(repo.root, process.platform === "win32" ? "codex.exe" : "codex")
  await copyFile(process.execPath, native)
  await Bun.write(
    script,
    `const entry=Bun.spawn(${JSON.stringify([BINARY, "build", "start", "--task", trace.taskSlug])},{env:process.env,stdout:'ignore',stderr:'ignore'});await entry.exited;const p=Bun.spawn(${JSON.stringify([BINARY, "hook", "live"])},{env:process.env,stdin:new Blob([${JSON.stringify(JSON.stringify(payload))}]),stdout:'ignore',stderr:'ignore'});await p.exited;console.log('ready');setInterval(()=>{},1000)`,
  )
  agent = Bun.spawn([native, script], {
    cwd: repo.repo,
    env: { ...repo.env, CODEX_THREAD_ID: session, QUALITYLAYER_TASK: trace.taskSlug },
    stdout: "pipe",
    stderr: "pipe",
  })
  const reader = (agent.stdout as ReadableStream<Uint8Array>).getReader()
  await reader.read()
  reader.releaseLock()
  server = await startCockpit(repo)
  const rows = (await server.json("/api/tasks")).tasks as { id: string }[]
  const id = rows[0]?.id ?? ""
  const chrome = findChrome()
  expect(chrome).not.toBeNull()
  const browser = await launchChrome(present(chrome, "a Chrome install"), {
    window: { width: 1280, height: 900 },
  })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}`,
    )
    await page.waitFor(
      "[...document.querySelectorAll('[data-testid=status-pill], [data-testid=interaction-agent-chip]')].some(el=>el.dataset.state==='working')",
    )
    // Let the initial file events settle; the death itself writes no hook or task file.
    await Bun.sleep(4000)
    const killedAt = Date.now()
    agent.kill()
    await agent.exited
    agent = null
    // The selected task refreshes every30s without an SSE write; the approved detection bound is one minute.
    await page.waitFor(
      "[...document.querySelectorAll('[data-testid=status-pill], [data-testid=interaction-agent-chip]')].some(el=>el.dataset.state==='stopped')",
      60000,
    )
    expect(Date.now() - killedAt).toBeLessThanOrEqual(60000)
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
  }
})
