// Windows process identity and open-file ownership, without optional Unix tools.
import { dlopen, FFIType, ptr } from "bun:ffi"
import { appendFileSync, mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import { homeVariable, powershell } from "./platform.ts"

export { windowsUserSid } from "./platform.ts"

/**
 * The Win32_Process lookups start Get-CimInstance, which takes well over the 15 seconds of
 * PowerShell's default on a slow or managed (Intune) machine; a minute is room for the first call.
 */
export const PROCESS_QUERY_TIMEOUT_MS = 60_000

let reported = false

/**
 * A lookup's error for the caller: a timeout is named as one (the raw error is a spawn code), and
 * logged once per process in `windows-process-query.log` in the QualityLayer home, so a machine whose
 * lookups keep timing out shows it in the log and in `peers doctor` instead of degrading silently.
 */
function queryError(error: string, fallback: string): string {
  if (!/ETIMEDOUT|timed out/i.test(error)) return error || fallback
  const message = `the Windows process query did not finish within ${PROCESS_QUERY_TIMEOUT_MS / 1000} seconds (a slow or managed machine); agent and session detection may be incomplete`
  if (!reported) {
    reported = true
    try {
      const override = process.env.QUALITYLAYER_HOME
      const home =
        override !== undefined && isAbsolute(override)
          ? override
          : join(
              homeVariable({ get: (name) => process.env[name], cwd: () => process.cwd() }) ??
                homedir(),
              ".qualitylayer",
            )
      mkdirSync(home, { recursive: true, mode: 0o700 })
      appendFileSync(
        join(home, "windows-process-query.log"),
        `${new Date().toISOString()} ${message}\n`,
        { mode: 0o600 },
      )
    } catch {
      /* The error text still reaches the caller. */
    }
  }
  return message
}

export type WindowsProcess = { pid: number; ppid: number; name: string; started: string }

export function windowsProcesses(): [WindowsProcess[], string | null] {
  const [code, out, error] = powershell(
    "$qlRows = @(Get-CimInstance Win32_Process | ForEach-Object { " +
      "$qlStarted = ''; if ($_.CreationDate) { $qlStarted = $_.CreationDate.ToUniversalTime().ToString('o') }; " +
      "@{pid=[int]$_.ProcessId; ppid=[int]$_.ParentProcessId; name=$_.Name; " +
      "started=$qlStarted} }); " +
      "[Console]::Write((ConvertTo-Json -InputObject $qlRows -Compress))",
    null,
    PROCESS_QUERY_TIMEOUT_MS,
  )
  if (code !== 0) return [[], queryError(error, "Windows process query failed")]
  try {
    return [JSON.parse(out) as WindowsProcess[], null]
  } catch {
    return [[], "Windows process query returned invalid JSON"]
  }
}

export type WindowsProcessMemory = { pid: number; ppid: number; bytes: number }

/** The rows of `windowsProcessMemory`'s query; a lone process comes back as an object, not a list. */
export function parseWindowsMemory(out: string): WindowsProcessMemory[] | null {
  try {
    const parsed = JSON.parse(out) as unknown
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    return rows.flatMap((row: Record<string, unknown>) =>
      typeof row?.pid === "number" && typeof row.ppid === "number" && typeof row.bytes === "number"
        ? [{ pid: row.pid, ppid: row.ppid, bytes: row.bytes }]
        : [],
    )
  } catch {
    return null
  }
}

/** Every process with its parent and working set in bytes: what the Sessions page sums per session. */
export function windowsProcessMemory(): [WindowsProcessMemory[], string | null] {
  const [code, out, error] = powershell(
    "$qlRows = @(Get-CimInstance Win32_Process | ForEach-Object { " +
      "@{pid=[int]$_.ProcessId; ppid=[int]$_.ParentProcessId; bytes=[int64]$_.WorkingSetSize} }); " +
      "[Console]::Write((ConvertTo-Json -InputObject $qlRows -Compress))",
    null,
    PROCESS_QUERY_TIMEOUT_MS,
  )
  if (code !== 0) return [[], queryError(error, "Windows process memory query failed")]
  const rows = parseWindowsMemory(out)
  return rows === null ? [[], "Windows process query returned invalid JSON"] : [rows, null]
}

export type WindowsParent = Omit<WindowsProcess, "started">

/** sizeof(PROCESSENTRY32W) on 64-bit Windows, and where its fields sit. */
const ENTRY_SIZE = 568
const PID_AT = 8
const PPID_AT = 32
const NAME_AT = 44
const NAME_BYTES = 520

/**
 * The process table from a Toolhelp snapshot in kernel32: ids, parents and executable names in a
 * few milliseconds, where Get-CimInstance starts PowerShell. Null when the snapshot is unavailable.
 */
export function toolhelpProcesses(): WindowsParent[] | null {
  try {
    const kernel = dlopen("kernel32.dll", {
      CreateToolhelp32Snapshot: { args: [FFIType.u32, FFIType.u32], returns: FFIType.i64 },
      Process32FirstW: { args: [FFIType.i64, FFIType.ptr], returns: FFIType.i32 },
      Process32NextW: { args: [FFIType.i64, FFIType.ptr], returns: FFIType.i32 },
      CloseHandle: { args: [FFIType.i64], returns: FFIType.i32 },
    })
    try {
      const TH32CS_SNAPPROCESS = 0x2
      const snapshot = kernel.symbols.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
      if (BigInt(snapshot) === -1n) return null
      try {
        const entry = new Uint8Array(ENTRY_SIZE)
        const view = new DataView(entry.buffer)
        view.setUint32(0, ENTRY_SIZE, true)
        const rows: WindowsParent[] = []
        const names = new TextDecoder("utf-16le")
        let more = kernel.symbols.Process32FirstW(snapshot, ptr(entry))
        while (more !== 0) {
          const raw = entry.subarray(NAME_AT, NAME_AT + NAME_BYTES)
          let end = 0
          while (end < raw.length && (raw[end] !== 0 || raw[end + 1] !== 0)) end += 2
          rows.push({
            pid: view.getUint32(PID_AT, true),
            ppid: view.getUint32(PPID_AT, true),
            name: names.decode(raw.subarray(0, end)),
          })
          view.setUint32(0, ENTRY_SIZE, true)
          more = kernel.symbols.Process32NextW(snapshot, ptr(entry))
        }
        return rows.length > 0 ? rows : null
      } finally {
        kernel.symbols.CloseHandle(snapshot)
      }
    } finally {
      kernel.close()
    }
  } catch {
    return null
  }
}

let recentSnapshot: { at: number; result: [WindowsParent[], string | null] } | null = null

/**
 * The process table as of at most two seconds ago, for walks up the parent chain. A Toolhelp
 * snapshot answers it at once; only where that fails does Windows PowerShell start (about two
 * thirds of a second on a CI runner, more on a managed machine), and one snapshot answers a whole
 * walk, where a lookup per level made every CLI call take six seconds. A parent never changes while
 * its child lives, so a recent table is as good as a fresh one for those walks.
 */
export function recentWindowsProcesses(now = Date.now()): [WindowsParent[], string | null] {
  if (recentSnapshot !== null && now - recentSnapshot.at >= 0 && now - recentSnapshot.at < 2000)
    return recentSnapshot.result
  const fast = toolhelpProcesses()
  const result: [WindowsParent[], string | null] = fast !== null ? [fast, null] : windowsProcesses()
  recentSnapshot = { at: Date.now(), result }
  return result
}

let selfStarted: string | undefined
export function windowsProcessStart(pid: number): [string | null, string | null] {
  // This process's kernel creation time cannot change during its lifetime.
  if (pid === process.pid && selfStarted !== undefined) return [selfStarted, null]
  const [starts, error] = windowsProcessStarts([pid])
  if (pid === process.pid && starts.has(pid)) selfStarted = starts.get(pid)
  return [
    starts.get(pid) ?? null,
    error ?? (starts.has(pid) ? null : "Windows process start time unavailable"),
  ]
}

/** One fresh snapshot per registry read avoids launching PowerShell for every record. */
export function windowsProcessStarts(pids: number[]): [Map<number, string>, string | null] {
  if (pids.length === 0) return [new Map(), null]
  const [code, out, error] = powershell(
    "$qlRows = @(Get-Process -Id $qlInput -ErrorAction SilentlyContinue | ForEach-Object { " +
      "@{pid=[int]$_.Id; started=$_.StartTime.ToUniversalTime().ToFileTimeUtc().ToString()} }); " +
      "[Console]::Write((ConvertTo-Json -InputObject $qlRows -Compress))",
    [...new Set(pids)],
    PROCESS_QUERY_TIMEOUT_MS,
  )
  if (code !== 0) return [new Map(), queryError(error, "Windows process start time unavailable")]
  try {
    const rows = JSON.parse(out) as { pid: number; started: string }[]
    return [new Map(rows.map((row) => [row.pid, row.started])), null]
  } catch {
    return [new Map(), "Windows process query returned invalid JSON"]
  }
}

// Restart Manager reports the processes using a registered file. Query each file separately
// to preserve the path -> holders contract used to prove a live agent owns its rollout.
const RESTART_MANAGER = [
  "using System;",
  "using System.Runtime.InteropServices;",
  "public static class QualityLayerFileOwners {",
  " [StructLayout(LayoutKind.Sequential)] public struct UniqueProcess { public uint pid; public System.Runtime.InteropServices.ComTypes.FILETIME started; }",
  " [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct ProcessInfo {",
  "  public UniqueProcess process;",
  "  [MarshalAs(UnmanagedType.ByValTStr, SizeConst=256)] public string app;",
  "  [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string service;",
  "  public uint type, status, session; [MarshalAs(UnmanagedType.Bool)] public bool restartable;",
  " }",
  ' [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)] static extern uint RmStartSession(out uint session, uint flags, System.Text.StringBuilder key);',
  ' [DllImport("rstrtmgr.dll")] static extern uint RmEndSession(uint session);',
  ' [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)] static extern uint RmRegisterResources(uint session, uint fileCount, string[] files, uint appCount, UniqueProcess[] apps, uint serviceCount, string[] services);',
  ' [DllImport("rstrtmgr.dll")] static extern uint RmGetList(uint session, out uint needed, ref uint count, [In, Out] ProcessInfo[] info, ref uint reboot);',
  " public static uint[] Find(string file) {",
  "  uint session; var code=RmStartSession(out session,0,new System.Text.StringBuilder(33));",
  '  if(code!=0) throw new Exception("RmStartSession: "+code);',
  "  try {",
  "   code=RmRegisterResources(session,1,new[]{file},0,null,0,null);",
  '   if(code!=0) throw new Exception("RmRegisterResources: "+code);',
  "   uint needed=0,count=0,reboot=0; ProcessInfo[] info=null;",
  "   for(int attempt=0;attempt<5;attempt++) {",
  "    code=RmGetList(session,out needed,ref count,info,ref reboot);",
  "    if(code==0) { var pids=new uint[count]; for(int i=0;i<count;i++) pids[i]=info[i].process.pid; return pids; }",
  '    if(code!=234) throw new Exception("RmGetList: "+code);',
  "    count=needed; info=new ProcessInfo[count];",
  "   }",
  '   throw new Exception("RmGetList kept changing");',
  "  } finally { RmEndSession(session); }",
  " }",
  "}",
].join("\n")

export function windowsFileHolders(
  paths: string[],
): [Map<string, Set<number>>, Set<number>, string | null] {
  const holders = new Map<string, Set<number>>()
  const codex = new Set<number>()
  const [code, out, error] = powershell(
    "Add-Type -TypeDefinition $qlInput.source; " +
      "$qlRows = @(); foreach ($qlFile in $qlInput.paths) { " +
      "foreach ($qlPid in [QualityLayerFileOwners]::Find($qlFile)) { " +
      "$qlProc = Get-Process -Id $qlPid -ErrorAction SilentlyContinue; " +
      "if ($qlProc) { $qlRows += @{path=$qlFile; pid=[int]$qlPid; name=$qlProc.ProcessName} } } }; " +
      "[Console]::Write((ConvertTo-Json -InputObject $qlRows -Compress))",
    { source: RESTART_MANAGER, paths },
  )
  if (code !== 0) return [holders, codex, error || "Windows file ownership query failed"]
  try {
    const rows = JSON.parse(out) as { path: string; pid: number; name: string }[]
    for (const row of rows) {
      if (!holders.has(row.path)) holders.set(row.path, new Set())
      holders.get(row.path)?.add(row.pid)
      if (row.name.toLowerCase().replace(/\.exe$/, "") === "codex") codex.add(row.pid)
    }
    return [holders, codex, null]
  } catch {
    return [holders, codex, "Windows file ownership query returned invalid JSON"]
  }
}
