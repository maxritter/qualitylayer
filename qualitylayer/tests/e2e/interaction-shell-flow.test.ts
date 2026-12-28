import { beforeAll, test as bunTest, expect } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { copyFile } from "node:fs/promises"
import { join } from "node:path"
import { findChrome, launchChrome, type Page, skipAppTour } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { serverEvidence } from "../helpers/serverEvidence.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

// Every test has a repository, App and fixture process of its own and ends them itself, so the
// three run side by side. `repo`, `server` and `agent` stand for the ones of the test that is
// running; a test sets them through `own()`.
type Own = {
  repo?: TmpRepo
  server?: Cockpit | null
  agent?: ReturnType<typeof Bun.spawn> | null
}
const running = new AsyncLocalStorage<Own>()
const own = () => running.getStore() as Own
const repo = new Proxy({} as TmpRepo, { get: (_, key) => Reflect.get(own().repo as TmpRepo, key) })
const server = new Proxy({} as Cockpit, {
  get: (_, key) => Reflect.get(own().server as Cockpit, key),
})
const agent = new Proxy({} as ReturnType<typeof Bun.spawn>, {
  get: (_, key) => {
    const target = own().agent as ReturnType<typeof Bun.spawn>
    const value = Reflect.get(target, key)
    return typeof value === "function" ? value.bind(target) : value
  },
})
const test = (name: string, body: () => Promise<unknown>) =>
  bunTest.concurrent(name, async () => {
    const mine: Own = {}
    try {
      await running.run(mine, body)
    } finally {
      mine.agent?.kill()
      if (mine.agent) await mine.agent.exited
      await mine.server?.kill()
      mine.repo?.cleanup()
    }
  })
beforeAll(() => ensureBuilt())

// The three tests run side by side, each with a Cockpit, a browser and a scripted walk. The approval
// itself answers at once, and the ship that follows it did not finish inside the page's 60 s wait on one
// Windows nightly attempt, so Windows waits 120 s for it.
const shipped = process.platform === "win32" ? 120_000 : undefined

