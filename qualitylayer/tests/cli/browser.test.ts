import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  launcher,
  type Machine,
  needsYou,
  notifier,
  openCockpit,
  openIfClosed,
  openStop,
} from "../../src/cli/browser.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask } from "../../src/core/task/store.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { memCtx } from "../helpers/memCtx.ts"

test("A task asked and approved in its agent opens nothing for a start or a question", async () => {
  const { ctx } = memCtx()
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error("fixture repo missing")
  const task = await createTask(ctx, repo.data, "Quiet terminal task", { answers: "terminal" })
  const url = `http://127.0.0.1:1/#/task/${encodeURIComponent(`${repo.data.id}~${task.slug}`)}`
  expect(await openCockpit(ctx, url)).toBe("no-browser")
  expect(await needsYou(ctx, url, { title: "Your turn", body: "Read the Plan" })).toBe("no-browser")
})

// Where a launcher exists, both reach the App check: with no App running it is unknown.
test.skipIf(process.platform !== "darwin")(
  "A stop's page opens for a task approved in its agent: it is read in the browser",
  async () => {
    const { ctx } = memCtx()
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw new Error("fixture repo missing")
    const task = await createTask(ctx, repo.data, "Terminal task", { answers: "terminal" })
    const url = `http://127.0.0.1:1/#/task/${encodeURIComponent(`${repo.data.id}~${task.slug}`)}`
    expect(await openStop(ctx, url, { title: "Your turn", body: "Read the Plan" })).toBe("unknown")
  },
)

test("No page opens where the browser is switched off", async () => {
  const { ctx } = memCtx({ env: { QUALITYLAYER_NO_BROWSER: "1" } })
  const what = { title: "Your turn", body: "Read the Plan" }
  expect(await openStop(ctx, "http://127.0.0.1:1/#/task/x", what)).toBe("no-browser")
})

test.skipIf(process.platform !== "darwin")(
  "A task answered in its agent but approved in the App still opens the App for its approvals",
  async () => {
    const { ctx } = memCtx()
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw new Error("fixture repo missing")
    const task = await createTask(ctx, repo.data, "Split task", {
      answers: "terminal",
      approvals: "app",
    })
    const url = `http://127.0.0.1:1/#/task/${encodeURIComponent(`${repo.data.id}~${task.slug}`)}`
    expect(await needsYou(ctx, url, { title: "Your turn", body: "Read the Plan" })).toBe("unknown")
  },
)

const machine = (
  os: NodeJS.Platform,
  vars: Record<string, string> = {},
  commands: string[] = [],
  release = "",
  files: string[] = [],
): Machine => ({
  os,
  release,
  env: { cwd: () => "/", get: (name) => vars[name] },
  has: (command) => commands.includes(command),
  exists: (path) => files.includes(path),
})

