import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process"
import { join } from "node:path"
import { expect, test } from "@playwright/test"
import { FrameDecoder, type HostFrame, type ServerFrame } from "../../src/core/run/protocol.ts"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { FIXTURE_LIFETIME } from "./fixtures.ts"

type Fixture = {
  base: string
  cookie: string
  cwd: string
  task: string
  artifactProject: string
  process: ChildProcessWithoutNullStreams
}

/** A built server over a temp home with one registered project; Bun owns the temp files. */
async function fixture(
  options: { slowLogin?: boolean; stoppedHistory?: boolean } = {},
): Promise<Fixture> {
  const root = join(import.meta.dirname, "../..")
  const program = `
    import {tmpRepo} from './tests/helpers/tmpRepo.ts';
    import {startCockpit} from './tests/helpers/cockpit.ts';
    import {createRun,listRuns,connectHost,readRun,updateRun} from './src/core/run/registry.ts';
    import {fakeExecutable} from './tests/helpers/fakeExecutable.ts';
    import {mkdirSync,writeFileSync} from 'node:fs';
    import {resolveRepo} from './src/core/paths.ts';
    import {createTask} from './src/core/task/store.ts';
    import {realCtx} from './src/ctx.ts';
    import {delimiter,join} from 'node:path';
    let finish; const finished=new Promise(resolve=>finish=resolve);
    process.on('SIGTERM',()=>finish()); process.on('SIGINT',()=>finish());
    const f=await tmpRepo(); const home=f.env.QUALITYLAYER_HOME;
    mkdirSync(join(f.home,'.codex'),{recursive:true});
    writeFileSync(join(f.home,'.codex','config.toml'),'model = "gpt-6-astra"');
    f.env.QUALITYLAYER_CODEX_BIN=fakeExecutable(f.env.PATH.split(delimiter)[0],'codex',
      'if(process.argv.includes("--version")){console.log("codex-cli 0.160.0");process.exit(0)};const shell=Bun.spawn(["/bin/sh","-i"],{stdin:"inherit",stdout:"inherit",stderr:"inherit"});process.exit(await shell.exited)');
    f.env.SHELL='/bin/sh';
    if (${options.slowLogin === true}) f.env.SHELL=fakeExecutable(f.env.PATH.split(delimiter)[0],'fixture-login',
      'await Bun.sleep(1000);const p=Bun.spawn(["/bin/sh",...process.argv.slice(2)],{stdin:"inherit",stdout:"inherit",stderr:"inherit"});process.exit(await p.exited)');
    const ctx=realCtx({env:f.env,cwd:f.repo});const project=await resolveRepo(ctx);
    if(!project.ok)throw new Error(project.error.message);
    const task=await createTask(ctx,project.data,'Agent PTY fixture');
    if (${options.stoppedHistory === true}) {
      const taskId=task.repoId+'~'+task.slug;
      const sessions=join(f.home,'.codex','sessions',new Date().toISOString().slice(0,10).replaceAll('-','/'));
      mkdirSync(sessions,{recursive:true});
      for (const [index,reply] of ['Earlier Codex fixture reply','Replacement Codex fixture reply'].entries()) {
        const nativeSession=crypto.randomUUID();
        const at=new Date(Date.now()-10000+index*5000).toISOString();
        const run=createRun(home,{agent:'codex',cwd:f.repo,purpose:{kind:'task',task:taskId,phase:'planning'},idempotencyKey:'history-'+index,nativeSession});
        updateRun(home,run.id,run.generation,{task:taskId,startedAt:at,stoppedAt:at,status:'stopped',cleanup:{complete:true,remaining:[],unverified:[],errors:[],at}});
        const lines=[{type:'session_meta',timestamp:at,payload:{id:nativeSession,cwd:f.repo}},
          {type:'response_item',timestamp:at,payload:{type:'message',role:'user',content:[{type:'input_text',text:'Read this fixture'}]}},
          {type:'response_item',timestamp:at,payload:{type:'message',role:'assistant',content:[{type:'output_text',text:reply}]}}];
        writeFileSync(join(sessions,'rollout-'+nativeSession+'.jsonl'),lines.map(line=>JSON.stringify(line)).join('\\n')+'\\n');
      }
    }
    const artifact=await f.run(['artifact','new','shell-entry','--project','--purpose','An isolated shell entry fixture']);
    if(artifact.code!==0)throw new Error('Artifact fixture could not be created');
    const server=await startCockpit(f);
    try {
      const cookie=(await server.api('/api/session',{method:'POST'})).headers.get('set-cookie').split(';')[0];
      console.log(JSON.stringify({base:server.base,cookie,cwd:f.repo,task:task.repoId+'~'+task.slug,artifactProject:project.data.id}));
      await finished;
    } finally {
      for (const run of listRuns(home)) {
        if(!['starting','running','stopping'].includes(run.status))continue;
        const c=await connectHost(home,run.id);try{
          c.send({type:'control',action:'stop',generation:run.generation});
          const until=Date.now()+5000;
          while(!readRun(home,run.id)?.cleanup?.complete&&Date.now()<until)await Bun.sleep(25);
          if(!readRun(home,run.id)?.cleanup?.complete)throw new Error('owned Agent cleanup incomplete');
        }finally{c.close()}
      }
      await server.stop(); f.cleanup();
    }
    process.exit(0);
  `
  const child = spawn("bun", ["-e", FIXTURE_LIFETIME + program], { cwd: root, env: process.env })
  return await new Promise((resolve, reject) => {
    let out = ""
    let errors = ""
    const timer = setTimeout(() => {
      child.kill("SIGTERM")
      reject(new Error(`terminal App fixture timeout: ${errors}`))
    }, 30000)
    child.stderr.on("data", (data) => {
      errors += data
    })
    child.once("exit", (code) => {
      clearTimeout(timer)
      reject(new Error(`terminal App fixture exited ${code}: ${errors}`))
    })
    child.stdout.on("data", (data) => {
      out += data
      // A first run builds the binary and its log lines come first; the fixture's own line is JSON.
      const line = out
        .split("\n")
        .slice(0, -1)
        .find((text) => text.startsWith("{"))
      if (line === undefined) return
      clearTimeout(timer)
      resolve({ ...JSON.parse(line), process: child })
    })
  })
}

