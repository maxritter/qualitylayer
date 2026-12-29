import { join } from "node:path"
import { inCode } from "../src/core/text-boundaries.ts"
import type { FlagshipStage } from "../src/ui/demo/flagship.ts"
import { buildDemo, launchOverflowChrome, type Served } from "./check-overflow-demo.ts"
import {
  CONTROLS,
  type Finding,
  measure,
  type Ramp,
  type Seen,
  SHARED_SOURCE,
  scan,
  settle,
  stepsDone,
} from "./check-overflow-page.ts"
import { readBaseline } from "./check-overflow-views.ts"

export { buildDemo, launchOverflowChrome, type Served }

// biome-ignore lint/suspicious/noExplicitAny: DevTools replies are untyped JSON
export type Reply = any

/** The DevTools protocol over one WebSocket: commands answered by id, events by method. */
export class Cdp {
  private id = 0
  private waiting = new Map<number, { ok: (r: Reply) => void; no: (e: Error) => void }>()
  private listeners: { method: string; session: string | undefined; fn: (p: Reply) => void }[] = []

  private constructor(
    private ws: WebSocket,
    private log: (message: string) => void,
  ) {
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as Reply
      if (message.id !== undefined) {
        const entry = this.waiting.get(message.id)
        this.waiting.delete(message.id)
        if (message.error) entry?.no(new Error(`${message.error.message}`))
        else entry?.ok(message.result)
        return
      }
      for (const l of this.listeners)
        if (
          l.method === message.method &&
          (l.session === undefined || l.session === message.sessionId)
        )
          l.fn(message.params)
    })
  }

  static async connect(url: string, log: (message: string) => void): Promise<Cdp> {
    const ws = new WebSocket(url)
    await new Promise<void>((ok, no) => {
      ws.addEventListener("open", () => ok())
      ws.addEventListener("error", () => no(new Error("the DevTools socket did not open")))
    })
    return new Cdp(ws, log)
  }

  send(method: string, params: object = {}, session?: string): Promise<Reply> {
    const id = ++this.id
    this.log(`> ${method}`)
    return new Promise((ok, no) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        no(new Error(`${method} did not answer in 60 s`))
      }, 60_000)
      this.waiting.set(id, {
        ok: (r) => {
          clearTimeout(timer)
          ok(r)
        },
        no: (e) => {
          clearTimeout(timer)
          no(e)
        },
      })
      this.ws.send(
        JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }),
      )
    })
  }

  on(method: string, session: string | undefined, fn: (params: Reply) => void): () => void {
    const entry = { method, session, fn }
    this.listeners.push(entry)
    return () => {
      this.listeners = this.listeners.filter((l) => l !== entry)
    }
  }

  close() {
    this.ws.close()
  }
}

const KNOWN_TYPE = new Set(readBaseline())

export type OverflowPageOptions = {
  browserCdp: Cdp
  origin: string
  height: number
  width: number
  sidebarWidth: number
  shotDir: string | null
  getRamp: () => Ramp
  found: Map<string, Seen>
  typeFound: Map<string, Seen>
  nextShot: () => number
  log: (message: string) => void
}

function attachPageListeners(
  browserCdp: Cdp,
  sessionId: string,
  targetId: string,
  context: () => string,
  log: (message: string) => void,
): string[] {
  const errors: string[] = []
  browserCdp.on("Runtime.exceptionThrown", sessionId, (p) => {
    const message = String(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text)
      .split("\n")
      .slice(0, 3)
      .join(" | ")
    errors.push(message)
    log(`${context()} · page error: ${message}`)
  })
  browserCdp.on("Runtime.consoleAPICalled", sessionId, (p) => {
    const message = p.args?.[0]?.value
    if (typeof message !== "string" || !message.startsWith("[demo open]")) return
    const failed = p.args?.[1]
    const step = failed?.preview?.properties
      ? Object.fromEntries(failed.preview.properties.map((item: Reply) => [item.name, item.value]))
      : (failed?.value ?? failed?.description)
    console.log(`OPEN STEP ${context()}: ${message} ${JSON.stringify(step)}`)
  })
  browserCdp.on("Target.targetCrashed", undefined, (p) => {
    if (p.targetId === targetId) log(`${context()} · target crashed: ${JSON.stringify(p)}`)
  })
  return errors
}

