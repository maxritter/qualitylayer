import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { DEFAULT_TERMINAL_APPEARANCE } from "../../src/ui/agent-window/appearance.ts"
import { FIXTURE_LIFETIME } from "./fixtures.ts"

const DEFAULT_FONT_SIZE = DEFAULT_TERMINAL_APPEARANCE.fontSize

function inputBytes(events: string) {
  if (!existsSync(events)) return Buffer.alloc(0)
  const bytes = readFileSync(events, "utf8")
    .trim()
    .split("\n")
    .flatMap((line) => {
      const event = JSON.parse(line) as { event: string; bytes?: number[] }
      return event.event === "synthetic-input" ? (event.bytes ?? []) : []
    })
  return Buffer.from(bytes)
}

async function terminalSize(page: Page) {
  return page.evaluate(() => {
    const frames = (
      window as unknown as {
        frames: { type: string; cols?: number; rows?: number }[]
      }
    ).frames
    const size = frames.findLast(
      (frame) => frame.type === "status" || frame.type === "replay-begin",
    )
    return { cols: size?.cols, rows: size?.rows }
  })
}

export const GLYPH_SHEET =
  "\x1b[1mBold\x1b[0m \x1b[3mItalic\x1b[0m \x1b[4mUnderline\x1b[0m \x1b[2mDim\x1b[0m \x1b[7mReverse\x1b[0m \x1b[38;2;217;119;6mtruecolor amber\x1b[0m \x1b[48;5;24m 256 bg \x1b[0m\r\nClaude: ⏺ ⎿ ✻ ✶ ✳ ✢ · ● ○ ◯ ◐ ▸ ▶ › » ※ ⧉ ✓ ✔ ✗ ✘ ⚠ ⏵⏵ ⏸ ↯ ⎇ ⌕\r\nCodex:  • └ ├ │ ─ ╭ ╮ ╰ ╯ ━ ┃ ▌ ▐ █ ░ ▒ ⠋⠙⠹⠸⠼⠴ ↑ ↓ ← → ⇡ ⏎ ⌘ ⌥ ⇧ ⎋\r\nText:   … — – “quotes” é ü ß ñ ç ø ¿ € £ ¥ © ® ™ ° ± × ÷ ≤ ≥ ≠ ∞ λ π Σ\r\nWide:   😀 🚀 ✅ ❌ 中文 日本語 한국어\r\n╭──────────────────────────────╮\r\n│ > type here                  │\r\n╰──────────────────────────────╯\r\n"
type Fixture = {
  base: string
  cookie: string
  watchingCookie: string
  run: string
  events: string
  root: string
  hostRecord: string
  process: ChildProcessWithoutNullStreams
  stop(): Promise<void>
}