test("New task connects after delayed host startup and restores Terminal from Conversation", async ({
  page,
  context,
}) => {
  test.setTimeout(90000)
  const f = await fixture({ slowLogin: true })
  try {
    const [name, value] = f.cookie.split("=") as [string, string]
    await context.addCookies([{ name, value, url: f.base, httpOnly: true, sameSite: "Strict" }])
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    expect(
      (
        await page.request.put(`${f.base}/api/config`, {
          headers: { origin: f.base },
          data: { agentView: "conversation" },
        })
      ).ok(),
    ).toBe(true)
    await page.goto(`${f.base}/?in=app#/`)
    // The tour starts only from "Show me around", never by itself on the first open.
    await expect(page.getByTestId("home")).toBeVisible()
    await expect(page.getByTestId("tour")).toHaveCount(0)
    const response = await page.request.post(`${f.base}/api/agent-runs`, {
      headers: { origin: f.base },
      data: {
        agent: "codex",
        purpose: { kind: "new-task", request: "Exercise delayed terminal startup" },
        allocateTask: true,
        cwd: f.cwd,
        works: "checkout",
        idempotencyKey: "delayed-terminal-start",
      },
    })
    expect(response.ok()).toBe(true)
    const created = await response.json()
    expect(created.startPhase).toBe("task-created")
    expect(created.task).toEqual(expect.any(String))
    await page.goto(`${f.base}/?in=app#/task/${created.task}`)
    const views = page.getByRole("tablist", { name: "Conversation, Terminal and Files" })
    const conversation = views.getByRole("tab", { name: CONVERSATION_TAB })
    const terminal = views.getByRole("tab", { name: "Terminal", exact: true })
    await expect(conversation).toHaveAttribute("aria-selected", "true")
    await terminal.click()
    await expect(terminal).toHaveAttribute("aria-selected", "true")
    const surface = page.locator('[data-run-active="true"] [data-terminal-surface]')
    await expect
      .poll(() => surface.locator(".xterm-accessibility-tree").textContent(), { timeout: 15000 })
      .toMatch(/\S/)
    await surface.click()
    await page.keyboard.type("echo delayed-start-$((6*7))")
    await page.keyboard.press("Enter")
    await expect
      .poll(() => surface.locator(".xterm-accessibility-tree").textContent())
      .toContain("delayed-start-42")
    const before = (await (await page.request.get(`${f.base}/api/agent-runs`)).json()).runs
    expect(before).toHaveLength(1)
    await conversation.click()
    await page.reload()
    await expect(conversation).toHaveAttribute("aria-selected", "true")
    await terminal.click()
    await expect
      .poll(() => surface.locator(".xterm-accessibility-tree").textContent())
      .toContain("delayed-start-42")
    await expect(page.locator(".q-run-loading")).toHaveCount(0)
    const after = (await (await page.request.get(`${f.base}/api/agent-runs`)).json()).runs
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({
      id: before[0].id,
      generation: before[0].generation,
      lead: { pid: before[0].lead.pid },
    })
    expect(errors).toEqual([])
  } finally {
    f.process.kill("SIGTERM")
    await new Promise<void>((resolve) => f.process.once("exit", () => resolve()))
  }
})

