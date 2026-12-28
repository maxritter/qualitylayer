import { expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as chrome from "../../scripts/chrome.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { removeOwnedFixtureDirectory } from "../helpers/tmpRepo.ts"

const { removeOwnedChromeProfile, stopOwnedChrome } = chrome

test("notification browser discovery uses the separate testing app and selects a complete matching architecture", () => {
  const root = mkdtempSync(join(tmpdir(), "ql-notification-browser-"))
  const install = (revision: number, arch: string) => {
    const folder = join(
      root,
      `chromium-${revision}`,
      `chrome-mac-${arch}`,
      "Google Chrome for Testing.app",
      "Contents",
      "MacOS",
    )
    mkdirSync(folder, { recursive: true })
    const binary = join(folder, "Google Chrome for Testing")
    writeFileSync(binary, "fixture executable")
    return binary
  }
  try {
    expect(chrome.macChromeForTesting({ PLAYWRIGHT_BROWSERS_PATH: root }, root)).toBeNull()
    const old = install(1000, "arm64")
    const current = install(1248, "arm64")
    const intel = install(1248, "x64")
    mkdirSync(join(root, "chromium-9999"))
    const env = { PLAYWRIGHT_BROWSERS_PATH: root }
    expect(chrome.macChromeForTesting(env, root, "arm64")).toBe(current)
    expect(chrome.macChromeForTesting(env, root, "x64")).toBe(intel)
    rmSync(current)
    expect(chrome.macChromeForTesting(env, root, "arm64")).toBe(old)
    expect(
      chrome.macChromeForTesting({ PLAYWRIGHT_BROWSERS_PATH: join(root, "missing") }, root),
    ).toBeNull()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

for (const stubborn of [false, true]) {
  test.skipIf(stubborn && process.platform === "win32")(
    `owned browser cleanup ${stubborn ? "forces a process that ignores SIGTERM" : "reaps a cooperative process"}`,
    async () => {
      const home = mkdtempSync(join(tmpdir(), "ql-chrome-shutdown-"))
      const child = Bun.spawn(
        [
          process.execPath,
          "-e",
          `${stubborn ? 'process.on("SIGTERM", () => {});' : ""}console.log("ready");setInterval(() => {}, 1000);`,
        ],
        { env: { HOME: home, PATH: process.env.PATH ?? "" }, stdout: "pipe", stderr: "pipe" },
      )
      try {
        const reader = child.stdout.getReader()
        const ready = await reader.read()
        reader.releaseLock()
        expect(new TextDecoder().decode(ready.value)).toContain("ready")
        await stopOwnedChrome(child)
        expect(() => process.kill(child.pid, 0)).toThrow()
        if (stubborn) expect(child.signalCode).toBe("SIGKILL")
      } finally {
        if (child.exitCode === null) {
          child.kill("SIGKILL")
          await child.exited
        }
        rmSync(home, { recursive: true, force: true })
      }
    },
  )
}

test.skipIf(process.platform === "win32")(
  "a helper that outlives its browser's main process is ended with its profile's folder name on its command line",
  async () => {
    const profile = join(tmpdir(), `ql-test-chrome-${crypto.randomUUID().slice(0, 8)}`)
    const helper = Bun.spawn(
      [process.execPath, "-e", "setInterval(() => {}, 1000)", `--user-data-dir=${profile}`],
      { stdout: "ignore", stderr: "ignore" },
    )
    const bystander = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
      stdout: "ignore",
      stderr: "ignore",
    })
    try {
      await chrome.endProfileProcesses(profile)
      const state = await Promise.race([
        helper.exited.then(() => "ended"),
        Bun.sleep(2000).then(() => "left running"),
      ])
      expect(state).toBe("ended")
      expect(bystander.exitCode).toBeNull()
    } finally {
      helper.kill("SIGKILL")
      bystander.kill("SIGKILL")
    }
  },
)

test("the browser close path sends Browser.close before removing its profile", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-chrome-close-protocol-"))
  const metadata = join(root, "owned.json")
  const closed = join(root, "closed.json")
  const binary = fakeExecutable(
    root,
    "chrome-close",
    `
    const profile=process.argv.find(arg=>arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length);
    await Bun.write(${JSON.stringify(metadata)},JSON.stringify({pid:process.pid,profile}));
    const server=Bun.serve({hostname:'127.0.0.1',port:0,fetch(request,server){if(server.upgrade(request))return;return new Response('not found',{status:404})},websocket:{async message(ws,raw){
      const request=JSON.parse(String(raw));
      if(request.method==='Browser.close'){
        await Bun.write(${JSON.stringify(closed)},JSON.stringify({method:request.method,profileExists:await Bun.file(profile+'/Default').exists()}));
        process.exit(0);
      }
      ws.send(JSON.stringify({id:request.id,result:{}}));
    }}});
    await Bun.write(profile+'/Default','owned');
    console.error('DevTools listening on ws://127.0.0.1:'+server.port);
  `,
  )
  let browser: chrome.Browser | undefined
  try {
    browser = await chrome.launchChrome(binary)
    const owned = (await Bun.file(metadata).json()) as { pid: number; profile: string }
    await browser.close()
    await browser.close()
    expect(await Bun.file(closed).json()).toEqual({ method: "Browser.close", profileExists: true })
    expect(existsSync(owned.profile)).toBe(false)
    expect(() => process.kill(owned.pid, 0)).toThrow()
  } finally {
    await browser?.close()
    removeOwnedFixtureDirectory(root)
  }
})

// A fake Chrome that records each launch's profile and exits at once, with a stderr line, until
// `crashes` launches have happened; later launches serve DevTools like the close-path fake above.
function crashingChrome(root: string, launches: string, crashes: number) {
  return fakeExecutable(
    root,
    "chrome-crash",
    `
    import { appendFileSync, existsSync, readFileSync } from 'node:fs';
    const profile=process.argv.find(arg=>arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length);
    const before=existsSync(${JSON.stringify(launches)})?readFileSync(${JSON.stringify(launches)},'utf8').split('\\n').filter(Boolean).length:0;
    appendFileSync(${JSON.stringify(launches)},profile+'\\n');
    if(before<${crashes}){console.error('chrome crashed: launch '+(before+1));process.exit(1)}
    const server=Bun.serve({hostname:'127.0.0.1',port:0,fetch(request,server){if(server.upgrade(request))return;return new Response('not found',{status:404})},websocket:{message(ws,raw){
      const request=JSON.parse(String(raw));
      if(request.method==='Browser.close')process.exit(0);
      ws.send(JSON.stringify({id:request.id,result:{}}));
    }}});
    console.error('DevTools listening on ws://127.0.0.1:'+server.port);
  `,
  )
}

test("a browser that exits during startup is launched again with a fresh profile", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-chrome-retry-"))
  const launches = join(root, "launches.txt")
  const binary = crashingChrome(root, launches, 2)
  let browser: chrome.Browser | undefined
  try {
    browser = await chrome.launchChrome(binary)
    const profiles = (await Bun.file(launches).text()).split("\n").filter(Boolean)
    expect(profiles).toHaveLength(3)
    expect(new Set(profiles).size).toBe(3)
    expect(existsSync(profiles[0] as string)).toBe(false)
    expect(existsSync(profiles[1] as string)).toBe(false)
    await browser.close()
    expect(existsSync(profiles[2] as string)).toBe(false)
  } finally {
    await browser?.close()
    removeOwnedFixtureDirectory(root)
  }
})

test.skipIf(process.platform !== "win32")(
  "a Windows profile locked by an exiting owned descendant is eventually removed",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "ql-chrome-profile-lock-"))
    const profile = mkdtempSync(join(root, "owned-"))
    const child = Bun.spawn(
      [process.execPath, "-e", "console.log('ready');setTimeout(()=>process.exit(0),500)"],
      {
        cwd: profile,
        stdout: "pipe",
        stderr: "ignore",
      },
    )
    try {
      const reader = child.stdout.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toContain("ready")
      reader.releaseLock()
      await removeOwnedChromeProfile(profile)
      expect(existsSync(profile)).toBe(false)
      await child.exited
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL")
      await child.exited
      rmSync(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 })
    }
  },
)