async function fixture(
  colors = { fg: 0x171717, bg: 0xfafafa, cursor: 0x171717 },
): Promise<Fixture> {
  const root = join(import.meta.dirname, "../..")
  const program = `
    import {tmpRepo,BINARY} from './tests/helpers/tmpRepo.ts';
    import {startCockpit} from './tests/helpers/cockpit.ts';
    import {fakePtyAgent} from './tests/helpers/ptyAgent.ts';
    import {fakeExecutable} from './tests/helpers/fakeExecutable.ts';
    import {createRun,writeLaunch,connectHost,readHost,processIdentity,identityState,signalOwned,cleanupOwned,runDir} from './src/core/run/registry.ts';
    import {existsSync,readFileSync} from 'node:fs';
    let finish; const finished=new Promise(resolve=>finish=resolve);
    process.on('SIGTERM',()=>finish()); process.on('SIGINT',()=>finish());
    const f=await tmpRepo(); const home=f.env.QUALITYLAYER_HOME;
    let host,conn,server,hostIdentity;
    try {
    const agent=fakePtyAgent(f.root); const glyphs=${JSON.stringify(GLYPH_SHEET)};
    const glyphAgent=fakeExecutable(f.root,'glyph-agent','process.stdout.write('+JSON.stringify(glyphs)+');\\n'+readFileSync(agent,'utf8').replace(/^#![^\\n]*\\n/,''));
    const run=createRun(home,{agent:'codex',cwd:f.repo,purpose:{kind:'new-task',request:'synthetic'},idempotencyKey:'glyphs'});
    const events=f.root+'/events.jsonl';
    writeLaunch(home,run.id,{argv:[glyphAgent,'--trusted'],cwd:f.repo,env:{HOME:f.home,PATH:process.env.PATH,QUALITYLAYER_RUN:run.id,QL_FAKE_EVENTS:events},cols:100,rows:30,colors:${JSON.stringify(colors)}});
    host=Bun.spawn([BINARY,'agent-host','--run',run.id],{cwd:f.repo,env:f.env,stdout:'ignore',stderr:'pipe'});
    hostIdentity=processIdentity(host.pid,'host');
    if(!hostIdentity) throw Error('fixture host ownership unavailable');
    const deadline=Date.now()+10000;
    while(!readHost(home,run.id)?.lead || !existsSync(readHost(home,run.id)?.socket ?? '/missing')) {
      if(host.exitCode!==null) throw Error(await new Response(host.stderr).text());
      if(Date.now()>deadline) throw Error('fixture socket startup deadline');
      await Bun.sleep(20);
    }
    conn=await connectHost(home,run.id); server=await startCockpit(f);
    const cookie=(await server.api('/api/session',{method:'POST'})).headers.get('set-cookie').split(';')[0];
    const queryResponse=await fetch(server.base+'/api/session',{method:'POST',headers:{origin:server.base,'x-qualitylayer-token':server.token}});
    const watchingCookie=queryResponse.headers.get('set-cookie').split(';')[0];
    console.log(JSON.stringify({base:server.base,cookie,watchingCookie,run:run.id,events,root:f.root,hostRecord:runDir(home,run.id)+'/host.json'}));
    console.error(JSON.stringify({fixtureRoot:f.root,hostPid:host.pid,leadPid:readHost(home,run.id)?.lead?.pid,authenticatedReady:conn.ready.type}));
    process.stdin.on('data',data=>conn.send({type:'input',data:new Uint8Array(data)}));
    await finished;
    } finally {
      let cleanupError;
      try {
        if(host) {
          const runs=(await import('./src/core/run/registry.ts')).listRuns(home);
          const run=runs[0];
          if(run) {
            const record=readHost(home,run.id);
            if(!conn && record?.lead && existsSync(record.socket)) conn=await connectHost(home,run.id).catch(()=>undefined);
            conn?.send({type:'control',action:'stop',generation:run.generation});
            await Promise.race([host.exited,Bun.sleep(8000)]);
            if(host.exitCode===null && hostIdentity) {
              signalOwned(hostIdentity,'SIGTERM');
              await Promise.race([host.exited,Bun.sleep(8000)]);
            }
            const stopped=readHost(home,run.id);
            if(stopped?.lead && !stopped.cleanup?.complete) {
              const cleanup=await cleanupOwned(stopped.lead,stopped.descendants);
              if(!cleanup.complete) throw Error('fixture ownership cleanup incomplete: '+JSON.stringify(cleanup));
              throw Error('host did not record cleanup.complete; owned fixture retained');
            }
            if(hostIdentity && identityState(hostIdentity)!=='dead') throw Error('fixture host remains live or unverified');
            if(stopped?.socket && existsSync(stopped.socket)) throw Error('fixture socket remains');
            console.error(JSON.stringify({fixtureRoot:f.root,cleanupComplete:stopped?.cleanup?.complete ?? !stopped?.lead,hostExit:host.exitCode}));
          }
        }
      } catch(error) { cleanupError=error; }
      conn?.close();
      await server?.stop();
      if(cleanupError) throw cleanupError;
      f.cleanup();
    }
    process.exit(0);
  `
  const child = spawn("bun", ["-e", FIXTURE_LIFETIME + program], { cwd: root, env: process.env })
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve))
  const stop = async () => {
    if (child.exitCode === null) child.kill("SIGTERM")
    const code = await exited
    expect(code, "fixture cleanup exits successfully").toBe(0)
  }
  return await new Promise((resolve, reject) => {
    let out = "",
      errors = ""
    const timer = setTimeout(async () => {
      child.kill("SIGTERM")
      await exited
      reject(new Error(`terminal fixture timeout: ${errors}`))
    }, 15000)
    child.stderr.on("data", (data) => {
      errors += data
      process.stderr.write(data)
    })
    child.once("exit", (code) => {
      clearTimeout(timer)
      reject(new Error(`terminal fixture exited ${code}: ${errors}`))
    })
    child.stdout.on("data", (data) => {
      out += data
      if (!out.includes("\n")) return
      clearTimeout(timer)
      resolve({ ...JSON.parse(out.split("\n")[0] as string), process: child, stop })
    })
  })
}