test("a task-bound Agent starts in Conversation, takes real PTY input and survives sidebar navigation", async ({
  page,
  context,
}) => {
  test.setTimeout(90000)
  const f = await fixture()
  try {
    const [name, value] = f.cookie.split("=") as [string, string]
    await context.addCookies([{ name, value, url: f.base, httpOnly: true, sameSite: "Strict" }])
    const configured = await page.request.put(`${f.base}/api/config`, {
      headers: { origin: f.base },
      data: { agentView: "conversation" },
    })
    expect(configured.ok()).toBe(true)
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    await page.goto(`${f.base}/?in=app#/task/${f.task}`)
    await expect(page.getByTestId("right-sidebar").getByRole("tab")).toHaveText([
      /^Conversation$/,
      /^Terminal$/,
      /^Files/,
    ])
    await page.getByRole("tab", { name: "Terminal", exact: true }).click()
    const launch = page.getByTestId("task-agent-launch")
    // The agent, planner and effort are on the card itself; no fold hides them.
    await expect(
      launch.getByRole("combobox", { name: "Task agent: effort", exact: true }),
    ).toBeVisible()
    await launch.getByRole("combobox", { name: "Task agent: agent", exact: true }).click()
    await page.getByRole("option", { name: "Codex", exact: true }).click()
    const started = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/agent-runs") && response.request().method() === "POST",
    )
    await launch.getByRole("button", { name: "Start here", exact: true }).click()
    const response = await started
    expect(response.status()).toBe(200)
    const body = response.request().postDataJSON()
    expect(body).toMatchObject({
      agent: "codex",
      purpose: { kind: "task", task: f.task, phase: "planning" },
      works: "checkout",
      settings: { effort: "high" },
    })
    // No permission is named: the server applies the Settings default.
    expect(body.settings).not.toHaveProperty("perm")
    for (const name of ["Run here", "Terminal", "Hand off"]) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0)
    }
    const views = page.getByRole("tablist", { name: "Conversation, Terminal and Files" })
    await expect(views.getByRole("tab", { name: CONVERSATION_TAB })).toHaveAttribute(
      "aria-selected",
      "true",
    )
    await views.getByRole("tab", { name: "Terminal", exact: true }).click()
    // Typing waits for the server to hand this window the session; it never says Watching first.
    await expect(page.getByText(/Watching\./)).toHaveCount(0)
    const surface = page.locator('[data-run-active="true"] [data-terminal-surface]')
    await expect
      .poll(() => surface.locator(".xterm-accessibility-tree").textContent(), { timeout: 20000 })
      .toMatch(/\S/)
    await surface.click()
    await page.keyboard.type("echo typed-from-the-app-$((6*7))")
    await page.keyboard.press("Enter")
    await expect
      .poll(() => surface.locator(".xterm-accessibility-tree").textContent(), { timeout: 15000 })
      .toContain("typed-from-the-app-42")
    await views.getByRole("tab", { name: CONVERSATION_TAB }).click()
    const composer = page.getByRole("textbox", { name: "Message Codex", exact: true })
    await expect(composer).toBeEnabled()
    await composer.fill("printf 'attachment-message-42\\n'")
    await page.getByLabel("Attach files to your message", { exact: true }).setInputFiles({
      name: "build.log",
      mimeType: "text/plain",
      buffer: Buffer.from("Synthetic browser upload\n"),
    })
    await views.getByRole("tab", { name: "Terminal", exact: true }).click()
    await views.getByRole("tab", { name: CONVERSATION_TAB }).click()
    await expect(composer).toHaveValue("printf 'attachment-message-42\\n'")
    await expect(page.getByRole("button", { name: "Remove build.log", exact: true })).toBeVisible()
    const conversationBounds = await page.locator(".cv").boundingBox()
    const composerBounds = await page.locator(".cv-compose").boundingBox()
    const footerBounds = await page.locator(".cv-session-meta").boundingBox()
    expect(
      composerBounds && footerBounds && composerBounds.y + composerBounds.height,
    ).toBeLessThanOrEqual((footerBounds?.y ?? 0) + 2)
    expect(
      conversationBounds &&
        footerBounds &&
        Math.abs(
          conversationBounds.y + conversationBounds.height - footerBounds.y - footerBounds.height,
        ),
    ).toBeLessThan(2)
    // This fixture's agent is a shell, so the session never reports a native id: its model, effort
    // and permissions are text with the reason, and no menu opens that could change nothing.
    await expect(page.getByRole("button", { name: /^Model .* change$/ })).toHaveCount(0)
    await expect(
      page.locator(
        '.cv-session-meta .cv-pick-static[title="This native session is not ready for a settings change"]',
      ),
    ).toHaveCount(3)
    await page.screenshot({
      path: test.info().outputPath("conversation-settings-and-files.png"),
      animations: "disabled",
    })
    await expect(composer).toHaveValue("printf 'attachment-message-42\\n'")
    const upload = page.waitForResponse((response) => response.url().endsWith("/message-files"))
    await page.locator(".cv-compose").getByRole("button", { name: "Send", exact: true }).click()
    const uploaded = await upload
    expect(uploaded.status()).toBe(200)
    expect(await uploaded.json()).toMatchObject({
      files: [
        {
          name: "build.log",
          type: "text/plain",
          size: 25,
          path: expect.stringContaining("/message-files/"),
        },
      ],
    })
    await expect(composer).toHaveValue("")
    await views.getByRole("tab", { name: "Terminal", exact: true }).click()
    await expect
      .poll(() => surface.locator(".xterm-accessibility-tree").textContent())
      .toContain("attachment-message-42")
    const readRuns = async () =>
      (await (
        await page.request.get(`${f.base}/api/agent-runs`, { headers: { cookie: f.cookie } })
      ).json()) as {
        runs: {
          id: string
          generation: number
          status: string
          lead?: { pid: number }
          purpose: { kind: string; task?: string }
        }[]
      }
    const before = await readRuns()
    expect(before.runs).toHaveLength(1)
    expect(before.runs[0]).toMatchObject({
      status: "running",
      purpose: { kind: "task", task: f.task },
      lead: { pid: expect.any(Number) },
    })
    await surface.evaluate((node) => Reflect.set(window, "retainedAgentSurface", node))
    await page.getByRole("tab", { name: /^Files/ }).click()
    await expect(surface).toBeHidden()
    await page.getByRole("tab", { name: "Terminal", exact: true }).click()
    await page.getByRole("button", { name: "Hide the agent and files", exact: true }).click()
    await expect(surface).toBeHidden()
    await page.getByRole("button", { name: /Show the agent and files$/ }).click()
    await page.getByRole("tab", { name: "Terminal", exact: true }).click()
    await expect(surface).toBeVisible()
    expect(
      await surface.evaluate((node) => node === Reflect.get(window, "retainedAgentSurface")),
    ).toBe(true)
    await page.evaluate(() => {
      location.hash = "#/"
    })
    await expect(page.getByTestId("home")).toBeVisible()
    await expect(surface).toBeHidden()
    await page.evaluate((task) => {
      location.hash = `#/task/${task}`
    }, f.task)
    await expect(page.getByTestId("task-view")).toBeVisible()
    await page.getByRole("tab", { name: "Terminal", exact: true }).click()
    await expect(surface).toBeVisible()
    expect(
      await surface.evaluate((node) => node === Reflect.get(window, "retainedAgentSurface")),
    ).toBe(true)
    await expect
      .poll(() => surface.locator(".xterm-accessibility-tree").textContent())
      .toContain("typed-from-the-app-42")
    const after = await readRuns()
    expect(after.runs).toHaveLength(1)
    expect(after.runs[0]).toMatchObject({
      id: before.runs[0]?.id,
      generation: before.runs[0]?.generation,
      lead: before.runs[0]?.lead,
      status: "running",
    })
    await expect(page.getByRole("button", { name: "New terminal", exact: true })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Full size", exact: true })).toHaveCount(0)
    await page.getByRole("button", { name: "Agent controls", exact: true }).click()
    await page.getByRole("menuitem", { name: "Stop session", exact: true }).click()
    const stopped = page.getByTestId("agent-switch-ended")
    await expect(stopped.getByRole("heading", { name: "Codex stopped", exact: true })).toBeVisible()
    await expect(
      stopped.getByRole("button", { name: "Continue in another agent…", exact: true }),
    ).toBeVisible()
    await expect(
      stopped.getByRole("button", { name: "Read previous conversation", exact: true }),
    ).toBeVisible()
    await expect(
      stopped.getByRole("button", { name: "Continue previous session", exact: true }),
    ).toHaveCount(0)
    await expect(surface).toBeHidden()
    await expect.poll(async () => (await readRuns()).runs[0]?.status).toBe("stopped")
    expect((await readRuns()).runs).toHaveLength(1)
    expect(errors).toEqual([])
  } finally {
    f.process.kill("SIGTERM")
    await new Promise((resolve) => f.process.once("exit", resolve))
  }
})

