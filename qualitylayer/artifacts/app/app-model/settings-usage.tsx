import "../../../src/ui/globals.css"
import React, { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { CoinsIcon, WifiIcon, BatteryFullIcon, GaugeIcon, RotateCwIcon, ChevronRightIcon, SettingsIcon, ExternalLinkIcon, DownloadIcon, PowerIcon } from "lucide-react"
import { App } from "../../../src/ui/App.tsx"
import { createDemoApi } from "../../../src/ui/demo/api.ts"
import { demoLimits } from "../../../src/ui/demo/limits.ts"
import { demoUsage } from "../../../src/ui/demo/usage.ts"
import { asNativeShell } from "../../../src/ui/native-shell.ts"
import { AgentMark } from "../../../src/ui/kit/marks/index.ts"
import { Logo } from "../../../src/ui/Logo.tsx"
import { DEFAULT_USAGE_DISPLAY, usageDisplayOf, type UsageDisplay } from "../../../src/core/usage-display.ts"
import type { UsageMenuRow } from "../../../src/core/cost/usage-menu.ts"
import { resetIn } from "../../../src/ui/agent-window/conversation/limit-values.ts"
import { usageSnapshot } from "../../../src/core/cost/usage-snapshot.ts"
import "./settings-usage.css"

const params = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search)
const scene = params.get("state") ?? "normal"
const limits = demoLimits(scene === "normal" ? "?limits=weekly" : scene === "api" ? "?usage=api" : `?limits=${scene}`)
if (scene === "reset") for (const agent of limits) for (const window of agent.windows) window.resetsAt = Date.now() - 1000
if (scene === "stale") for (const agent of limits) if (agent.at !== null) agent.at -= 75 * 60_000
if (scene === "unknown") for (const agent of limits) for (const window of agent.windows) { window.usedPercent = null; window.reached = false }
let preferences: UsageDisplay = { ...DEFAULT_USAGE_DISPLAY, total: true, money: "value" }
if (params.get("bar") === "off") preferences.menuBar = false
if (params.get("readings") === "none") preferences.readings = []
const changed = "usage-preview-config"

