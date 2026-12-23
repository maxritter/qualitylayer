// What the steps that drive the real page share: this computer as a running server of the built
// QualityLayer (one project and one task, its ssh config the run's), a browser
// with a throwaway profile signed in to it, and the evidence a step writes. This computer's server
// reaches the containers only through the system's ssh, as in the steps that ask its routes; the
// browser reaches only loopback addresses.

import { spawn } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  type BrowserContext,
  chromium,
  type ElementHandle,
  type Frame,
  type Page,
} from "@playwright/test"
import { macHeadlessShell } from "../../../scripts/chrome.ts"
import { TOUR_CONTENT_REVISION } from "../../../src/ui/tour/session.ts"
import { type Box, OFFLINE } from "./machine.ts"
import { SILENT_VERSION } from "./silent-page.ts"
import { addingComputer } from "./steps-add.ts"
import { boxOf, must, type Near, type World } from "./world.ts"

const ROOT = join(import.meta.dir, "..", "..", "..")

export type MachineRow = {
  id: string
  name: string
  target: string
  state: string
  since: number
  port?: number
  reason?: string
  version?: string
}

/** This computer as a running server and a browser signed in to it. */
export type Computer = {
  /** This computer's page address. */
  base: string
  /** This computer's server key: only the proof's own calls carry it; the browser never does. */
  token: string
  near: Near
  /** The ssh config this computer's server runs with. */
  config: string
  context: BrowserContext
  page: Page
  /** The name of this computer's own project folder and its one task. */
  local: { project: string; task: string }
  /** A call to this computer's server with its key. */
  api(path: string, init?: { method?: string; body?: unknown }): Promise<Response>
  machines(): Promise<MachineRow[]>
  /** The page's address, as a person's link or the back button changes it. */
  go(hash: string): Promise<void>
  /** The page of a machine inside this computer's page, once it is in the page. */
  frame(id: string): Promise<Frame>
  stop(): Promise<void>
}

export async function eventually(
  what: string,
  check: () => Promise<boolean>,
  ms: number,
): Promise<void> {
  const end = Date.now() + ms
  let last: unknown
  while (Date.now() < end) {
    try {
      if (await check()) return
    } catch (error) {
      last = error
    }
    await Bun.sleep(250)
  }
  throw new Error(
    `${what} did not come within ${Math.round(ms / 1000)} s${last === undefined ? "" : ` (${String(last).split("\n")[0]})`}`,
  )
}

/** A port nothing listens on. */
export function freePort(): number {
  const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })
  const port = probe.port
  probe.stop(true)
  return port
}

let hostBinary: string | undefined

/** The built QualityLayer of this system, with the version of the run's release mirror; built once per run. */
function builtHere(world: World, version: string): string {
  if (hostBinary !== undefined) return hostBinary
  const out = join(
    world.scratch,
    "host",
    process.platform === "win32" ? "qualitylayer.exe" : "qualitylayer",
  )
  const built = Bun.spawnSync(["bun", "run", "scripts/build/build.ts", "--out", out], {
    cwd: ROOT,
    env: { ...process.env, QUALITYLAYER_VERSION: version },
    stdout: "ignore",
    stderr: "inherit",
  })
  if (built.exitCode !== 0) throw new Error("building QualityLayer for this computer failed")
  hostBinary = out
  return out
}

/** Say something in a page that records every notification it is asked to show, and grants the permission. */
const NOTIFICATION_SPY = `(() => {
  const told = []
  window.__told = told
  function Notice(title, options) {
    const shown = { title, body: (options && options.body) || "", onclick: null, close() {} }
    told.push(shown)
    return shown
  }
  Notice.permission = "granted"
  Notice.requestPermission = () => Promise.resolve("granted")
  window.Notification = Notice
})()`

const SEEN_TOUR = `try{localStorage.setItem('ql-tour-content-revision-v1',${JSON.stringify(TOUR_CONTENT_REVISION)})}catch{}`

/** A repository of this computer with one task, so that its own project is not the machine's. */
function localProject(near: Near, binary: string, env: Record<string, string>): string {
  const repo = join(near.root, "local-app")
  mkdirSync(repo, { recursive: true })
  const git = (...args: string[]) => {
    const ran = Bun.spawnSync(["git", ...args], { cwd: repo, env, stdout: "pipe", stderr: "pipe" })
    must(ran.exitCode === 0, `git ${args.join(" ")} failed: ${ran.stderr.toString()}`)
  }
  git("init", "-q", "-b", "main")
  git("config", "user.email", "proof@example.invalid")
  git("config", "user.name", "Proof")
  writeFileSync(join(repo, "README.md"), "# local-app\n")
  git("add", ".")
  git("commit", "-q", "-m", "init")
  const made = Bun.spawnSync(
    [binary, "task", "start", "change this computer", "--title", "Change this computer", "--json"],
    { cwd: repo, env, stdout: "pipe", stderr: "pipe" },
  )
  must(
    made.exitCode === 0,
    `this computer's task could not be made: ${made.stdout.toString()}${made.stderr.toString()}`,
  )
  return repo
}