test("the stopped task's History can open an earlier conversation read-only", async ({
  page,
  context,
}) => {
  const f = await fixture({ stoppedHistory: true })
  try {
    const [name, value] = f.cookie.split("=") as [string, string]
    await context.addCookies([{ name, value, url: f.base, httpOnly: true, sameSite: "Strict" }])
    await page.goto(`${f.base}/?in=app#/task/${encodeURIComponent(f.task)}`)
    const tour = page.getByTestId("tour")
    if (await tour.isVisible()) await tour.getByRole("button", { name: "Skip tour" }).click()
    await expect(page.getByTestId("task-view")).toBeVisible()
    const views = page.getByRole("tablist", { name: "Conversation, Terminal and Files" })
    const terminal = views.getByRole("tab", { name: "Terminal", exact: true })
    const conversation = views.getByRole("tab", { name: CONVERSATION_TAB })
    await terminal.click()
    const stopped = page.getByTestId("agent-switch-ended")
    const previous = stopped.getByRole("button", {
      name: "Read previous conversation",
      exact: true,
    })
    const history = page.getByTestId("history-strip")
    const controls = page.getByRole("button", { name: "Agent controls", exact: true })
    await previous.click()
    await expect(history).toContainText("read-only")
    await conversation.click()
    await expect(page.getByText("Replacement Codex fixture reply", { exact: true })).toBeVisible()
    await controls.click()
    const earlier = page.getByRole("menuitem", {
      name: "Earlier conversation · Codex",
      exact: true,
    })
    await expect(earlier).toHaveCount(1)
    await earlier.click()
    await conversation.click()
    await expect(history).toContainText("read-only")
    await expect(page.getByText("Earlier Codex fixture reply", { exact: true })).toBeVisible()
    await expect(page.getByText("Replacement Codex fixture reply", { exact: true })).toHaveCount(0)
    await expect(history.locator("xpath=..").locator("textarea:visible")).toHaveCount(0)
    await expect(
      page.getByRole("button", { name: "Continue in another agent", exact: true }),
    ).toHaveCount(0)
    await controls.click()
    await expect(earlier).toHaveCount(0)
    await page.getByRole("menuitem", { name: "Current agent", exact: true }).click()
    await terminal.click()
    await expect(previous).toBeVisible()
  } finally {
    f.process.kill("SIGTERM")
    await new Promise((resolve) => f.process.once("exit", resolve))
  }
})

