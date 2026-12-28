// One meaning of CPU, memory and child processes for every resource check, on every system.
// Private memory is what a process alone holds in RAM: not shared libraries, not mapped files,
// not reserved-but-untouched. A "resident size" differs by system by a factor of ten; this does not.
// The parsers are pure so each source is tested on recorded output; the readers call the system.

import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { basename } from "node:path"
import { powershell } from "../../src/core/platform.ts"

type CpuWindow = { clock: string; earliestSeconds: number; latestSeconds: number }
export type ProcessSample = {
  cpuSeconds: number
  privateBytes: number
  cpuWindow?: CpuWindow
  /** Windows only: the process's CPU cycles so far, which have no tick granularity. */
  cycles?: number
}

function checkedWindow(value: unknown): CpuWindow {
  const window = value as Partial<CpuWindow> | undefined
  if (
    !window ||
    typeof window.clock !== "string" ||
    !window.clock ||
    typeof window.earliestSeconds !== "number" ||
    !Number.isFinite(window.earliestSeconds) ||
    window.earliestSeconds < 0 ||
    typeof window.latestSeconds !== "number" ||
    !Number.isFinite(window.latestSeconds) ||
    window.latestSeconds < window.earliestSeconds ||
    window.latestSeconds - window.earliestSeconds > 1
  )
    throw new Error("CPU counter read has missing, invalid or over-one-second timing uncertainty")
  return window as CpuWindow
}

export type ProcessRow = { pid: number; ppid: number; ageSeconds: number; name: string }

const UNITS: Record<string, number> = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 }

/** `1234 KB`, `12.5 MB` or `3.1G` as a byte count; null for anything else. */
function sizeBytes(amount: string, unit: string): number | null {
  const factor = UNITS[unit.trim().toUpperCase().slice(0, 1)]
  const value = Number(amount)
  return factor === undefined || Number.isNaN(value) ? null : Math.round(value * factor)
}

/** CPU seconds from `/proc/<pid>/stat`: utime and stime, the 14th and 15th fields, in 100 ticks a second. */
export function parseProcStat(text: string): number {
  const fields = text.slice(text.lastIndexOf(")") + 2).split(" ")
  const ticks = Number(fields[11]) + Number(fields[12])
  if (Number.isNaN(ticks)) throw new Error("no CPU time in /proc stat")
  return ticks / 100
}

/** `RssAnon` of `/proc/<pid>/status`, in bytes. */
export function parseProcStatus(text: string): number {
  const found = text.match(/^RssAnon:\s+(\d+)\s*kB/m)
  if (found === null) throw new Error("no RssAnon in /proc status")
  return Number(found[1]) * 1024
}

/** `Footprint: 2928 KB` of `footprint -p <pid>`: macOS's physical footprint, in bytes. */
export function parseFootprint(text: string): number | null {
  const found = text.match(/Footprint:\s+([\d.]+)\s*([KMGT]?B)\b/i)
  return found === null ? null : sizeBytes(found[1] as string, found[2] as string)
}

/** `Physical footprint:  2928K` of `vmmap --summary <pid>`, in bytes. */
export function parseVmmapSummary(text: string): number | null {
  const found = text.match(/^Physical footprint:\s+([\d.]+)\s*([KMGT]?)B?\s*$/im)
  return found === null ? null : sizeBytes(found[1] as string, found[2] || "B")
}

/** `[[dd-]hh:]mm:ss`, with hundredths of a second on macOS, as seconds. Shared by `time` and `etime`. */
export function parseClock(text: string): number {
  const clock = text.trim()
  const [days, rest] = clock.includes("-") ? clock.split("-") : ["0", clock]
  const seconds = (rest ?? "0").split(":").reduce((total, part) => total * 60 + Number(part), 0)
  const total = Number(days) * 86_400 + seconds
  if (Number.isNaN(total)) throw new Error(`not a time: ${text}`)
  return total
}