test("real CLI hooks retain alive ownership across server restart and expose continuation after process death", async () => {
  own().repo = await tmpRepo()
  const trace = await runAgent(repo, "verify the interaction shell", {
    build: true,
    stopAt: "implement",
  })
  const session = "shell-fixture-session"
  expect(
    (
      await repo.run(["build", "start", "--task", trace.taskSlug], {
        env: { CODEX_THREAD_ID: session },
      })
    ).json.ok,
  ).toBe(true)
  const payload = {
    hook_event_name: "SessionStart",
    session_id: session,
    turn_id: "shell-turn",
    cwd: repo.repo,
  }
  const script = join(repo.root, "fixture-agent.ts")
  const native = join(repo.root, process.platform === "win32" ? "codex.exe" : "codex")
  await copyFile(process.execPath, native)
  await Bun.write(
    script,
    `const p=Bun.spawn(${JSON.stringify([BINARY, "hook", "live"])},{env:process.env,stdin:new Blob([${JSON.stringify(JSON.stringify(payload))}]),stdout:'ignore',stderr:'inherit'});await p.exited;const claim=Bun.spawn(${JSON.stringify([BINARY, "comments", "list"])},{env:process.env,stdin:'ignore',stdout:'ignore',stderr:'inherit'});await claim.exited;console.log('ready');setInterval(()=>{},1000)`,
  )
  own().agent = Bun.spawn([native, script], {
    cwd: repo.repo,
    env: { ...repo.env, CODEX_THREAD_ID: session, QUALITYLAYER_TASK: trace.taskSlug },
    stdout: "pipe",
    stderr: "pipe",
  })
  const reader = (agent.stdout as ReadableStream<Uint8Array>).getReader()
  await reader.read()
  reader.releaseLock()
  own().server = await startCockpit(repo)
  const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
  const id = present(tasks[0], "tasks[0]").id
  const path = `/api/tasks/${encodeURIComponent(id)}/interaction/shell/status`
  const read = async () =>
    (await present(server, "server").json(path)).shell as {
      status: { state: string; resume: string | null; signals: { process: string } }
    }
  expect((await read()).status).toMatchObject({ state: "working", signals: { process: "alive" } })
  const chrome = findChrome()
  expect(chrome).not.toBeNull()
  const browser = await launchChrome(present(chrome, "a Chrome install"), {
    window: { width: 1280, height: 900 },
  })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}`,
    )
    await page.waitFor("document.querySelector('[data-testid=interaction-agent-chip]')")
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=interaction-agent-chip]').dataset.state",
      ),
    ).toBe("working")
    await page.evaluate("document.querySelector('[data-testid=interaction-agent-chip]').click()")
    await page.waitFor("document.querySelector('[data-testid=interaction-status-panel]')")
    expect(
      await page.evaluate<number>(
        "document.documentElement.scrollWidth-document.documentElement.clientWidth",
      ),
    ).toBe(0)
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
  }
  await server.kill()
  own().server = await startCockpit(repo)
  expect((await read()).status.state).toBe("working")
  agent.kill()
  await agent.exited
  own().agent = null
  expect((await read()).status).toMatchObject({ state: "stopped", signals: { process: "gone" } })
  expect((await read()).status.resume).toBe(
    `Using QualityLayer, implement the approved plan for task ${trace.taskSlug}`,
  )
  await Bun.write(
    script,
    `const p=Bun.spawn(${JSON.stringify([BINARY, "hook", "live"])},{env:process.env,stdin:new Blob([${JSON.stringify(JSON.stringify(payload))}]),stdout:'ignore',stderr:'inherit'});await p.exited;console.log('ready');setInterval(()=>{},1000)`,
  )
  own().agent = Bun.spawn([native, script], {
    cwd: repo.repo,
    env: { ...repo.env, CODEX_THREAD_ID: session, QUALITYLAYER_TASK: trace.taskSlug },
    stdout: "pipe",
    stderr: "pipe",
  })
  const again = (agent.stdout as ReadableStream<Uint8Array>).getReader()
  await again.read()
  again.releaseLock()
  expect((await read()).status).toMatchObject({ state: "working", signals: { process: "alive" } })
  expect(
    (
      await repo.run(["build", "start", "--task", trace.taskSlug], {
        env: { CODEX_THREAD_ID: "shell-resume" },
      })
    ).code,
  ).toBe(0)
})

async function reviewAction(page: Page, label: string) {
  const buttons = "[data-testid=review-approval-actions] button"
  const ready = `[...document.querySelectorAll(${JSON.stringify(buttons)})].some(button=>button.textContent.trim()===${JSON.stringify(label)} && !button.disabled && button.getBoundingClientRect().width>0)`
  await page.waitFor(ready)
  await page.evaluate(`(() => {
    document.querySelectorAll('[data-shell-review-action]').forEach(button=>button.removeAttribute('data-shell-review-action'))
    const button=[...document.querySelectorAll(${JSON.stringify(buttons)})].find(button=>button.textContent.trim()===${JSON.stringify(label)} && !button.disabled && button.getBoundingClientRect().width>0)
    button.setAttribute('data-shell-review-action','true')
  })()`)
  await page.click('[data-shell-review-action="true"]')
}

async function openReviewFromHome(page: Page, id: string) {
  await page.waitFor("document.querySelector('[data-testid=task-view]')")
  await page.evaluate("location.hash='#/';true")
  await skipAppTour(page)
  const row = `[data-testid=needs-you] [data-testid=home-task][data-task-id=${JSON.stringify(id)}]`
  await page.waitFor(`document.querySelector(${JSON.stringify(row)})`)
  expect(
    await page.evaluate<number>(
      "document.querySelectorAll('[data-testid=home] textarea, [data-testid=home] [data-testid=question-batch]').length",
    ),
  ).toBe(0)
  await page.click(row)
  await page.waitFor("document.querySelector('[data-testid=step-page][data-step=verify]')")
}

test("Home opens Review with no list of unfinished work and one explicit human approval ships the result", async () => {
  own().repo = await tmpRepo()
  const trace = await runAgent(repo, "confirm the shell answer delivery", {
    build: true,
    onlyYou: true,
    gate: (target) => (target === "final" ? "leave" : "approve"),
  })
  // The agent hands the stop over by waiting for the decision; until then Home says that it still works.
  const waited = await repo.run([
    ...["gate", "wait", "--wait-seconds", "1"],
    ...["--task", trace.taskSlug, "--json"],
  ])
  expect(waited.json.status).toBe("waiting")
  own().server = await startCockpit(repo)
  const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
  const id = tasks[0]?.id ?? ""
  const route = `/api/tasks/${encodeURIComponent(id)}`
  const task = (await server.json(route)).task as {
    items: { id: string; kind: string; state: string }[]
    gate: { decision: string }
  }
  const item = task.items.find((entry) => entry.kind === "confirm")
  expect(item).toBeDefined()
  expect(task.gate.decision).toBe("pending")
  const verify = join(taskFolder(repo.repo, trace.taskSlug), "03-verify.md")
  const before = await Bun.file(verify).text()
  const checks = join(
    repo.home,
    ".qualitylayer",
    "projects",
    id.split("~")[0] ?? "",
    "tasks",
    trace.taskSlug,
    "checks.json",
  )
  const checkEvidence = await Bun.file(checks).text()
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required for Review approval verification")
  const browser = await launchChrome(chrome, { window: { width: 1280, height: 900 } })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}`,
    )
    await openReviewFromHome(page, id)
    // Review opens with everything finished: no list of what is not done, and no confirm buttons.
    await page.waitFor("document.querySelector('[data-testid=review-approval-actions]')")
    expect(
      await page.evaluate<number>(
        'document.querySelectorAll(\'[aria-label="Unverified work"], .review-queue, [data-item-id^="verify:confirm:"] button\').length',
      ),
    ).toBe(0)
    expect((await server.json(route)).task).toMatchObject({
      stage: "verify",
      gate: { decision: "pending" },
    })
    // Keep what the page's own calls answered, if they failed or wrote: a "500" in the console does
    // not say which call, and the approval is a POST whose answer the page shows only as a state.
    await page.evaluate(`(() => {
      window.__answers = []
      const original = window.fetch.bind(window)
      window.fetch = async (...args) => {
        const response = await original(...args)
        const method = String(args[1]?.method ?? 'GET')
        if (!response.ok || method !== 'GET')
          window.__answers.push(response.status + ' ' + method + ' ' + String(args[0]).slice(0, 120) + ' ' + (await response.clone().text().catch(() => '')).slice(0, 300))
        return response
      }
    })()`)
    await reviewAction(page, "Approve result")
    await page
      .waitFor(
        `fetch(${JSON.stringify(route)}).then(response=>response.json()).then(data=>data.task.stage==='shipped')`,
        shipped,
      )
      .catch(async (error: Error) => {
        const answers = await page.evaluate<string[]>("window.__answers ?? []").catch(() => [])
        throw new Error(
          `${error.message}\nthe page's calls that failed or wrote: ${answers.join(" || ") || "none"}\nthe server: ${await serverEvidence(repo, server, [route])}`,
          { cause: error },
        )
      })
    const after = await Bun.file(verify).text()
    // Verify's Code section is QualityLayer's own summary of what passed (plan §3.4).
    const summary = /<!-- ql:code -->[\s\S]*?<!-- \/ql:code -->/g
    expect([...before.matchAll(summary)]).toHaveLength(1)
    expect([...after.matchAll(summary)]).toHaveLength(1)
    // Only QualityLayer's own markers change with the approval: the summary and the Ship line.
    const ship = /<!-- ql:ship -->[\s\S]*?<!-- \/ql:ship -->/g
    expect(after.replace(summary, "").replace(ship, "")).toBe(
      before.replace(summary, "").replace(ship, ""),
    )
    expect(after.match(summary)?.[0]).toContain("1 of 2 points pass")
    expect(await Bun.file(checks).text()).toBe(checkEvidence)
    // The page must have logged nothing. When it did, name each failed request and what the server
    // logged: on the Windows nightly the task read answered 500 once while the approval was applied.
    if (page.errors.length > 0)
      throw new Error(
        `the page logged errors: ${page.errorEvents.map(({ text, url }) => (url ? `${text} [${url}]` : text)).join(" | ")}\nthe server: ${await serverEvidence(repo, server, [route])}`,
      )
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
  }
})