test("controlling terminal suppresses ANSI mode queries before they reach the PTY", async ({
  page,
  context,
}, info) => {
  test.setTimeout(60000)
  const f = await fixture()
  const attachments: string[] = []
  page.on("websocket", (socket) => attachments.push(new URL(socket.url()).pathname))
  try {
    await expect
      .poll(() => {
        const replies = inputBytes(f.events).toString()
        return {
          foreground: replies.split("\x1b]10;").length - 1,
          background: replies.split("\x1b]11;").length - 1,
        }
      })
      .toEqual({ foreground: 1, background: 1 })
    const [name, value] = f.cookie.split("=") as [string, string]
    await context.addCookies([{ name, value, url: f.base, httpOnly: true, sameSite: "Strict" }])
    // Replacing the App's DOM does not unmount its dock: it can keep the controlling socket.
    // Load the real shell and CSP while reserving terminal ownership for this protocol fixture.
    const shellUrl = `${f.base}/?in=app`
    await page.route(`${f.base}/app.js`, (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
    )
    const shell = await page.goto(shellUrl)
    expect(shell?.status()).toBe(200)
    expect(shell?.headers()["content-security-policy"]).toContain("'wasm-unsafe-eval'")
    expect(shell?.headers()["content-security-policy"]).toContain("connect-src 'self'")
    await page.evaluate(
      async ({ run }) => {
        const path = "/terminal.js"
        const module = await import(path)
        const root = document.createElement("div")
        root.id = "terminal"
        root.style.cssText = "width:100%;height:750px"
        document.body.replaceChildren(root)
        const w = window as unknown as {
          terminal: ReturnType<typeof module.createXtermView>
          frames: { type: string }[]
          viewer?: { canType: boolean }
        }
        w.frames = []
        w.terminal = module.createXtermView({
          url: `/api/agent-runs/${run}/attach`,
          generation: 1,
          watching: false,
          resume: "codex resume synthetic",
          onEvent: (frame: { type: string }) => w.frames.push(frame),
          onViewer: (viewer: { canType: boolean }) => {
            w.viewer = viewer
          },
        })
        await w.terminal.mount(root)
      },
      { run: f.run },
    )
    await expect
      .poll(() =>
        page.evaluate(() => {
          const w = window as unknown as {
            viewer?: { canType: boolean }
            frames: { type: string }[]
            terminal: { diagnostics(): { pendingWrites: number } }
          }
          return {
            canType: w.viewer?.canType,
            replayComplete: w.frames.some((frame) => frame.type === "replay-end"),
            pendingWrites: w.terminal.diagnostics().pendingWrites,
          }
        }),
      )
      .toEqual({ canType: true, replayComplete: true, pendingWrites: 0 })
    expect(attachments, "the protocol fixture owns exactly one terminal attachment").toEqual([
      `/api/agent-runs/${f.run}/attach`,
    ])
    const inputBeforeQueries = inputBytes(f.events)
    const queries = [2, 4, 12, 20].map((mode) => `\x1b[${mode}$p`).join("")
    await page.evaluate(
      (text) =>
        (window as unknown as { terminal: { write(text: string): void } }).terminal.write(text),
      queries,
    )
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { terminal: { diagnostics(): { pendingWrites: number } } }
            ).terminal.diagnostics().pendingWrites,
        ),
      )
      .toBe(0)
    await page.waitForTimeout(250)
    const extraInput = inputBytes(f.events).subarray(inputBeforeQueries.length)
    await info.attach("ansi-mode-query-pty-input", {
      body: JSON.stringify({ queries, extraInput: Array.from(extraInput) }),
      contentType: "application/json",
    })
    expect(
      extraInput.toString(),
      "A canType=true browser must not duplicate the host's ANSI mode reports for 2, 4, 12, or 20",
    ).toBe("")
  } finally {
    await info.attach("terminal-readiness", {
      body: JSON.stringify(
        await page
          .evaluate(() => {
            const w = window as unknown as {
              viewer?: unknown
              frames?: { type: string }[]
              terminal?: { diagnostics(): unknown }
            }
            return {
              viewer: w.viewer,
              frames: w.frames?.map((frame) => frame.type),
              diagnostics: w.terminal?.diagnostics(),
            }
          })
          .catch((error) => ({ unavailable: String(error) })),
      ),
      contentType: "application/json",
    })
    await page
      .evaluate(() => (window as unknown as { terminal?: { dispose(): void } }).terminal?.dispose())
      .catch(() => {})
    await f.stop()
    expect(existsSync(f.root), "owned fixture is deleted only after verified host cleanup").toBe(
      false,
    )
  }
})