/**
 * What this computer's server and its commands run with: a home of its own, the run's ssh config
 * and installer, and the closed addresses for every service of the real world.
 */
function environment(near: Near, box: Box, sshConfig: string): Record<string, string> {
  return {
    HOME: near.root,
    QUALITYLAYER_HOME: near.home,
    PATH: process.env.PATH ?? "",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    QUALITYLAYER_NO_COCKPIT: "1",
    QUALITYLAYER_NO_BROWSER: "1",
    QUALITYLAYER_SESSION_BINARY: "off",
    QUALITYLAYER_SSH_CONFIG: sshConfig,
    ...Object.fromEntries(OFFLINE.map((one) => one.split("=") as [string, string])),
    // The code-quality tools are downloaded from GitHub when this server wants them: not in a proof.
    QUALITYLAYER_QLTY_RELEASE_BASE: "http://127.0.0.1:9",
    QUALITYLAYER_SCANNER_RELEASE_BASE: "http://127.0.0.1:9",
    ...box.installer,
  }
}

const computers = new WeakMap<World, Promise<Computer>>()

/** This computer for the steps of a container: started on the first call, ended with the container. */
export function computerOf(world: World): Promise<Computer> {
  const known = computers.get(world)
  if (known !== undefined) return known
  const starting = start(world)
  computers.set(world, starting)
  return starting
}

/**
 * The second container: only an ssh server and the page that never confirms a switcher, which a
 * stand-in of `qualitylayer app ensure` starts and names the way the real command does.
 */
async function silentMachine(world: World) {
  const second = await world.second?.()
  if (second === undefined)
    throw new Error("these steps need a second container (--machine docker)")
  const page = second.box.program("silent-page.ts")
  const stub = [
    "#!/bin/sh",
    'case "$*" in',
    `  "app ensure --for-machine --json") exec ${page} ensure ;;`,
    `  "app ensure --not-for-machine --json") echo '{"ok":true}' ;;`,
    `  "--version") echo ${SILENT_VERSION} ;;`,
    '  *) echo "this machine has no QualityLayer, only a page that never confirms a switcher" >&2; exit 1 ;;',
    "esac",
    "",
  ].join("\n")
  const placed = second.box.asRoot(
    "install -d -o dev -g dev /home/dev/.qualitylayer/bin && cat > /home/dev/.qualitylayer/bin/qualitylayer && chmod 755 /home/dev/.qualitylayer/bin/qualitylayer && chown dev:dev /home/dev/.qualitylayer/bin/qualitylayer",
    stub,
  )
  must(placed.code === 0, `the second machine's stand-in could not be placed: ${placed.text}`)
  return second
}

/** The ssh config this computer's server uses: the first container's hosts and the second container's. */
async function sshConfigOf(world: World): Promise<string> {
  const second = await silentMachine(world)
  const config = join(world.scratch, "ssh_config-page")
  writeFileSync(
    config,
    world.block("ql-proof-box", "id", "box") +
      world.block("ql-proof-refused", "refused", "box") +
      second.block("ql-proof-silent"),
  )
  return config
}

