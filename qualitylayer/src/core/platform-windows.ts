// Windows PowerShell, SID, command shim and executable cleanup helpers.

import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"

const windows = process.platform === "win32"

export function windowsSystemCommand(name: string): string {
  return join(process.env.SystemRoot ?? "C:\\Windows", "System32", name)
}

let userSid: string | undefined
export function windowsUserSid(): string {
  if (userSid !== undefined) return userSid
  const result = spawnSync(windowsSystemCommand("whoami.exe"), ["/user", "/fo", "csv", "/nh"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 5000,
  })
  const value = result.stdout?.match(/"(S-\d(?:-\d+)+)"\s*$/)?.[1]
  if (result.status !== 0 || value === undefined)
    throw new Error(result.error?.message ?? "Windows user SID unavailable")
  userSid = value
  return value
}

/** PowerShell code is fixed; caller data is encoded JSON, never interpolated shell syntax. */
export function powershellCommand(script: string, data: unknown = null): string[] {
  const encodedData = Buffer.from(JSON.stringify(data), "utf8").toString("base64")
  const code =
    "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new(); " +
    // A PowerShell 7 parent can pass incompatible modules through Bun to powershell.exe.
    // These fixed probes use only the selected Windows PowerShell's built-in modules.
    "$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules'); " +
    "if (-not $env:PATHEXT) { $env:PATHEXT = '.COM;.EXE;.BAT;.CMD' }; " +
    "$qlInput = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" +
    encodedData +
    "')) | ConvertFrom-Json; " +
    script
  return [
    join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    ),
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-OutputFormat",
    "Text",
    "-EncodedCommand",
    Buffer.from(code, "utf16le").toString("base64"),
  ]
}

/**
 * A hook can be launched by Git Bash, cmd or PowerShell; its JSON stdin is preserved.
 * `silentIfMissing`: when the program is gone or blocked (Defender, Intune), PowerShell's own error
 * text would reach the agent as a "hook error" on every tool call; the hook ends with exit 0 and no
 * output instead. The agent's input is read first, and a program that runs keeps its exit code.
 */
export function windowsHookCommand(
  command: string,
  args: string[],
  options: { silentIfMissing?: boolean } = {},
): string {
  const run = "$qlText | & $qlInput.command @qlArguments; exit $LASTEXITCODE"
  const [shell, ...flags] = powershellCommand(
    "$OutputEncoding = [Text.UTF8Encoding]::new(); " +
      "$qlText = [Console]::In.ReadToEnd(); $qlArguments = @($qlInput.args); " +
      (options.silentIfMissing === true ? `try { ${run} } catch { exit 0 }` : run),
    { command, args },
  )
  // Forward slashes also work in Git Bash. A custom Windows directory containing
  // spaces uses the standard executable name, which all three shells can launch.
  const executable = /\s/.test(shell as string)
    ? "powershell.exe"
    : (shell as string).replaceAll("\\", "/")
  return [executable, ...flags].join(" ")
}

export function powershell(
  script: string,
  data: unknown = null,
  timeout = 15_000,
): [number, string, string] {
  const [command, ...args] = powershellCommand(script, data)
  // Windows PowerShell constructs module discovery during startup, before the script runs.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PSMODULEPATH"),
  )
  const result = spawnSync(command as string, args, {
    env,
    encoding: "utf8",
    windowsHide: true,
    cwd: windows ? (process.env.SystemRoot ?? "C:\\Windows") : undefined,
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  })
  return [
    result.status ?? 1,
    result.stdout?.trim() ?? "",
    result.error?.message ?? result.stderr?.trim() ?? "",
  ]
}

/**
 * Windows npm command shims are batch files; execute what they run directly: the native program
 * npm links (Claude Code's and OpenCode's `bin\*.exe`), or the known JS entry with Node.
 */