test("Open a plain terminal opens shells in the exact task and artifact sidebars, one click from the agent", async ({
  page,
  context,
}, info) => {
  test.setTimeout(90000)
  const f = await fixture()
  const socketEvents: object[] = []
  const began = Date.now()
  const note = (event: object) => {
    if (socketEvents.length < 256) socketEvents.push({ ms: Date.now() - began, ...event })
  }
  let sockets = 0
  const summarize = (frame: HostFrame | ServerFrame) => {
    if (frame.type === "output")
      return { type: frame.type, seq: frame.seq, bytes: frame.data.length }
    if (frame.type === "replay-chunk" || frame.type === "input")
      return { type: frame.type, bytes: frame.data.length }
    if (frame.type === "hello") return { type: frame.type, protocol: frame.protocol }
    if (frame.type === "ready") return { type: frame.type, generation: frame.generation }
    if (frame.type === "error") return { type: frame.type, code: frame.code }
    if (frame.type === "resync") return { type: frame.type }
    return frame
  }
  page.on("websocket", (socket) => {
    if (!new URL(socket.url()).pathname.match(/^\/api\/agent-runs\/[^/]+\/attach$/)) return
    const id = ++sockets
    const incoming = new FrameDecoder("host"),
      outgoing = new FrameDecoder("server")
    note({ id, event: "open" })
    socket.on("framereceived", ({ payload }) => {
      try {
        if (typeof payload === "string") {
          const state = JSON.parse(payload)
          note({
            id,
            event: "viewer",
            type: state.type,
            generation: state.generation,
            controller: state.controller,
            canType: state.canType,
            canResize: state.canResize,
          })
        } else
          for (const frame of incoming.push(payload))
            note({ id, event: "receive", ...summarize(frame) })
      } catch {
        note({ id, event: "decode-failure" })
      }
    })
    socket.on("framesent", ({ payload }) => {
      if (typeof payload === "string") return
      try {
        for (const frame of outgoing.push(payload)) note({ id, event: "send", ...summarize(frame) })
      } catch {
        note({ id, event: "send-decode-failure" })
      }
    })
    socket.on("close", () => note({ id, event: "close" }))
    socket.on("socketerror", () => note({ id, event: "socket-error" }))
  })
  page.on("pageerror", () => note({ event: "page-error" }))
  try {
    const [name, value] = f.cookie.split("=") as [string, string]
    await context.addCookies([{ name, value, url: f.base, httpOnly: true, sameSite: "Strict" }])
    let starts = 0
    page.on("request", (request) => {
      if (request.url().endsWith("/api/agent-runs") && request.method() === "POST") starts++
    })
    const readRuns = async () =>
      (await (
        await page.request.get(`${f.base}/api/agent-runs`, { headers: { cookie: f.cookie } })
      ).json()) as { runs: { id: string; generation: number; status: string }[] }
    const openAgent = async () => {
      const show = page.getByRole("button", { name: /Show the agent and files$/ })
      const tab = page.getByRole("tab", { name: "Terminal", exact: true })
      await expect(show.or(tab).filter({ visible: true }).first()).toBeVisible()
      if (await show.isVisible()) await show.click()
      // While a plain terminal shows, the Terminal tab is the page it is on and is off (the switch only
      // redraws the agent): there is nothing to click.
      if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click()
    }
    const checkShell = async (
      purpose: object,
      folder: string,
      detailTab: "Files" | "Details",
      hash: string,
    ) => {
      await openAgent()
      const response = page.waitForResponse(
        (r) => r.url().endsWith("/api/agent-runs") && r.request().method() === "POST",
      )
      await page.getByRole("button", { name: "Open a plain terminal", exact: true }).click()
      const created = await response
      expect(created.status()).toBe(200)
      expect(created.request().postDataJSON()).toMatchObject({
        agent: "other",
        purpose: { kind: "terminal", shell: true, context: purpose },
      })
      expect(created.request().postDataJSON().settings).toBeUndefined()
      const record = (await created.json()) as { id: string; cwd: string; generation: number }
      expect(record.cwd.endsWith(folder)).toBe(true)
      const shell = page.locator('[data-run-active="true"] [data-terminal-surface]')
      await expect
        .poll(() => shell.locator(".xterm-accessibility-tree").textContent())
        .toMatch(/\S/)
      await expect(shell.locator(".xterm-helper-textarea")).toBeFocused()
      for (const name of ["Run here", "Terminal", "Hand off"]) {
        await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0)
      }
      await expect(page.getByRole("button", { name: "Send the request" })).toHaveCount(0)
      await shell.click()
      await page.keyboard.type("printf 'plain-shell-%s\\n' 42")
      await page.keyboard.press("Enter")
      await expect
        .poll(() => shell.locator(".xterm-accessibility-tree").textContent())
        .toContain("plain-shell-42")
      const reference = detailTab === "Files" ? "retainedTaskShell" : "retainedArtifactShell"
      await shell.evaluate((node, key) => Reflect.set(window, key, node), reference)
      await page.getByRole("tab", { name: new RegExp(`^${detailTab}`) }).click()
      await expect(shell).toBeHidden()
      await page.getByRole("tab", { name: "Terminal", exact: true }).click()
      await expect(shell).toBeVisible()
      await page.evaluate(() => {
        location.hash = "#/"
      })
      await expect(page.getByTestId("home")).toBeVisible()
      await expect(shell).toBeHidden()
      await page.evaluate((route) => {
        location.hash = route
      }, hash)
      await openAgent()
      await expect(shell).toBeVisible()
      expect(
        await shell.evaluate((node, key) => node === Reflect.get(window, key), reference),
      ).toBe(true)
      await expect
        .poll(() => shell.locator(".xterm-accessibility-tree").textContent())
        .toContain("plain-shell-42")
      // Back to the agent keeps the shell; the card returns to the same live terminal in one click.
      const bar = page.getByRole("toolbar", { name: "Plain terminal" })
      await expect(bar).toContainText(folder)
      await bar.getByRole("button", { name: "Back to the agent" }).click()
      await expect(shell).toBeHidden()
      await page.getByRole("button", { name: "Return to the plain terminal", exact: true }).click()
      await expect(shell).toBeVisible()
      expect(
        await shell.evaluate((node, key) => node === Reflect.get(window, key), reference),
      ).toBe(true)
      await shell.click()
      await page.keyboard.press("Control+C")
      await expect(page.getByRole("button", { name: "Terminal", exact: true })).toHaveCount(0)
      expect((await readRuns()).runs.find((run) => run.id === record.id)).toMatchObject({
        id: record.id,
        generation: record.generation,
        status: "running",
      })
      return { shell, record }
    }
    await page.goto(`${f.base}/?in=app#/task/${f.task}`)
    await expect(page.getByTestId("right-sidebar").getByRole("tab")).toHaveText([
      /^Conversation$/,
      /^Terminal$/,
      /^Files/,
    ])
    await checkShell({ kind: "task", task: f.task }, "/repo", "Files", `#/task/${f.task}`)
    await page.goto(
      `${f.base}/?in=app#/artifact/${f.artifactProject}/${encodeURIComponent("docs/artifacts/shell-entry.html")}`,
    )
    await checkShell(
      {
        kind: "artifact",
        scope: "project",
        id: f.artifactProject,
        file: "docs/artifacts/shell-entry.html",
        revision: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
      "/docs/artifacts",
      "Files",
      `#/artifact/${f.artifactProject}/${encodeURIComponent("docs/artifacts/shell-entry.html")}`,
    )
    await expect(
      page
        .getByRole("tablist")
        .filter({ has: page.getByRole("tab", { name: "Files", exact: true }) })
        .getByRole("tab"),
    ).toHaveText([/^Conversation$/, /^Terminal$/, /^Files/])
    await page.screenshot({ path: info.outputPath("artifact-shell-real-pty.png") })
    const artifactShell = page.locator('[data-run-active="true"] [data-terminal-surface]')
    await artifactShell.click()
    await page.keyboard.type("exit")
    await page.keyboard.press("Enter")
    await expect(page.getByRole("button", { name: "Back to the agent", exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: "Open terminal", exact: true })).toBeVisible()
    await expect(artifactShell).toBeHidden()
    await expect
      .poll(async () => (await readRuns()).runs.filter((run) => run.status === "stopped").length)
      .toBe(1)
    await page.getByRole("tab", { name: "Files", exact: true }).click()
    await page.getByRole("tab", { name: "Terminal", exact: true }).click()
    await expect(page.getByRole("button", { name: "Open terminal", exact: true })).toBeVisible()
    await page.evaluate(() => {
      location.hash = "#/"
    })
    await expect(page.getByTestId("home")).toBeVisible()
    await page.evaluate(
      (hash) => {
        location.hash = hash
      },
      `#/artifact/${f.artifactProject}/${encodeURIComponent("docs/artifacts/shell-entry.html")}`,
    )
    await openAgent()
    await expect(page.getByRole("button", { name: "Open terminal", exact: true })).toBeVisible()
    expect(starts).toBe(2)
    expect((await readRuns()).runs).toHaveLength(2)
    await page.screenshot({ path: info.outputPath("artifact-shell-ended-choices.png") })
  } catch (error) {
    const surfaces = await page
      .locator("[data-terminal-surface]")
      .evaluateAll((nodes) =>
        nodes.map((node) => ({
          connected: node.isConnected,
          hidden: node.closest("[hidden]") !== null,
          inert: node.hasAttribute("inert"),
          textBytes: node.querySelector(".xterm-accessibility-tree")?.textContent?.length ?? 0,
          readOnly: node.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea")?.readOnly,
          focused: node.contains(document.activeElement),
        })),
      )
      .catch(() => [])
    await info.attach("terminal-attach-events.json", {
      body: JSON.stringify({ socketEvents, surfaces }, null, 2),
      contentType: "application/json",
    })
    throw error
  } finally {
    f.process.kill("SIGTERM")
    await new Promise((resolve) => f.process.once("exit", resolve))
  }
})