test("embedded terminal auto renderer draws agent glyphs, watches without focus, and survives late attach", async ({
  page,
  context,
  browserName,
}, info) => {
  test.setTimeout(60000)
  const f = await fixture()
  const errors: string[] = [],
    external: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  // The browser reports a ResizeObserver loop as an error event with no error object.
  await page.addInitScript(() => {
    const seen: string[] = []
    ;(window as unknown as { observerLoops: string[] }).observerLoops = seen
    window.addEventListener("error", (event) => {
      if (/ResizeObserver loop/.test(event.message)) seen.push(event.message)
    })
  })
  await page.route(
    (url) => url.origin !== f.base,
    (route) => {
      external.push(route.request().url())
      return route.abort()
    },
  )
  const [name, value] = f.watchingCookie.split("=") as [string, string]
  await context.addCookies([{ name, value, url: f.base, httpOnly: true, sameSite: "Strict" }])
  try {
    await expect
      .poll(
        () => {
          const replies = inputBytes(f.events).toString()
          return {
            foreground: replies.split("\x1b]10;").length - 1,
            background: replies.split("\x1b]11;").length - 1,
          }
        },
        { message: "The authenticated host must finish the agent's PTY color-query replies" },
      )
      .toEqual({ foreground: 1, background: 1 })
    const initialPtyInput = inputBytes(f.events).length
    const hostReplies = inputBytes(f.events).toString()
    expect(hostReplies).toContain("\x1b]11;rgb:fafa/fafa/fafa")
    expect(
      hostReplies.split("\x1b]10;").length - 1,
      "The host answers the foreground query once",
    ).toBe(1)
    expect(
      hostReplies.split("\x1b]11;").length - 1,
      "The host answers the background query once",
    ).toBe(1)
    await page.route(`${f.base}/app.js`, (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
    )
    const shell = await page.goto(`${f.base}/?in=app`)
    expect(shell?.headers()["content-security-policy"]).toContain("'wasm-unsafe-eval'")
    expect(shell?.headers()["content-security-policy"]).toContain("connect-src 'self'")
    await page.evaluate(
      async ({ run }) => {
        const path = "/terminal.js"
        const module = await import(path)
        const root = document.createElement("div")
        root.id = "terminal"
        root.style.cssText = "width:100%;height:750px"
        document.body.replaceChildren(root)
        const w = window as unknown as {
          terminal: ReturnType<typeof module.createXtermView>
          frames: { type: string; truncated?: boolean }[]
        }
        w.frames = []
        w.terminal = module.createXtermView({
          url: `/api/agent-runs/${run}/attach`,
          generation: 1,
          watching: true,
          resume: "codex resume synthetic",
          onEvent: (frame: { type: string }) => w.frames.push(frame),
        })
        await w.terminal.mount(root)
      },
      { run: f.run },
    )
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as { frames: { type: string }[] }).frames.some(
            (frame) => frame.type === "replay-end",
          ),
        ),
      )
      .toBe(true)
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { terminal: { diagnostics(): { backend: string } } }
          ).terminal.diagnostics().backend,
      ),
    ).toMatch(/^(webgpu|webgl2)$/)
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { terminal: { diagnostics(): { cursorBlink: boolean } } }
          ).terminal.diagnostics().cursorBlink,
      ),
    ).toBe(true)
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { terminal: { diagnostics(): { pendingWrites: number } } }
            ).terminal.diagnostics().pendingWrites,
        ),
      )
      .toBe(0)
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const canvas = Array.from(
              document.querySelectorAll<HTMLCanvasElement>(".xterm-screen canvas"),
            ).find((candidate) => candidate.getContext("webgl2"))
            const gl = canvas?.getContext("webgl2")
            if (!canvas || !gl) return 0
            const width = Math.min(canvas.width, 800),
              height = Math.min(canvas.height, 100)
            const pixels = new Uint8Array(width * height * 4)
            gl.readPixels(
              0,
              canvas.height - height,
              width,
              height,
              gl.RGBA,
              gl.UNSIGNED_BYTE,
              pixels,
            )
            const background = pixels.slice(0, 4)
            let ink = 0
            for (let offset = 0; offset < pixels.length; offset += 4)
              if (
                pixels[offset + 3] &&
                Math.abs((pixels[offset] ?? 0) - (background[0] ?? 0)) +
                  Math.abs((pixels[offset + 1] ?? 0) - (background[1] ?? 0)) +
                  Math.abs((pixels[offset + 2] ?? 0) - (background[2] ?? 0)) >
                  40
              )
                ink++
            return ink
          }),
        {
          message:
            "The glyph-sheet rows must contain drawn text; a backend name and cursor are insufficient.",
        },
      )
      .toBeGreaterThan(1000)
    expect(
      inputBytes(f.events).length,
      "Browser replay queries never send extra terminal replies to the PTY",
    ).toBe(initialPtyInput)
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("BODY")
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { terminal: { diagnostics(): { mouseTrackingMode: string } } }
          ).terminal.diagnostics().mouseTrackingMode,
      ),
    ).toBe("none")
    // The copy check needs Chromium's clipboard permissions; WebKit has no grant for them.
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: f.base })
      await page.locator(".xterm-screen").scrollIntoViewIfNeeded()
      const screen = await page.locator(".xterm-screen").boundingBox()
      if (!screen) throw new Error("Terminal screen is unavailable for selection")
      await page.mouse.move(screen.x + 2, screen.y + 10)
      await page.mouse.down()
      await page.mouse.move(screen.x + 250, screen.y + 10, { steps: 12 })
      await page.mouse.up()
      await page.screenshot({ path: info.outputPath("watching-selection.png") })
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (
                window as unknown as { terminal: { diagnostics(): { selectionLength: number } } }
              ).terminal.diagnostics().selectionLength,
          ),
        )
        .toBeGreaterThan(4)
      await page.keyboard.press(process.platform === "darwin" ? "Meta+C" : "Control+Shift+C")
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("Bold")
      expect(
        inputBytes(f.events).length,
        "Copying a watching selection does not send agent input",
      ).toBe(initialPtyInput)
    }
    await page.mouse.click(100, 100)
    await page.keyboard.type("watching cannot type")
    expect(
      inputBytes(f.events).length,
      "Reading or selecting in a watching window cannot send input",
    ).toBe(initialPtyInput)
    await page.locator("#terminal").focus()
    await page.keyboard.press(process.platform === "darwin" ? "Meta+=" : "Control+=")
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { terminal: { diagnostics(): { fontSize: number } } }
            ).terminal.diagnostics().fontSize,
        ),
      )
      .toBe(DEFAULT_FONT_SIZE + 1)
    expect(inputBytes(f.events).length, "Font zoom is local and never reaches the agent").toBe(
      initialPtyInput,
    )
    await page.keyboard.press(process.platform === "darwin" ? "Meta+0" : "Control+0")
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { terminal: { diagnostics(): { fontSize: number } } }
            ).terminal.diagnostics().fontSize,
        ),
      )
      .toBe(DEFAULT_FONT_SIZE)
    await page.evaluate(() => {
      const button = document.createElement("button")
      button.id = "outside-terminal"
      button.textContent = "Outside terminal"
      document.body.append(button)
      button.focus()
    })
    const beforeWatchingResize = await terminalSize(page)
    expect(beforeWatchingResize).toEqual({ cols: 100, rows: 30 })
    await page.evaluate(() =>
      (
        window as unknown as { terminal: { resize(cols: number, rows: number): void } }
      ).terminal.resize(80, 24),
    )
    await page.setViewportSize({ width: 1200, height: 900 })
    for (const width of [1100, 1300, 1200]) await page.setViewportSize({ width, height: 900 })
    await page.waitForTimeout(250)
    expect(await terminalSize(page)).toEqual(beforeWatchingResize)
    expect(
      await page.evaluate(() => (window as unknown as { observerLoops: string[] }).observerLoops),
      "Fitting the terminal never makes the browser report a ResizeObserver loop",
    ).toEqual([])
    await info.attach("glyph-sheet", { body: await page.screenshot(), contentType: "image/png" })
    const fontRequests = await page.evaluate(
      () =>
        performance
          .getEntriesByType("resource")
          .filter((entry) => entry.name.includes("/terminal-fonts/")).length,
    )
    expect(fontRequests).toBe(7)
    const beforeControllerReplay = inputBytes(f.events).length
    const [controlName, controlValue] = f.cookie.split("=") as [string, string]
    await context.addCookies([
      { name: controlName, value: controlValue, url: f.base, httpOnly: true, sameSite: "Strict" },
    ])
    await page.evaluate(async (run) => {
      const path = "/terminal.js"
      const module = await import(path)
      const w = window as unknown as {
        terminal: ReturnType<typeof module.createXtermView>
        frames: { type: string }[]
        viewer?: { canType: boolean; canResize: boolean }
      }
      w.terminal.dispose()
      w.frames = []
      const root = document.querySelector("#terminal") as HTMLElement
      root.replaceChildren()
      w.terminal = module.createXtermView({
        url: `/api/agent-runs/${run}/attach`,
        generation: 1,
        watching: false,
        resume: "codex resume synthetic",
        onEvent: (frame: { type: string }) => w.frames.push(frame),
        onViewer: (viewer: { canType: boolean; canResize: boolean }) => {
          w.viewer = viewer
        },
      })
      await w.terminal.mount(root)
    }, f.run)
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { viewer?: { canType: boolean; canResize: boolean } }).viewer,
        ),
      )
      .toMatchObject({ canType: true, canResize: true })
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as { frames: { type: string }[] }).frames.some(
            (frame) => frame.type === "replay-end",
          ),
        ),
      )
      .toBe(true)
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { terminal: { diagnostics(): { pendingWrites: number } } }
            ).terminal.diagnostics().pendingWrites,
        ),
      )
      .toBe(0)
    expect(
      inputBytes(f.events).length,
      "A controlling viewer also forwards no replay-generated terminal replies",
    ).toBe(beforeControllerReplay)
    await expect(page.locator("#outside-terminal")).toBeFocused()
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { terminal: { diagnostics(): { mouseTrackingMode: string } } }
          ).terminal.diagnostics().mouseTrackingMode,
      ),
    ).toBe("any")
    await page.locator(".xterm-screen").click({ position: { x: 20, y: 20 } })
    await expect(page.locator("textarea")).toBeFocused()
    const typedOffset = inputBytes(f.events).length
    await page.keyboard.type("native-keyboard")
    await expect
      .poll(() => inputBytes(f.events).subarray(typedOffset).toString())
      .toContain("native-keyboard")
    // IME composition and clipboard grants go through Chromium's protocol; WebKit runs the rest.
    if (browserName === "chromium") {
      const cdp = await context.newCDPSession(page)
      const imeOffset = inputBytes(f.events).length
      await cdp.send("Input.imeSetComposition", {
        text: "にほん",
        selectionStart: 3,
        selectionEnd: 3,
      })
      expect(inputBytes(f.events).subarray(imeOffset).toString()).not.toContain("にほん")
      await info.attach("ime-composition", {
        body: await page.screenshot(),
        contentType: "image/png",
      })
      await cdp.send("Input.insertText", { text: "日本語" })
      await expect.poll(() => inputBytes(f.events).subarray(imeOffset).toString()).toBe("日本語")
      await cdp.detach()
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: f.base })
      const paste = "clipboard first line\nclipboard second line"
      await page.evaluate((text) => navigator.clipboard.writeText(text), paste)
      const pasteOffset = inputBytes(f.events).length
      await page.keyboard.press(process.platform === "darwin" ? "Meta+V" : "Control+Shift+V")
      await expect
        .poll(() => inputBytes(f.events).subarray(pasteOffset).toString())
        .toContain(`\x1b[200~${paste}\x1b[201~`)
    }
    const escapeOffset = inputBytes(f.events).length
    await page.keyboard.press("Escape")
    await expect.poll(() => inputBytes(f.events).subarray(escapeOffset).includes(27)).toBe(true)
    expect(JSON.parse(readFileSync(f.hostRecord, "utf8")).status).not.toBe("stopped")
    await page.evaluate(() =>
      (
        window as unknown as { terminal: { resize(cols: number, rows: number): void } }
      ).terminal.resize(80, 24),
    )
    await expect.poll(() => terminalSize(page)).toEqual({ cols: 80, rows: 24 })
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as { frames: { type: string; data?: Uint8Array }[] }).frames
            .filter((frame) => frame.type === "output")
            .map((frame) => new TextDecoder().decode(frame.data))
            .join(""),
        ),
      )
      .toContain("SIZE:80,24")
    await info.attach("native-input", { body: await page.screenshot(), contentType: "image/png" })
    await page.locator("#outside-terminal").focus()
    f.process.stdin.write("\r!noise\r")
    await expect
      .poll(() => readFileSync(f.events, "utf8").includes("synthetic-noise-ready"))
      .toBe(true)
    await page.evaluate(
      async ({ run }) => {
        const path = "/terminal.js"
        const module = await import(path)
        const w = window as unknown as {
          terminal: ReturnType<typeof module.createXtermView>
          frames: { type: string; truncated?: boolean }[]
        }
        w.terminal.dispose()
        w.frames = []
        document.querySelector("#terminal")?.replaceChildren()
        w.terminal = module.createXtermView({
          url: `/api/agent-runs/${run}/attach`,
          generation: 1,
          watching: true,
          resume: "codex resume synthetic",
          onEvent: (frame: { type: string }) => w.frames.push(frame),
        })
        await w.terminal.mount(document.querySelector("#terminal"))
      },
      { run: f.run },
    )
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as { frames: { type: string; truncated?: boolean }[] }).frames.some(
            (frame) => frame.type === "replay-begin" && frame.truncated,
          ),
        ),
      )
      .toBe(true)
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as { frames: { type: string }[] }).frames.some(
            (frame) => frame.type === "replay-end",
          ),
        ),
      )
      .toBe(true)
    await expect(page.locator("#outside-terminal")).toBeFocused()
    expect(external).toEqual([])
    expect(errors).toEqual([])
  } finally {
    await page
      .evaluate(() => (window as unknown as { terminal?: { dispose(): void } }).terminal?.dispose())
      .catch(() => {})
    await f.stop()
    expect(existsSync(f.root), "owned fixture is deleted only after verified host cleanup").toBe(
      false,
    )
  }
})