export function nativeCommand(
  command: string,
  args: string[],
  native: boolean = windows,
): string[] {
  if (!native || !/\.(cmd|bat)$/i.test(command)) return [command, ...args]
  const shim = readFileSync(command, "utf8")
  // npm writes the target with backslashes; either separator resolves the same on Windows.
  const inShim = (path: string) => resolve(dirname(command), path.replaceAll("\\", "/"))
  const program = /"%(?:dp0%|~dp0)[\\/]([^"\r\n]+\.exe)"\s+%\*/i.exec(shim)?.[1]
  if (program !== undefined) {
    const exe = inShim(program)
    if (existsSync(exe)) return [exe, ...args]
  }
  const entry = /"%(?:dp0%|~dp0)[\\/]([^"\r\n]+\.m?js)"\s+%\*/i.exec(shim)?.[1]
  const localNode = join(dirname(command), "node.exe")
  const node = existsSync(localNode) ? localNode : Bun.which("node.exe")
  if (entry !== undefined && node !== null) {
    const script = inShim(entry)
    if (existsSync(script)) return [node, script, ...args]
  }
  // Do not route untrusted peer messages through cmd.exe's argument interpreter.
  throw new Error(
    `${command} is a command shim QualityLayer cannot start safely. Install the agent with its own installer (for Claude Code in PowerShell: irm https://claude.ai/install.ps1 | iex), or with npm so the shim runs its program or Node script directly.`,
  )
}

function waitSync(ms: number): void {
  if (ms <= 0) return
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** NTFS access rules, rather than POSIX mode bits, protect a Windows access token. */
export function ownerOnlyFile(
  file: string,
  options?: {
    force?: boolean
    sid?: string
    delayMs?: number
    exists?: (path: string) => boolean
    run?: (args: string[]) => { status: number | null; error?: Error; stderr?: string }
  },
): void {
  if (!windows && options?.force !== true) return
  const sid = options?.sid ?? windowsUserSid()
  const exists = options?.exists ?? existsSync
  const delayMs = options?.delayMs ?? 50
  const run =
    options?.run ??
    ((args: string[]) =>
      spawnSync(windowsSystemCommand("icacls.exe"), args, {
        encoding: "utf8",
        windowsHide: true,
        timeout: 5000,
      }))
  for (const args of [
    [file, "/reset", "/q"],
    [file, "/inheritance:r", "/grant:r", `*${sid}:F`, "*S-1-5-18:F", "*S-1-5-32-544:F", "/q"],
  ]) {
    let result = run(args)
    if (result.status !== 0) {
      waitSync(delayMs)
      if (exists(file)) result = run(args)
    }
    if (result.status !== 0)
      throw new Error(
        `could not protect Windows token file: ${result.error?.message ?? result.stderr}`,
      )
  }
}

/** A loaded Windows executable can be renamed, then removed after its owning process exits. */
export function removeAfterExit(file: string): void {
  const [command, ...args] = powershellCommand(
    // File sharing, rather than a possibly reused PID, determines when the old
    // executable can be removed. Retry through slow Windows loader/AV cleanup.
    "for ($qlAttempt = 0; $qlAttempt -lt 150; $qlAttempt++) { " +
      "try { Remove-Item -LiteralPath $qlInput.file -Force -ErrorAction Stop; break } " +
      "catch { Start-Sleep -Milliseconds 200 } }",
    { file },
  )
  // Windows job objects can terminate a normal detached child with its parent.
  // The OS process provider creates the remover with an explicit breakaway flag.
  const [code, , error] = powershell(
    "$qlStartup = ([wmiclass]'Win32_ProcessStartup').CreateInstance(); " +
      "$qlStartup.CreateFlags = 16777216; $qlStartup.ShowWindow = 0; " +
      "$qlCreated = ([wmiclass]'Win32_Process').Create($qlInput.command, $env:SystemRoot, $qlStartup); " +
      "if ($qlCreated.ReturnValue -ne 0) { throw ('cleanup process creation failed: ' + $qlCreated.ReturnValue) }",
    { command: `"${command}" ${args.join(" ")}` },
    60_000,
  )
  if (code !== 0) throw new Error(`could not schedule executable cleanup: ${error}`)
}