function recordFinding(
  finding: Finding,
  view: string,
  options: Pick<OverflowPageOptions, "width" | "sidebarWidth" | "found" | "typeFound">,
): boolean {
  if (finding.kind === "type") {
    const seen = options.typeFound.get(finding.key as string)
    if (seen) seen.views += 1
    else
      options.typeFound.set(finding.key as string, {
        finding,
        width: options.width,
        first: view,
        views: 1,
      })
    return false
  }
  const key = `${finding.kind} ${options.width} ${options.sidebarWidth} ${finding.path} ${finding.text} ${finding.by}`
  const seen = options.found.get(key)
  if (seen) {
    seen.views += 1
    return false
  }
  options.found.set(key, { finding, width: options.width, first: view, views: 1 })
  return true
}

export class OverflowPage {
  readonly errors: string[]
  private view = "initialization"
  private operation = "initialize tab"
  private seed: string | null = null

  constructor(
    private options: OverflowPageOptions,
    private browserContextId: string,
    private sessionId: string,
    targetId: string,
  ) {
    this.errors = attachPageListeners(
      options.browserCdp,
      sessionId,
      targetId,
      () => this.context(),
      options.log,
    )
  }

  private context() {
    return `[${this.options.width}px, sidebar ${this.options.sidebarWidth}px] ${this.view} · ${this.operation}`
  }

  async send(method: string, params: object = {}): Promise<Reply> {
    this.options.log(`${this.context()} > ${method}`)
    try {
      return await this.options.browserCdp.send(method, params, this.sessionId)
    } catch (cause) {
      throw new Error(
        `${this.context()} > ${method}: ${cause instanceof Error ? cause.message : cause}`,
      )
    }
  }

  setView(next: string) {
    this.view = next
    this.operation = "open view"
    this.options.log(this.context())
  }

  async evaluate<T>(expression: string, label = "evaluate"): Promise<T> {
    this.operation = label
    const reply = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (reply.exceptionDetails)
      throw new Error(
        `${this.context()}: ${String(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text)}`,
      )
    return reply.result.value as T
  }

  call<T>(fn: (...args: never[]) => unknown, ...args: unknown[]) {
    return this.evaluate<T>(
      `(() => { ${SHARED_SOURCE}\nreturn (${fn.toString()})(${args.map(inCode).join(", ")}) })()`,
      fn.name || "page function",
    )
  }

  private async load(url: string) {
    this.operation = `navigate ${url}`
    const loaded = new Promise<void>((ok) => {
      const off = this.options.browserCdp.on("Page.loadEventFired", this.sessionId, () => {
        off()
        ok()
      })
    })
    await this.send("Page.navigate", { url })
    await loaded
  }