async function start(world: World): Promise<Computer> {
  const box = boxOf(world)
  const near = await addingComputer(world, "page")
  const binary = builtHere(world, box.version)
  const config = await sshConfigOf(world)
  const env = environment(near, box, config)
  const repo = localProject(near, binary, env)
  const server = spawn(binary, ["serve", "--port", String(freePort())], {
    cwd: repo,
    env,
    stdio: ["ignore", "ignore", "pipe"],
  })
  const said: string[] = []
  server.stderr.on("data", (chunk: Buffer) => said.push(String(chunk)))
  let lock: { port: number; token: string } | undefined
  await eventually(
    "this computer's server",
    async () => {
      try {
        lock = JSON.parse(readFileSync(join(near.home, "cockpit.lock"), "utf8"))
      } catch {
        return false
      }
      return lock !== undefined
    },
    60_000,
  )
  if (lock === undefined) throw new Error("this computer's server wrote no lock")
  const base = `http://127.0.0.1:${lock.port}`
  const token = lock.token
  const api: Computer["api"] = (path, init = {}) =>
    fetch(`${base}${path}`, {
      method: init.method ?? "GET",
      headers: {
        "x-qualitylayer-token": token,
        origin: base,
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })

  // A browser with a profile of its own in this run's folder, which reaches loopback addresses only.
  const executablePath = process.env.QUALITYLAYER_UI_CHROME_PATH ?? macHeadlessShell() ?? undefined
  const context = await chromium.launchPersistentContext(join(world.scratch, "chrome-profile"), {
    executablePath,
    viewport: { width: 1440, height: 900 },
    locale: "en-US",
    serviceWorkers: "block",
    args: [
      "--disable-background-networking",
      "--disable-sync",
      "--use-mock-keychain",
      "--password-store=basic",
    ],
  })
  context.setDefaultTimeout(60_000)
  await context.route("**/*", (route) => {
    const { hostname } = new URL(route.request().url())
    return ["127.0.0.1", "localhost", "[::1]"].includes(hostname) ? route.continue() : route.abort()
  })
  await context.addInitScript(SEEN_TOUR)
  await context.addInitScript(NOTIFICATION_SPY)
  const page = context.pages()[0] ?? (await context.newPage())

  const paired = await api("/api/pair", { method: "POST", body: {} })
  const { code } = (await paired.json()) as { code: string }
  await page.goto(`${base}/pair/${code}`)
  await enterApp(page)

  const computer: Computer = {
    base,
    token,
    near,
    config,
    context,
    page,
    local: { project: "local-app", task: "Change this computer" },
    api,
    async machines() {
      const listed = await api("/api/machines")
      return ((await listed.json()) as { machines: MachineRow[] }).machines
    },
    async go(hash) {
      await page.evaluate((to) => {
        window.location.hash = to
      }, hash)
    },
    async frame(id) {
      const handle: ElementHandle | null = await page
        .locator(`iframe[data-machine="${id}"]`)
        .elementHandle()
      if (handle === null) throw new Error(`there is no frame of the machine ${id}`)
      const inside = await handle.contentFrame()
      if (inside === null) throw new Error(`the frame of ${id} has no page`)
      return inside
    },
    async stop() {
      await context.close().catch(() => {})
      server.kill()
      await Promise.race([new Promise((done) => server.once("exit", done)), Bun.sleep(5000)])
      await near.machines.stop()
    },
  }
  world.onEnd(() => computer.stop())
  world.say(
    `this computer: QualityLayer ${box.version} built for ${process.platform} ${process.arch}, its server on ${base}, a browser with a throwaway profile`,
  )
  return computer
}

/** The page's first look in a browser asks once to open; whoever is in front of it clicks Open QualityLayer. */
export async function enterApp(page: Page): Promise<void> {
  const welcome = page.locator("[data-testid=blocked] .foot button")
  const shell = page.locator("[data-testid=shell]")
  await welcome.or(shell).first().waitFor()
  if (await welcome.isVisible()) await welcome.click()
  await shell.waitFor()
}

/**
 * Waits until nothing in the page or in a machine's frame is moving into place (a menu, a dialog,
 * a toast opening or closing), so that a picture shows the page as a person sees it. A spinner
 * that turns for as long as a machine connects is not waited for.
 */
async function calm(page: Page): Promise<void> {
  for (const frame of page.frames()) {
    await frame
      .evaluate(async () => {
        const until = Date.now() + 3000
        const moving = () =>
          [...document.querySelectorAll("*")].some((one) =>
            one
              .getAnimations()
              .some(
                (animation) =>
                  animation.playState === "running" &&
                  animation.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY,
              ),
          )
        while (Date.now() < until && moving()) await new Promise((done) => setTimeout(done, 50))
      })
      .catch(() => {})
  }
}

/** The facts and pictures a step leaves under the run's evidence folder. */
export class Evidence {
  private facts: string[] = []
  private shots: string[] = []
  constructor(
    private readonly world: World,
    readonly step: string,
    private readonly proves: string,
  ) {}

  /** A fact the step read, in the run's transcript and in the step's file. */
  fact(line: string): void {
    this.facts.push(line)
    this.world.say(line)
  }

  /**
   * The page as it is, named for what it shows. A toast of an earlier moment goes first (toasts last a
   * few seconds), unless the picture is of the toast.
   */
  async shot(page: Page, name: string, options: { toast?: true } = {}): Promise<void> {
    if (this.world.evidence === undefined) return
    if (options.toast === undefined)
      await page
        .locator("[data-sonner-toast]")
        .first()
        .waitFor({ state: "detached", timeout: 45_000 })
        .catch(() => {})
    await calm(page)
    const folder = join(this.world.evidence, this.step)
    mkdirSync(folder, { recursive: true })
    const file = `${String(this.shots.length + 1).padStart(2, "0")}-${name}.png`
    await page.screenshot({ path: join(folder, file) })
    this.shots.push(file)
  }

  save(result: "pass" | "fail", reason?: string): void {
    if (this.world.evidence === undefined) return
    const folder = join(this.world.evidence, this.step)
    mkdirSync(folder, { recursive: true })
    writeFileSync(
      join(folder, "facts.json"),
      `${JSON.stringify({ step: this.step, proves: this.proves, result, ...(reason === undefined ? {} : { reason }), facts: this.facts, shots: this.shots }, null, 2)}\n`,
    )
  }
}

/** Runs a step's body with its evidence; a failure leaves a picture of the page it failed on. */
export async function proving(
  world: World,
  step: string,
  proves: string,
  body: (ev: Evidence, computer: Computer) => Promise<void>,
): Promise<void> {
  const ev = new Evidence(world, step, proves)
  const computer = await computerOf(world)
  try {
    await body(ev, computer)
    ev.save("pass")
  } catch (error) {
    await ev.shot(computer.page, "failure").catch(() => {})
    ev.save("fail", error instanceof Error ? error.message : String(error))
    throw error
  }
}

/** The task every step that needs a machine's own work finds on the first container. */
export const MACHINE_TASK = "Tune the model on the machine"
export const MACHINE_REPO = "~/repo"