function MenuReading({ reading, value }: { reading: UsageMenuRow; value: UsageDisplay }) {
  const reset = resetIn(reading.resetsAt, Date.now())
  const unknown = reading.percent === null
  return <div className={"ud-quota" + (reading.low || reading.ahead ? " ahead" : "")}>
    <div className="ud-quota-top"><AgentMark agent={reading.icon} size={14} /><span>{reading.name}</span><b>{reading.text}</b></div>
    {reading.kind === "limit" && !reading.credits ? <div className="ud-quota-track" data-unknown={unknown || undefined} role="progressbar" aria-label={`${reading.name} ${reading.window} ${value.percent}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={reading.percent ?? undefined} aria-valuetext={unknown ? "Not reported" : undefined}>{unknown ? null : <i style={{width: `${reading.percent}%`}} />}</div> : null}
    <p>{reading.window}{reading.reset ? " · reset, refresh" : reading.kind === "limit" && unknown && !reading.credits ? " · not reported" : reset ? ` · resets in ${reset}` : ""}{reading.ahead ? " · ahead of pace" : ""}</p>
  </div>
}

function MenuBar() {
  const [value, setValue] = useState(preferences)
  const [open, setOpen] = useState(params.get("menu") === "open")
  const [more, setMore] = useState(params.get("more") === "open")
  const [notice, setNotice] = useState("")
  const host = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const data = scene === "loading" ? null : demoUsage(7, "all")
  const snapshot = usageSnapshot(value, scene === "loading" ? [] : limits, data, Date.now(), true)
  const choices = snapshot.menu?.rows ?? []
  const money = snapshot.menu?.money
  useEffect(() => {
    const update = () => setValue({ ...preferences })
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); setMore(false); trigger.current?.focus() }
    }
    const outside = (event: PointerEvent) => {
      if (!host.current?.contains(event.target as Node)) { setOpen(false); setMore(false) }
    }
    window.addEventListener(changed, update)
    window.addEventListener("keydown", escape)
    window.addEventListener("pointerdown", outside)
    return () => { window.removeEventListener(changed, update); window.removeEventListener("keydown", escape); window.removeEventListener("pointerdown", outside) }
  }, [])
  const leave = (hash: string) => { location.hash = hash; setOpen(false); setMore(false) }
  return <div className="ud-menu-bar" aria-label="macOS menu bar illustration">
    <span className="ud-mac-app">QualityLayer</span><span className="ud-menu-spacer" />
    <div className="ud-tray-host" ref={host}>
      <button type="button" className="ud-tray" ref={trigger} aria-label="QualityLayer menu bar" aria-haspopup="dialog" aria-expanded={open} aria-controls="usage-menu-preview" onClick={() => { setOpen(!open); setMore(false) }} title={snapshot.details.join("\n")}>
        <Logo />
        {snapshot.items.slice(0, 3).map((item, index) => <span className="ud-tray-agent" key={index} title={item.description}>
          {item.icon === "coins" ? <CoinsIcon size={15} /> : <AgentMark agent={item.icon} size={15} />}
          <span>{item.text}</span>
        </span>)}
        {snapshot.items.length > 3 ? <span>+{snapshot.items.length - 3}</span> : null}
      </button>
      {open ? <div className={"ud-native-menu" + (scene === "stale" ? " stale" : "")} id="usage-menu-preview" role="dialog" aria-label="Usage menu proposal">
          <div className="ud-native-heading"><b>Usage</b><span>{scene === "stale" ? "checked 1 h ago" : scene === "loading" ? "reading…" : "checked 1 min ago"}</span></div>
          <div className="ud-quota-list">
            {choices.map((reading, index) => <MenuReading key={index} reading={reading} value={value} />)}
            {choices.length === 0 ? <p className="ud-menu-empty">{scene === "loading" ? "Reading usage…" : "No individual readings selected."}</p> : null}
          </div>
          <div className="ud-menu-money">
            <div><CoinsIcon size={14} /><span>{money?.label}</span><b>{scene === "loading" ? "…" : money?.text}</b></div>
            {money?.note ? <p title={money.description}>{money.note}</p> : null}
          </div>
          <div className="ud-native-rule" />
          <button type="button" className="ud-native-item" onClick={() => leave("#/settings/usage")}><GaugeIcon size={14} />Open Usage</button>
          <button type="button" className="ud-native-item" disabled={scene === "loading"} onClick={() => setNotice("Preview: refresh requested. Example readings stay unchanged.")}><RotateCwIcon size={14} />Refresh</button>
          <div className="ud-native-rule" />
        <div className="ud-more">
          <button type="button" className="ud-native-item" aria-expanded={more} aria-controls="usage-app-actions" onClick={() => setMore(!more)}><Logo />QualityLayer<ChevronRightIcon size={13} className="ud-action-end" /></button>
          {more ? <div id="usage-app-actions" className="ud-app-actions" role="group" aria-label="QualityLayer actions">
            <button type="button" className="ud-native-item" onClick={() => leave("#/home")}><ExternalLinkIcon size={14} />Open QualityLayer</button>
            <button type="button" className="ud-native-item" onClick={() => leave("#/settings/usage")}><SettingsIcon size={14} />Settings<span className="ud-action-end">⌘,</span></button>
            <button type="button" className="ud-native-item" onClick={() => setNotice("Preview: no update check is run.")}><DownloadIcon size={14} />Check for updates</button>
            <div className="ud-native-rule" />
            <button type="button" className="ud-native-item" onClick={() => setNotice("Preview: the App stays open.")}><PowerIcon size={14} />Quit QualityLayer<span className="ud-action-end">⌘Q</span></button>
          </div> : null}
        </div>
        {notice ? <p className="ud-menu-notice" role="status">{notice}</p> : null}
      </div> : null}
    </div>
    <WifiIcon size={15} /><BatteryFullIcon size={21} /><span className="ud-clock">Mon 2 Nov 9:00</span>
  </div>
}

async function main() {
  const demo = createDemoApi(undefined, "plan", {}, "plan-approve")
  demo.runs.limits = async () => scene === "loading" ? new Promise(() => {}) : limits
  const api = asNativeShell(demo.api)
  api.usage = async (period) => demoUsage(period, "all")
  demo.runs.usage = api.usage
  let config = { ...await api.config(), usage: preferences }
  api.config = async () => config
  api.putConfig = async (patch) => {
    preferences = usageDisplayOf({ ...preferences, ...(patch as { usage?: Partial<UsageDisplay> }).usage })
    config = { ...config, ...patch, usage: preferences }
    window.dispatchEvent(new Event(changed))
    return config
  }
  window.addEventListener("ql:artifact-mode", (event) => {
    const theme = (event as CustomEvent).detail?.theme
    if (theme === "dark" || theme === "light") {
      document.documentElement.dataset.theme = theme
      document.documentElement.classList.toggle("dark", theme === "dark")
    }
  })
  location.hash = "#/settings/usage"
  createRoot(document.getElementById("root")!).render(<main id="usage-display" data-screen-label="Implemented usage settings and illustrative macOS menu bar">
    <div className="ud-preview-caption">Menu bar and popup share the selected readings · Example data<span className="ud-preview-nav">
      <button type="button" onClick={() => { location.hash = "#/settings/usage" }}>Usage settings</button>
      <button type="button" onClick={() => { location.hash = "#/home" }}>Sidebar preview</button>
    </span></div>
    <MenuBar />
    <div className="ud-app"><App api={api} look={demo.look} askWork={demo.askWork} runAdapter={demo.runs} events={false} /></div>
  </main>)
}
void main()
