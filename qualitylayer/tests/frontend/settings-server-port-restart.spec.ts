// Settings › About › Server on the built server: change the port, Restart, and the browser tab reaches
// the same server on the new port (its sign-in carries over), while the old port goes quiet. The demo
// lane (settings-server-port.spec.ts) draws every state; only this one moves a real server.

import { type ChildProcess, spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { createServer } from "node:net"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { test as base, expect } from "@playwright/test"
import {
  builtAppBinary,
  removeBuiltAppRoot,
  withBuiltAppProcess,
} from "../helpers/built-app-process.ts"
import { type BuiltApp, openBuiltApp } from "./fixtures.ts"

const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })
}

type Lock = { pid: number; port: number; token: string }

type Server = {
  base: string
  first: number
  pair(): Promise<string>
  /** The replacement a restart starts is not this fixture's child: it is ended here. */
  lock(): Lock
  stop(): Promise<void>
}

/** The built binary serving a temp home whose setting names a free port; no `--port`, as the App starts it. */
async function start(): Promise<Server> {
  const binary = builtAppBinary(APP_ROOT)
  const made = spawnSync("bun", [join(APP_ROOT, "tests", "helpers", "fleet.ts"), "--tasks", "1"], {
    cwd: APP_ROOT,
    encoding: "utf8",
    timeout: 240_000,
  })
  if (made.status !== 0) throw new Error(`the fleet was not written: ${made.stderr || made.stdout}`)
  const fleet = JSON.parse(made.stdout.trim().split("\n").at(-1) as string) as {
    root: string
    repo: string
    home: string
    env: Record<string, string>
  }
  const first = await freePort()
  const saved = spawnSync(binary, ["settings", "set", "cockpit.port", String(first)], {
    cwd: fleet.repo,
    env: fleet.env,
    encoding: "utf8",
  })
  if (saved.status !== 0) throw new Error(`the port was not saved: ${saved.stdout}`)
  const lockPath = join(fleet.home, ".qualitylayer", "cockpit.lock")
  const readLock = (): Lock => JSON.parse(readFileSync(lockPath, "utf8")) as Lock
  return withBuiltAppProcess(binary, ["serve"], fleet, async (server: ChildProcess, stop) => {
    let lock: Lock | null = null
    for (let n = 0; n < 200 && lock === null; n++) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      if (server.exitCode !== null) throw new Error("the server exited")
      try {
        const found = readLock()
        if (found.pid === server.pid) lock = found
      } catch {}
    }
    if (lock === null) throw new Error("the server wrote no lock")
    const base = `http://127.0.0.1:${lock.port}`
    const token = lock.token
    return {
      base,
      first,
      lock: readLock,
      pair: async () => {
        const paired = await fetch(`${base}/api/pair`, {
          method: "POST",
          headers: {
            "x-qualitylayer-token": token,
            origin: base,
            "content-type": "application/json",
          },
          body: "{}",
        })
        const code = ((await paired.json()) as { code?: string }).code
        if (typeof code !== "string") throw new Error("the server gave no pairing code")
        return `${base}/pair/${code}`
      },
      stop: async () => {
        // The replacement lives in its own session: end it before the folders go. The server this
        // fixture started has already ended itself then, so only the folders are left to remove.
        let replaced = false
        try {
          const now = readLock()
          if (now.pid !== server.pid) {
            replaced = true
            process.kill(now.pid, "SIGTERM")
            for (let n = 0; n < 100; n++) {
              try {
                process.kill(now.pid, 0)
              } catch {
                break
              }
              await new Promise((resolve) => setTimeout(resolve, 50))
            }
          }
        } catch {}
        if (replaced || server.exitCode !== null) await removeBuiltAppRoot(fleet.root)
        else await stop()
      },
    }
  })
}

const test = base.extend<{ app: Server }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures a function needs from its first parameter
  app: async ({}, use) => {
    const app = await start()
    try {
      await use(app)
    } finally {
      await app.stop()
    }
  },
})

test.describe.configure({ timeout: 240_000 })

test("a restart from Settings moves the server and the tab follows it to the new port", async ({
  page,
  app,
}) => {
  // Only `pair` is read by the helper; the fleet titles are not needed here.
  await openBuiltApp(page, { ...app, pair: await app.pair() } as unknown as BuiltApp)
  await page.goto(`${app.base}/#/settings/about`)

  const group = page.getByTestId("server-port")
  await expect(group.getByTestId("server-port-url")).toHaveText(app.base)
  await expect(group.getByTestId("server-port-fell")).toHaveCount(0)

  const next = await freePort()
  await group.getByTestId("server-port-input").fill(String(next))
  await group.getByRole("button", { name: `Restart on ${next}` }).click()

  const open = group.getByTestId("server-port-open")
  await expect(open).toHaveText(`Open on ${next}`, { timeout: 60_000 })
  await open.click()

  // The same browser, now on the new origin: still signed in, on the same page, showing the new port.
  await expect(page).toHaveURL(new RegExp(`127\\.0\\.0\\.1:${next}/`))
  const moved = page.getByTestId("server-port")
  await expect(moved.getByTestId("server-port-url")).toHaveText(`http://127.0.0.1:${next}`)
  await expect(moved.getByTestId("server-port-fell")).toHaveCount(0)
  expect((await moved.getByTestId("server-port-input").inputValue()).trim()).toBe(String(next))

  // The old port answers nobody any more.
  await expect(fetch(`http://127.0.0.1:${app.first}/`)).rejects.toThrow()
  expect(app.lock().port).toBe(next)
})