  private async openUrl(workspace: string, url: string) {
    if (this.view === "initialization") this.setView(`${workspace} ${url}`)
    this.operation = "open"
    if (this.seed !== null)
      await this.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: this.seed })
    const added = await this.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.process ??= { env: { NODE_ENV: "production" }, cwd: () => "/", platform: "browser", versions: {} }; if (window === window.top) { try { sessionStorage.removeItem("qualitylayer-agent-view-v1"); for (const key of ["qualitylayer-terminal-layout", "qualitylayer-nav", "qualitylayer-rail", "qualitylayer-route"]) localStorage.removeItem(key); localStorage.setItem("qualitylayer-workspace", ${inCode(workspace)}); localStorage.setItem("qualitylayer-nav-width", "${this.options.sidebarWidth}") } catch {} }`,
    })
    this.seed = added.identifier as string
    await this.load("about:blank")
    await this.load(url)
  }

  open(stage: FlagshipStage, workspace: string, hash: string) {
    return this.openUrl(workspace, `${this.options.origin}/?flagship=${stage}${hash}`)
  }

  async click(selector: string): Promise<boolean> {
    const at = await this.evaluate<{ x: number; y: number } | null>(
      `(() => { const e = [...document.querySelectorAll(${inCode(selector)})].find((n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 }); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`,
      "find click target",
    )
    if (at === null) return false
    for (const type of ["mousePressed", "mouseReleased"])
      await this.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 })
    return true
  }

  async openState(url: string): Promise<string> {
    await this.openUrl("personal", `${this.options.origin}${url}`)
    await this.call<string>(settle, 500)
    const steps = new URL(url, this.options.origin).searchParams.get("open") ?? ""
    if (/\b(usage-foot|feedback-button)\b/.test(steps))
      await this.click('button[aria-label="Menu"], button[aria-label^="Menu,"]')
    else if (steps && url.includes("#/task/"))
      await this.click('[data-testid="sidebar-button"][aria-label$="Show the agent and files"]')
    const state = await this.call<string>(stepsDone)
    await this.call<string>(settle, 250)
    return state
  }

  async pressEscape() {
    for (const type of ["keyDown", "keyUp"])
      await this.send("Input.dispatchKeyEvent", {
        type,
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      })
  }

  wait(quiet = 200) {
    return this.call<string>(settle, quiet)
  }

  record(finding: Finding, viewName: string) {
    return recordFinding(finding, viewName, this.options)
  }

  private async look(): Promise<Finding[]> {
    return [
      ...(await this.call<Finding[]>(measure, CONTROLS)),
      ...(await this.call<Finding[]>(scan, this.options.getRamp())),
    ]
  }

  async check(viewName: string) {
    let fresh = 0
    let findings = await this.look()
    // On a slow machine a page can still be moving into place: a defect is one that stays.
    if (findings.some((finding) => finding.kind !== "type" || !KNOWN_TYPE.has(finding.key ?? ""))) {
      await this.wait(1000)
      findings = await this.look()
    }
    for (const finding of findings) if (this.record(finding, viewName)) fresh += 1
    if (this.options.shotDir !== null && fresh > 0) {
      await this.evaluate(
        `(() => { const s = document.createElement("style"); s.id = "ql-outline"; s.textContent = "[data-ql-overflow]{outline:2px solid red!important;outline-offset:1px}"; document.head.append(s) })()`,
        "outline findings",
      )
      this.operation = "capture findings"
      const shot = await this.send("Page.captureScreenshot", { format: "png" })
      await this.evaluate(
        `document.getElementById("ql-outline")?.remove()`,
        "remove findings outline",
      )
      const name = `${this.options.width}-${String(this.options.nextShot()).padStart(3, "0")}${viewName.replace(/[^a-z0-9]+/gi, "-")}.png`
      await Bun.write(join(this.options.shotDir, name), Buffer.from(shot.data as string, "base64"))
    }
  }

  close() {
    return this.options.browserCdp.send("Target.disposeBrowserContext", {
      browserContextId: this.browserContextId,
    })
  }
}

export async function createOverflowPage(options: OverflowPageOptions): Promise<OverflowPage> {
  const { browserContextId } = await options.browserCdp.send("Target.createBrowserContext")
  const { targetId } = await options.browserCdp.send("Target.createTarget", {
    url: "about:blank",
    browserContextId,
  })
  const { sessionId } = await options.browserCdp.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  })
  const page = new OverflowPage(options, browserContextId, sessionId, targetId)
  await page.send("Page.enable")
  await page.send("Runtime.enable")
  await page.send("Emulation.setDeviceMetricsOverride", {
    width: options.width,
    height: options.height,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true })
  await page.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  })
  return page
}