test.skipIf(process.platform !== "darwin")(
  "explicit browser opens await and reap the launcher before reporting success or failure",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "ql-browser-child-"))
    try {
      const bin = join(root, "bin")
      mkdirSync(bin)
      fakeExecutable(
        bin,
        "open",
        'await Bun.sleep(100); await Bun.write(process.env.QL_BROWSER_MARKER!, "complete"); process.exit(Number(process.env.QL_BROWSER_EXIT));',
      )
      const source = fileURLToPath(new URL("../../src/cli/browser.ts", import.meta.url))
      const script = join(root, "probe.ts")
      await Bun.write(
        script,
        // A plain string: console.log colours a boolean when the environment forces colour.
        `import { openInBrowser } from ${JSON.stringify(source)}; process.stdout.write(String(await openInBrowser({get:(name:string)=>process.env[name],cwd:()=>process.cwd()}, "http://127.0.0.1:9/fixture")));`,
      )
      for (const code of [0, 7]) {
        const marker = join(root, `marker-${code}`)
        const child = Bun.spawn([process.execPath, script], {
          env: {
            ...process.env,
            PATH: `${bin}:/usr/bin:/bin`,
            CI: "",
            QUALITYLAYER_NO_BROWSER: "",
            SSH_TTY: "",
            SSH_CONNECTION: "",
            SSH_CLIENT: "",
            VSCODE_BROWSER: "",
            BROWSER: "",
            QL_BROWSER_MARKER: marker,
            QL_BROWSER_EXIT: String(code),
          },
          stdout: "pipe",
          stderr: "pipe",
          timeout: 8000,
        })
        const output = await new Response(child.stdout).text()
        expect(await child.exited).toBe(0)
        expect(output.trim()).toBe(String(code === 0))
        expect(existsSync(marker)).toBe(true)
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
)

describe("the browser launcher", () => {
  test("each supported system opens its default browser", () => {
    expect(launcher(machine("darwin"))).toEqual(["open"])
    expect(launcher(machine("linux", { DISPLAY: ":0" }))).toEqual(["xdg-open"])
    expect(launcher(machine("linux", { WAYLAND_DISPLAY: "wayland-0" }))).toEqual(["xdg-open"])
    // WSL hands the link to Windows: wslview when it is there, else Explorer.
    expect(launcher(machine("linux", { WSL_DISTRO_NAME: "Ubuntu" }, ["wslview"]))).toEqual([
      "wslview",
    ])
    expect(launcher(machine("linux", {}, [], "5.15.153.1-microsoft-standard-WSL2"))).toEqual([
      "explorer.exe",
    ])
  })

  test("nothing opens where no one would see it, or when switched off", () => {
    expect(launcher(machine("linux"))).toBeNull()
    expect(launcher(machine("darwin", { SSH_CONNECTION: "10.0.0.2 5000 10.0.0.1 22" }))).toBeNull()
    expect(launcher(machine("darwin", { CI: "true" }))).toBeNull()
    // A container opens nothing itself: the link is forwarded to the person's own browser.
    expect(launcher(machine("linux", { DISPLAY: ":0" }, [], "", ["/.dockerenv"]))).toBeNull()
    // SSH wins over WSL, as it did before.
    expect(
      launcher(machine("linux", { SSH_TTY: "/dev/pts/1", WSL_DISTRO_NAME: "Ubuntu" }, ["wslview"])),
    ).toBeNull()
    expect(launcher(machine("darwin", { QUALITYLAYER_NO_BROWSER: "1" }))).toBeNull()
  })

  test("a VS Code remote window's link helper opens the link in the person's own browser", () => {
    const helper = "/vscode/vscode-server/bin/linux-arm64/6d62b1d5/bin/helpers/browser.sh"
    const vscode = { BROWSER: helper, REMOTE_CONTAINERS: "true" }
    expect(launcher(machine("linux", vscode, [], "", ["/.dockerenv", helper]))).toEqual([helper])
    expect(
      launcher(
        machine("linux", { ...vscode, SSH_CONNECTION: "10.0.0.2 5000 10.0.0.1 22" }, [], "", [
          helper,
        ]),
      ),
    ).toEqual([helper])
    // A helper of an editor that was updated away, another $BROWSER, or switched off: as before.
    expect(launcher(machine("linux", vscode, [], "", ["/.dockerenv"]))).toBeNull()
    expect(
      launcher(machine("linux", { BROWSER: "/usr/bin/w3m" }, [], "", ["/usr/bin/w3m"])),
    ).toBeNull()
    expect(
      launcher(machine("linux", { ...vscode, QUALITYLAYER_NO_BROWSER: "1" }, [], "", [helper])),
    ).toBeNull()
  })
})

describe("opening the Cockpit for a gate", () => {
  function world(tabs: number | null) {
    let marker: number | null = null
    const opened: string[] = []
    const deps = (now: number) => ({
      tabs: async () => tabs,
      open: (url: string) => {
        opened.push(url)
        return true
      },
      now,
      lastOpened: async () => marker,
      remember: async (at: number) => {
        marker = at
      },
    })
    return { deps, opened }
  }

  test("with no page open, it opens one", async () => {
    const { deps, opened } = world(0)
    expect(await openIfClosed(deps(1_000), "http://127.0.0.1:1/x")).toBe("opened")
    expect(opened).toEqual(["http://127.0.0.1:1/x"])
  })

  test("with a page open, it opens none: that page shows the gate", async () => {
    const { deps, opened } = world(1)
    expect(await openIfClosed(deps(1_000), "http://127.0.0.1:1/x")).toBe("page-open")
    expect(opened).toEqual([])
  })

  test("a second gate before the first page connected opens nothing, a later one does", async () => {
    const { deps, opened } = world(0)
    await openIfClosed(deps(1_000), "http://127.0.0.1:1/a")
    expect(await openIfClosed(deps(1_000 + 30_000), "http://127.0.0.1:1/b")).toBe("just-opened")
    expect(await openIfClosed(deps(1_000 + 91_000), "http://127.0.0.1:1/c")).toBe("opened")
    expect(opened).toEqual(["http://127.0.0.1:1/a", "http://127.0.0.1:1/c"])
  })

  test("a page that opened counts as opened, whether or not that could be noted", async () => {
    const { deps } = world(0)
    const unnoted = { ...deps(1_000), remember: () => Promise.reject(new Error("disk full")) }
    expect(await openIfClosed(unnoted, "http://127.0.0.1:1/x")).toBe("opened")
  })

  test("when the Cockpit cannot say, it opens none rather than risk a second window", async () => {
    const { deps, opened } = world(null)
    expect(await openIfClosed(deps(1_000), "http://127.0.0.1:1/x")).toBe("unknown")
    expect(opened).toEqual([])
  })
})

describe("the desktop notification for a gate", () => {
  test("macOS shows it in Notification Center, a quote in the title stays text", () => {
    const command = notifier(machine("darwin"), 'Fix "login"', "review 01-plan.md")
    expect(command?.slice(0, 2)).toEqual(["osascript", "-e"])
    expect(command?.[2]).toBe(
      'display notification "review 01-plan.md" with title "Fix \\"login\\""',
    )
  })

  test("Linux uses notify-send where it is installed, and nothing shows where no one would see it", () => {
    expect(notifier(machine("linux", { DISPLAY: ":0" }, ["notify-send"]), "t", "b")).toEqual([
      "notify-send",
      "--app-name=QualityLayer",
      "t",
      "b",
    ])
    expect(notifier(machine("linux", { DISPLAY: ":0" }), "t", "b")).toBeNull()
    expect(notifier(machine("darwin", { SSH_TTY: "/dev/ttys001" }), "t", "b")).toBeNull()
    expect(notifier(machine("darwin", { QUALITYLAYER_NO_BROWSER: "1" }), "t", "b")).toBeNull()
  })
})