test("watching scrollback keeps its reading position when new output arrives and can jump to latest", async ({
  page,
  context,
}, info) => {
  test.setTimeout(60000)
  const f = await fixture()
  const [name, value] = f.watchingCookie.split("=") as [string, string]
  await context.addCookies([{ name, value, url: f.base, httpOnly: true, sameSite: "Strict" }])
  try {
    await page.addInitScript(() => {
      type SocketObservation = {
        path: string
        opened: boolean
        messages: number
        bytes: number
        error: boolean
        closed?: { code: number; reason: string; clean: boolean }
      }
      const observations: SocketObservation[] = []
      Object.assign(window, { terminalSocketObservations: observations })
      const NativeSocket = window.WebSocket
      window.WebSocket = class extends NativeSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols)
          const path = new URL(url, location.href).pathname
          if (!/^\/api\/agent-runs\/[^/]+\/attach$/.test(path)) return
          const record: SocketObservation = {
            path,
            opened: false,
            messages: 0,
            bytes: 0,
            error: false,
          }
          observations.push(record)
          if (observations.length > 8) observations.shift()
          this.addEventListener("open", () => {
            record.opened = true
          })
          this.addEventListener("message", (event) => {
            record.messages++
            record.bytes +=
              typeof event.data === "string"
                ? new TextEncoder().encode(event.data).length
                : event.data instanceof ArrayBuffer
                  ? event.data.byteLength
                  : event.data.size
          })
          this.addEventListener("error", () => {
            record.error = true
          })
          this.addEventListener("close", (event) => {
            record.closed = { code: event.code, reason: event.reason, clean: event.wasClean }
          })
        }
      }
    })
    await page.route(`${f.base}/app.js`, (route) =>
      route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
    )
    await page.goto(`${f.base}/?in=app`)
    await page.evaluate(
      async ({ run }) => {
        const path = "/terminal.js",
          module = await import(path)
        const root = document.createElement("div")
        root.id = "terminal"
        root.style.cssText = "width:100%;height:750px"
        document.body.replaceChildren(root)
        const w = window as unknown as {
          terminal: ReturnType<typeof module.createXtermView>
          frames: { type: string; data?: Uint8Array }[]
        }
        w.frames = []
        w.terminal = module.createXtermView({
          url: `/api/agent-runs/${run}/attach`,
          generation: 1,
          watching: true,
          resume: "codex resume synthetic",
          onEvent: (frame: { type: string }) => w.frames.push(frame),
        })
        await w.terminal.mount(root)
      },
      { run: f.run },
    )
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as { frames: { type: string }[] }).frames.some(
            (frame) => frame.type === "replay-end",
          ),
        ),
      )
      .toBe(true)
    f.process.stdin.write("\r!scroll\r")
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as { frames: { type: string; data?: Uint8Array }[] }).frames
            .filter((frame) => frame.type === "output")
            .map((frame) => new TextDecoder().decode(frame.data))
            .join(""),
        ),
      )
      .toContain("SCROLL DONE")
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                terminal: { diagnostics(): { baseY: number; pendingWrites: number } }
              }
            ).terminal.diagnostics().pendingWrites,
        ),
      )
      .toBe(0)
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { terminal: { diagnostics(): { baseY: number } } }
          ).terminal.diagnostics().baseY,
      ),
    ).toBeGreaterThan(0)
    const inputBefore = inputBytes(f.events).length
    await page.locator(".xterm").hover()
    await page.mouse.wheel(0, -400)
    const jump = page.getByRole("button", { name: "Jump to latest" })
    await expect(jump).toBeVisible()
    expect(inputBytes(f.events).length, "Watching scroll never sends PTY mouse input").toBe(
      inputBefore,
    )
    const readingAt = await page.evaluate(
      () =>
        (
          window as unknown as { terminal: { diagnostics(): { viewportY: number } } }
        ).terminal.diagnostics().viewportY,
    )
    f.process.stdin.write("\r!split\r")
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as { frames: { type: string; data?: Uint8Array }[] }).frames
            .filter((frame) => frame.type === "output")
            .map((frame) => new TextDecoder().decode(frame.data))
            .join(""),
        ),
      )
      .toContain("SPLIT:")
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { terminal: { diagnostics(): { pendingWrites: number } } }
            ).terminal.diagnostics().pendingWrites,
        ),
      )
      .toBe(0)
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { terminal: { diagnostics(): { viewportY: number } } }
          ).terminal.diagnostics().viewportY,
      ),
    ).toBe(readingAt)
    await jump.click()
    await expect(jump).toBeHidden()
    await expect.poll(() => page.locator(".xterm-accessibility-tree").textContent()).toContain("💩")
    f.process.stdin.write("\r!noise\r")
    try {
      await expect
        .poll(() => page.locator(".xterm-accessibility-tree").textContent(), {
          message: "A capped output burst must recover its final rendered state through replay",
          timeout: 10000,
        })
        .toContain("NOISE DONE")
    } catch (cause) {
      const browserState = await page
        .evaluate(() => {
          const w = window as unknown as {
            terminal: { diagnostics(): unknown }
            terminalSocketObservations?: unknown[]
            frames: {
              type: string
              data?: Uint8Array
              seq?: number
              epoch?: number
              upTo?: number
              code?: string
              message?: string
            }[]
          }
          const counts: Record<string, number> = {}
          let outputBytes = 0,
            finalLiveOutputReceived = false,
            outputTail = ""
          for (const frame of w.frames) {
            counts[frame.type] = (counts[frame.type] ?? 0) + 1
            if (frame.type === "output" && frame.data) {
              outputBytes += frame.data.byteLength
              outputTail = (outputTail + new TextDecoder().decode(frame.data)).slice(-320)
              finalLiveOutputReceived ||= outputTail.includes("NOISE DONE")
            }
          }
          return {
            terminal: w.terminal.diagnostics(),
            sockets: w.terminalSocketObservations,
            counts,
            outputBytes,
            finalLiveOutputReceived,
            tail: w.frames.slice(-12).map(({ type, seq, epoch, upTo, code, message, data }) => ({
              type,
              seq,
              epoch,
              upTo,
              code,
              message,
              bytes: data?.byteLength,
              text: data ? new TextDecoder().decode(data.subarray(-160)) : undefined,
            })),
            renderedTail: document
              .querySelector(".xterm-accessibility-tree")
              ?.textContent?.slice(-320),
            jumpHidden: (document.querySelector(".q-run-jump") as HTMLButtonElement | null)?.hidden,
          }
        })
        .catch((error) => ({ unavailable: String(error) }))
      const read = (path: string) => {
        try {
          return readFileSync(path, "utf8")
        } catch (error) {
          return String(error)
        }
      }
      let host: unknown
      try {
        const record = JSON.parse(read(f.hostRecord))
        host = {
          status: record.status,
          exitCode: record.exitCode,
          protocol: record.protocol,
          pid: record.pid,
          leadPid: record.lead?.pid,
          cleanupComplete: record.cleanup?.complete,
          error: typeof record.error === "string" ? record.error.slice(-1024) : undefined,
        }
      } catch (error) {
        host = { unavailable: String(error) }
      }
      const witness = { browserState, host, producerTail: read(f.events).slice(-4096) }
      console.error(`Terminal output recovery state: ${JSON.stringify(witness)}`)
      await info
        .attach("terminal-output-recovery-state", {
          body: JSON.stringify(witness, null, 2),
          contentType: "application/json",
        })
        .catch(() => {})
      throw cause
    }
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { terminal: { diagnostics(): { pendingWrites: number } } }
            ).terminal.diagnostics().pendingWrites,
        ),
      )
      .toBe(0)
    f.process.stdin.write("\r!scroll\r")
    await expect
      .poll(() => page.locator(".xterm-accessibility-tree").textContent())
      .toContain("SCROLL DONE")
  } finally {
    await page
      .evaluate(() => (window as unknown as { terminal?: { dispose(): void } }).terminal?.dispose())
      .catch(() => {})
    await f.stop()
    expect(existsSync(f.root)).toBe(false)
  }
})