/** The JSON the Windows reader prints: `{"cpuSeconds":1.5,"workingSetPrivate":123456789}`. */
export function parseWindowsSample(json: string): ProcessSample {
  const value = JSON.parse(json) as {
    cpuSeconds?: unknown
    workingSetPrivate?: unknown
    cpuWindow?: unknown
    cycles?: unknown
  }
  if (typeof value.cpuSeconds !== "number" || typeof value.workingSetPrivate !== "number")
    throw new Error("no CPU time or WorkingSetPrivate in the PowerShell answer")
  // A 64-bit counter travels as text, which a JSON number would round.
  const cycles = typeof value.cycles === "string" ? Number(value.cycles) : Number.NaN
  return {
    cpuSeconds: value.cpuSeconds,
    privateBytes: value.workingSetPrivate,
    ...(value.cpuWindow === undefined ? {} : { cpuWindow: checkedWindow(value.cpuWindow) }),
    ...(Number.isFinite(cycles) && cycles >= 0 ? { cycles } : {}),
  }
}

/** `ps -axo pid=,ppid=,etime=,comm=` lines. The name is the last path part (macOS prints the full path). */
export function parseProcessList(text: string): ProcessRow[] {
  const rows: ProcessRow[] = []
  for (const line of text.split("\n")) {
    const found = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/)
    if (found === null) continue
    rows.push({
      pid: Number(found[1]),
      ppid: Number(found[2]),
      ageSeconds: parseClock(found[3] as string),
      name: basename((found[4] as string).trim()),
    })
  }
  return rows
}

/** The Windows list: a JSON array (a single process arrives as an object) of `{pid, ppid, name}`. */
export function parseWindowsProcessList(json: string): ProcessRow[] {
  const value = JSON.parse(json) as unknown
  const list = Array.isArray(value) ? value : [value]
  return list.map((row) => {
    const r = row as { pid: number; ppid: number; name: string }
    return { pid: r.pid, ppid: r.ppid, ageSeconds: 0, name: r.name }
  })
}

const isWebView = (name: string, platform: string): boolean => {
  if (platform === "win32") return name.toLowerCase().startsWith("msedgewebview2")
  // A Linux process name is cut to 15 characters: WebKitWebProces, WebKitNetworkPr.
  if (platform === "linux") return name.startsWith("WebKitWeb") || name.startsWith("WebKitNetwork")
  return name.startsWith("com.apple.WebKit.")
}

/**
 * The window's web-view processes. Windows and Linux: the App's child tree. macOS: `com.apple.WebKit.*`
 * processes started after the App, which holds in the test's own runner where nothing else runs.
 */
export function webViewPids(rows: ProcessRow[], appPid: number, platform: string): number[] {
  if (platform === "darwin") {
    const app = rows.find((row) => row.pid === appPid)
    if (app === undefined) return []
    return rows
      .filter((row) => isWebView(row.name, platform) && row.ageSeconds <= app.ageSeconds)
      .map((row) => row.pid)
  }
  const below = new Set<number>([appPid])
  for (let grew = true; grew; ) {
    grew = false
    for (const row of rows)
      if (!below.has(row.pid) && below.has(row.ppid)) {
        below.add(row.pid)
        grew = true
      }
  }
  return rows
    .filter((row) => below.has(row.pid) && row.pid !== appPid && isWebView(row.name, platform))
    .map((r) => r.pid)
}

/**
 * The App's own children other than the server and the web views: what an idle App must not start.
 * Only direct children count; the server's own processes are the server's.
 */
export function appChildren(
  rows: ProcessRow[],
  appPid: number,
  serverPid: number,
  platform: string = process.platform,
): ProcessRow[] {
  return rows.filter(
    (row) => row.ppid === appPid && row.pid !== serverPid && !isWebView(row.name, platform),
  )
}

