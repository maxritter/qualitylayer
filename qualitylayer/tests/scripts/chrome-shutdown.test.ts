import { expect, spyOn, test } from "bun:test"
import * as fs from "node:fs"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as chrome from "../../scripts/chrome.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { removeOwnedFixtureDirectory } from "../helpers/tmpRepo.ts"

const { removeClosedChromeProfile, removeOwnedChromeProfile, stopOwnedChrome } = chrome

test("macOS browser discovery isolates CI and local browsers while preserving explicit overrides", () => {
  const root = mkdtempSync(join(tmpdir(), "ql-chrome-ci-discovery-"))
  const cache = join(root, "browser-cache")
  const shell = join(
    cache,
    "chromium_headless_shell-1248",
    `chrome-headless-shell-mac-${process.arch}`,
    "chrome-headless-shell",
  )
  const full = join(
    cache,
    "chromium-1248",
    `chrome-mac-${process.arch}`,
    "Google Chrome for Testing.app",
    "Contents",
    "MacOS",
    "Google Chrome for Testing",
  )
  const explicit = join(root, "explicit-browser")
  for (const path of [shell, full, explicit]) {
    mkdirSync(join(path, ".."), { recursive: true })
    writeFileSync(path, "controlled installed browser fixture")
  }
  const discover = (ci: string | undefined, override?: string) => {
    const result = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        `Object.defineProperty(process,"platform",{value:"darwin"});
const {findChrome}=await import(${JSON.stringify(join(import.meta.dir, "../../scripts/chrome.ts"))});
console.log(JSON.stringify({normal:findChrome(),full:findChrome({full:true})}));`,
      ],
      {
        env: {
          HOME: root,
          TMPDIR: root,
          PATH: process.env.PATH ?? "",
          PLAYWRIGHT_BROWSERS_PATH: cache,
          ...(ci === undefined ? {} : { CI: ci }),
          ...(override === undefined ? {} : { CHROME_PATH: override }),
        },
        stdout: "pipe",
        stderr: "pipe",
        timeout: 5000,
      },
    )
    expect(result.stderr.toString()).toBe("")
    expect(result.exitCode).toBe(0)
    return JSON.parse(result.stdout.toString()) as { normal: string | null; full: string | null }
  }
  try {
    for (const ci of [
      undefined,
      "",
      "false",
      "FALSE",
      " FaLsE ",
      "true",
      "1",
      "0",
      "yes",
      "off",
      " ",
    ])
      expect(discover(ci)).toEqual({ normal: shell, full })
    for (const ci of ["false", "true"])
      expect(discover(ci, explicit)).toEqual({ normal: explicit, full: explicit })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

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

test("macOS browser discovery uses a headless shell, respects its cache, and ignores incomplete installs", () => {
  const root = mkdtempSync(join(tmpdir(), "ql-headless-discovery-"))
  const cache = join(root, "browser-cache")
  const install = (revision: number, arch: string) => {
    const folder = join(
      cache,
      `chromium_headless_shell-${revision}`,
      `chrome-headless-shell-mac-${arch}`,
    )
    mkdirSync(folder, { recursive: true })
    const binary = join(folder, "chrome-headless-shell")
    writeFileSync(binary, "fixture executable")
    return binary
  }
  try {
    expect(chrome.macHeadlessShell({}, root)).toBeNull()
    const old = install(1000, "arm64")
    const current = install(1248, "arm64")
    const intel = install(1248, "x64")
    mkdirSync(join(cache, "chromium_headless_shell-9999"))
    const env = { PLAYWRIGHT_BROWSERS_PATH: cache }
    expect(chrome.macHeadlessShell(env, root, "arm64")).toBe(current)
    expect(chrome.macHeadlessShell(env, root, "x64")).toBe(intel)
    rmSync(current)
    expect(chrome.macHeadlessShell(env, root, "arm64")).toBe(old)
    expect(
      chrome.macHeadlessShell({ PLAYWRIGHT_BROWSERS_PATH: join(root, "missing") }, root),
    ).toBeNull()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("the DevTools address is read even when the browser colours its stderr", () => {
  const esc = String.fromCharCode(27)
  expect(
    chrome.devtoolsAddress(
      `${esc}[0m${esc}[31mDevTools listening on ws://127.0.0.1:61878${esc}[0m\n`,
    ),
  ).toBe("ws://127.0.0.1:61878")
  expect(
    chrome.devtoolsAddress(
      "DevTools listening on ws://127.0.0.1:9222/devtools/browser/ab12-cd34\n",
    ),
  ).toBe("ws://127.0.0.1:9222/devtools/browser/ab12-cd34")
  expect(chrome.devtoolsAddress("DevTools listening on ws://127.0.0.1:92")).toBeNull()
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

test("an already exited owned process is never signalled again", async () => {
  const child = Bun.spawn([process.execPath, "-e", "process.exit(0)"], {
    stdout: "ignore",
    stderr: "ignore",
  })
  await child.exited
  let signals = 0
  await stopOwnedChrome({
    exited: child.exited,
    kill() {
      signals++
      throw Object.assign(new Error("already exited"), { code: "EPERM" })
    },
  })
  expect(signals).toBe(0)
})

test("graceful shutdown exits only the owned process before fallback signals", async () => {
  const owned = Bun.spawn(
    [
      process.execPath,
      "-e",
      "process.stdin.on('data',()=>process.exit(0));console.log('ready');setInterval(()=>{},1000)",
    ],
    {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    },
  )
  const other = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
    stdout: "ignore",
    stderr: "ignore",
  })
  let signals = 0
  try {
    const reader = owned.stdout.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("ready")
    reader.releaseLock()
    await stopOwnedChrome(
      {
        exited: owned.exited,
        kill(signal) {
          signals++
          owned.kill(signal)
        },
      },
      () => {
        owned.stdin.write("close\n")
        owned.stdin.flush()
      },
    )
    expect(signals).toBe(0)
    expect(owned.exitCode).toBe(0)
    expect(other.exitCode).toBeNull()
    expect(() => process.kill(other.pid, 0)).not.toThrow()
  } finally {
    for (const child of [owned, other]) {
      if (child.exitCode === null) child.kill("SIGKILL")
      await child.exited
    }
  }
})

test("a refused signal for a still live owned process remains an error", async () => {
  await expect(
    stopOwnedChrome({
      exited: new Promise<number>(() => {}),
      kill() {
        throw Object.assign(new Error("owned signal refused"), { code: "EPERM" })
      },
    }),
  ).rejects.toThrow("owned signal refused")
})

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

test("a browser that always exits during startup fails after three launches, naming its stderr", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-chrome-retry-"))
  const launches = join(root, "launches.txt")
  const binary = crashingChrome(root, launches, 99)
  try {
    const failure = await chrome.launchChrome(binary).then(
      () => null,
      (error: Error) => error,
    )
    expect(failure?.message).toContain("Chrome exited before giving a DevTools address")
    expect(failure?.message).toContain("chrome crashed: launch 3")
    const profiles = (await Bun.file(launches).text()).split("\n").filter(Boolean)
    expect(profiles).toHaveLength(3)
    for (const profile of profiles) expect(existsSync(profile)).toBe(false)
  } finally {
    removeOwnedFixtureDirectory(root)
  }
})

test("Windows profile removal retries transient locks without touching a sibling", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-chrome-profile-"))
  const profile = mkdtempSync(join(root, "owned-"))
  const sibling = mkdtempSync(join(root, "other-"))
  const remove = fs.rmSync
  let attempts = 0
  const spy = spyOn(fs, "rmSync").mockImplementation((path, options) => {
    expect(path).toBe(profile)
    expect(options).toEqual({ recursive: true, force: true })
    if (++attempts < 3)
      throw Object.assign(new Error("owned child is still exiting"), { code: "EBUSY" })
    remove(path, options)
  })
  try {
    await removeOwnedChromeProfile(profile, true)
    expect(spy).toHaveBeenCalledTimes(3)
    expect(existsSync(profile)).toBe(false)
    expect(existsSync(sibling)).toBe(true)
  } finally {
    spy.mockRestore()
    rmSync(root, { recursive: true, force: true })
  }
})

test("exhausted native Windows profile retries remain a cleanup error", async () => {
  const locked = Object.assign(new Error("profile still locked"), { code: "EPERM" })
  const spy = spyOn(fs, "rmSync").mockImplementation(() => {
    throw locked
  })
  try {
    await expect(removeOwnedChromeProfile("owned-profile", true)).rejects.toBe(locked)
    expect(spy).toHaveBeenCalledTimes(7)
  } finally {
    spy.mockRestore()
  }
})

test("a stopped browser's profile that stays locked is named in the error with the lock's cause", async () => {
  const locked = Object.assign(new Error("profile still locked"), { code: "EBUSY" })
  const spy = spyOn(fs, "rmSync").mockImplementation(() => {
    throw locked
  })
  try {
    const failure = await removeClosedChromeProfile("C:\\Temp\\ql-test-chrome-AbC123", true).then(
      () => null,
      (error: Error) => error,
    )
    expect(failure?.message).toContain("ql-test-chrome-AbC123")
    expect(failure?.message).toContain("stayed locked after the browser closed (EBUSY)")
    expect(failure?.cause).toBe(locked)
    // Two rounds of removeOwnedChromeProfile's seven attempts: before and after ending the profile's processes.
    expect(spy).toHaveBeenCalledTimes(14)
  } finally {
    spy.mockRestore()
  }
})

test("a stopped browser's profile on another system is removed once and its error passes through", async () => {
  const locked = Object.assign(new Error("not Windows"), { code: "EBUSY" })
  const spy = spyOn(fs, "rmSync").mockImplementation(() => {
    throw locked
  })
  try {
    await expect(removeClosedChromeProfile("owned-profile", false)).rejects.toBe(locked)
    expect(spy).toHaveBeenCalledTimes(1)
  } finally {
    spy.mockRestore()
  }
})

test("unrelated profile removal errors are never retried", async () => {
  let attempts = 0
  const denied = Object.assign(new Error("not a transient lock"), { code: "EACCES" })
  const spy = spyOn(fs, "rmSync").mockImplementation(() => {
    attempts++
    throw denied
  })
  try {
    await expect(removeOwnedChromeProfile("owned-profile", true)).rejects.toBe(denied)
    expect(attempts).toBe(1)
  } finally {
    spy.mockRestore()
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