function run(command: string, args: string[]): string {
  const out = spawnSync(command, args, { encoding: "utf8", timeout: 30_000 })
  if (out.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${out.stderr}`)
  return out.stdout
}

function windowsSample(pid: number): ProcessSample {
  const [code, out, err] = powershell(
    "$qlP = Get-Process -Id $qlInput.pid; " +
      '$qlW = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter "IDProcess = $($qlInput.pid)"; ' +
      "$qlFrequency = [double][System.Diagnostics.Stopwatch]::Frequency; " +
      "$qlBefore = [System.Diagnostics.Stopwatch]::GetTimestamp(); " +
      "$qlCpu = [double]$qlP.TotalProcessorTime.TotalSeconds; " +
      "$qlAfter = [System.Diagnostics.Stopwatch]::GetTimestamp(); " +
      "[Console]::Write((ConvertTo-Json -Compress @{ cpuSeconds = $qlCpu; " +
      "workingSetPrivate = [double]$qlW.WorkingSetPrivate; " +
      "cpuWindow = @{ clock = 'windows-stopwatch'; earliestSeconds = $qlBefore / $qlFrequency; " +
      "latestSeconds = $qlAfter / $qlFrequency } }))",
    { pid },
    30_000,
  )
  if (code !== 0) throw new Error(`process ${pid} cannot be measured: ${err}`)
  return parseWindowsSample(out)
}

function macPrivateBytes(pid: number): number {
  const spawned = spawnSync("footprint", ["-p", String(pid)], { encoding: "utf8", timeout: 30_000 })
  const fromFootprint = spawned.status === 0 ? parseFootprint(spawned.stdout) : null
  if (fromFootprint !== null) return fromFootprint
  const fromVmmap = parseVmmapSummary(run("vmmap", ["--summary", String(pid)]))
  if (fromVmmap === null) throw new Error(`no physical footprint for process ${pid}`)
  return fromVmmap
}

/** CPU seconds used so far and private bytes held now, by the system's own meaning of each. */
export function sampleProcess(pid: number): ProcessSample {
  if (process.platform === "win32") return windowsSample(pid)
  const earliestSeconds = Number(process.hrtime.bigint()) / 1e9
  if (process.platform === "linux") {
    const cpuSeconds = parseProcStat(readFileSync(`/proc/${pid}/stat`, "utf8"))
    const latestSeconds = Number(process.hrtime.bigint()) / 1e9
    return {
      cpuSeconds,
      cpuWindow: { clock: `process-${process.pid}`, earliestSeconds, latestSeconds },
      privateBytes: parseProcStatus(readFileSync(`/proc/${pid}/status`, "utf8")),
    }
  }
  const cpuSeconds = parseClock(run("ps", ["-o", "time=", "-p", String(pid)]))
  const latestSeconds = Number(process.hrtime.bigint()) / 1e9
  return {
    cpuSeconds,
    cpuWindow: { clock: `process-${process.pid}`, earliestSeconds, latestSeconds },
    privateBytes: macPrivateBytes(pid),
  }
}

/** Every process now running, as `ps` or PowerShell lists it. */
export function processRows(): ProcessRow[] {
  if (process.platform !== "win32")
    return parseProcessList(run("ps", ["-axo", "pid=,ppid=,etime=,comm="]))
  const [code, out, err] = powershell(
    "[Console]::Write((ConvertTo-Json -Compress @(Get-CimInstance Win32_Process | ForEach-Object { " +
      "@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = [string]$_.Name } })))",
    null,
    30_000,
  )
  if (code !== 0) throw new Error(`the process list cannot be read: ${err}`)
  return parseWindowsProcessList(out)
}

/** The desktop App: its own process, the server, and the window's web-view processes. */
export function sampleApp(appPid: number, serverPid: number): ProcessSample & { pids: number[] } {
  const webViews = webViewPids(processRows(), appPid, process.platform)
  const pids = [appPid, serverPid, ...webViews.filter((pid) => pid !== appPid && pid !== serverPid)]
  const total: ProcessSample = { cpuSeconds: 0, privateBytes: 0 }
  for (const pid of pids) {
    let sample: ProcessSample
    try {
      sample = sampleProcess(pid)
    } catch (error) {
      // A web-view process can end between the list and the reading; the App and the server cannot.
      if (pid === appPid || pid === serverPid) throw error
      continue
    }
    total.cpuSeconds += sample.cpuSeconds
    total.privateBytes += sample.privateBytes
  }
  return { ...total, pids }
}
