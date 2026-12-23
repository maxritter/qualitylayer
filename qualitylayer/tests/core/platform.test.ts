import { describe, expect, spyOn, test } from "bun:test"
import * as childProcess from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { unsafeLexicalPath as unsafePath } from "../../src/core/install/manifest.ts"
import { repoIdFrom } from "../../src/core/paths.ts"
import {
  assertSafeDirectory,
  canonicalPath,
  firstPort,
  homeVariable,
  insidePath,
  isUnderTempDir,
  nativeCommand,
  powershell,
  powershellCommand,
  removeFileOrRetire,
  renameWithRetry,
  safePosixDirectory,
  safeWindowsDirectoryAcl,
  screenOf,
  WSL_FIRST_PORT,
  windowsUserSid,
} from "../../src/core/platform.ts"
import { memCtx } from "../helpers/memCtx.ts"

describe("private export directory decisions", () => {
  test("POSIX accepts own/admin directories and sticky temporary ancestors, rejecting writable or foreign-owned ancestors", () => {
    expect(safePosixDirectory({ uid: 1000, mode: 0o755 }, 1000)).toBe(true)
    expect(safePosixDirectory({ uid: 0, mode: 0o755 }, 1000)).toBe(true)
    expect(safePosixDirectory({ uid: 0, mode: 0o1777 }, 1000)).toBe(true)
    for (const entry of [
      { uid: 1000, mode: 0o777 },
      { uid: 1000, mode: 0o770 },
      { uid: 1001, mode: 0o755 },
      { uid: 1001, mode: 0o1777 },
    ])
      expect(safePosixDirectory(entry, 1000)).toBe(false)
  })

  test("Windows uses ACL principals/rights, allowing normal drive-root creation grants without permitting replacement", () => {
    const user = "S-1-5-21-123-456-789-1000"
    const rule = (sid: string, rights: number, inheritOnly = false) => ({
      sid,
      rights,
      allow: true,
      inheritOnly,
    })
    const privateAcl = {
      owner: user,
      rules: [
        rule(user, 0x1f01ff),
        rule("S-1-5-18", 0x1f01ff),
        rule("S-1-5-32-544", 0x1f01ff),
        rule("S-1-5-32-545", 0x1200a9),
      ],
    }
    expect(safeWindowsDirectoryAcl(privateAcl, user, true)).toBe(true)
    const driveAcl = {
      owner: "S-1-5-32-544",
      rules: [...privateAcl.rules, rule("S-1-5-11", 0x4), rule("S-1-3-0", 0x1f01ff, true)],
    }
    expect(safeWindowsDirectoryAcl(driveAcl, user)).toBe(true)
    expect(
      safeWindowsDirectoryAcl(
        { ...driveAcl, rules: [...driveAcl.rules, rule("S-1-5-11", -536805376, true)] },
        user,
      ),
    ).toBe(true)
    const installer = "S-1-5-80-1-2-3-4-5"
    expect(safeWindowsDirectoryAcl({ ...driveAcl, owner: installer }, user, false, installer)).toBe(
      true,
    )
    expect(safeWindowsDirectoryAcl(driveAcl, user, true)).toBe(false)
    for (const rights of [
      0x40, 0x10000, 0x40000, 0x80000, 0x100, 0x10, 0x1f01ff, 0x10000000, 0x40000000, -1073741824,
    ])
      expect(
        safeWindowsDirectoryAcl(
          { ...privateAcl, rules: [...privateAcl.rules, rule("S-1-1-0", rights)] },
          user,
        ),
      ).toBe(false)
    expect(
      safeWindowsDirectoryAcl({ ...privateAcl, owner: "S-1-5-21-999-999-999-1001" }, user),
    ).toBe(false)
    expect(safeWindowsDirectoryAcl({ owner: user, rules: [] }, user)).toBe(false)
    expect(
      safeWindowsDirectoryAcl({ owner: user, rules: [{ sid: user, rights: "FullControl" }] }, user),
    ).toBe(false)
    expect(safeWindowsDirectoryAcl(null, user)).toBe(false)
  })

  test.skipIf(process.platform === "win32")(
    "assertSafeDirectory traverses root-owned OS symlinks like /var and /tmp while rejecting user-owned and leaf symlinks",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "ql-safe-dir-"))
      try {
        const nested = join(root, "nested")
        mkdirSync(nested)
        // On macOS tmpdir() is under /var/folders/... (/var -> private/var).
        await expect(assertSafeDirectory(nested)).resolves.toBeUndefined()
        if (process.platform === "darwin") {
          const viaTmp = join("/tmp", `ql-safe-tmp-${process.pid}-${Date.now()}`)
          mkdirSync(viaTmp)
          try {
            await expect(assertSafeDirectory(viaTmp)).resolves.toBeUndefined()
          } finally {
            rmSync(viaTmp, { recursive: true, force: true })
          }
          // A root-owned symlink as the leaf target itself must still be refused.
          await expect(assertSafeDirectory("/var")).rejects.toThrow("Unsafe directory entry: /var")
        }
        // User-owned symlink as leaf or ancestor must still be refused and name the path.
        const link = join(root, "user-link")
        symlinkSync(nested, link)
        await expect(assertSafeDirectory(link)).rejects.toThrow("Unsafe directory entry:")
        const underLink = join(link, "child")
        mkdirSync(join(nested, "child"))
        await expect(assertSafeDirectory(underLink)).rejects.toThrow("Unsafe directory entry:")
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    },
  )
})

const PROBE_MS = 90_000

describe("Windows paths", () => {
  test("PowerShell startup drops inherited module paths without changing the parent environment", () => {
    const previous = process.env.PSModulePath
    process.env.PSModulePath = "incompatible-parent-modules"
    const spy = spyOn(childProcess, "spawnSync").mockReturnValue({
      pid: 42,
      status: 0,
      signal: null,
      output: [null, "probe", ""],
      stdout: "probe",
      stderr: "",
    })
    try {
      expect(powershell("[Console]::Write($qlInput)", "probe")).toEqual([0, "probe", ""])
      const options = spy.mock.calls[0]?.[2] as childProcess.SpawnSyncOptions
      expect(
        Object.keys(options.env ?? {}).some((name) => name.toUpperCase() === "PSMODULEPATH"),
      ).toBe(false)
      expect(
        Object.entries(options.env ?? {}).find(([name]) => name.toUpperCase() === "PATH")?.[1],
      ).toBe(process.env.PATH)
      expect(options.timeout).toBe(15_000)
      expect(process.env.PSModulePath).toBe("incompatible-parent-modules")
    } finally {
      spy.mockRestore()
      if (previous === undefined) delete process.env.PSModulePath
      else process.env.PSModulePath = previous
    }
  })

  test("drive and UNC paths remain strictly inside the user's home", () => {
    for (const root of ["C:\\Users\\Max", "\\\\server\\share\\Max"]) {
      expect(insidePath(root, `${root}\\.qualitylayer\\bin\\qualitylayer.exe`, "win32")).toBe(true)
      for (const file of [
        root,
        `${root}ine\\file`,
        `${root}\\..\\other\\file`,
        "D:\\outside\\file",
      ]) {
        expect(insidePath(root, file, "win32")).toBe(false)
        expect(unsafePath(root, file, "win32")).not.toBeNull()
      }
    }
    expect(unsafePath("C:\\Users\\Max", "C:\\Users\\Max\\.qualitylayer\\file", "win32")).toBeNull()
    expect(unsafePath("C:\\Users\\Max", "c:\\users\\max\\.qualitylayer\\file", "win32")).toBeNull()
    expect(unsafePath("C:\\Users\\Max", "C:\\Users\\Max\\.\\file", "win32")).not.toBeNull()
    expect(unsafePath("C:\\", "C:\\Windows\\file", "win32")).not.toBeNull()
    expect(unsafePath("\\\\server\\share\\", "\\\\server\\share\\file", "win32")).not.toBeNull()
  })

  test("USERPROFILE is used on Windows when HOME is absent", () => {
    const { ctx } = memCtx({ env: { HOME: "", USERPROFILE: "C:\\Users\\Max" } })
    expect(homeVariable(ctx.env, "win32")).toBe("C:\\Users\\Max")
    expect(homeVariable(ctx.env, "linux")).toBeUndefined()
  })

  test("PowerShell input cannot become executable code", () => {
    const value = "'; Remove-Item C:\\ -Recurse; #"
    const command = powershellCommand("[Console]::Write($qlInput)", value)
    const script = Buffer.from(command.at(-1) as string, "base64").toString("utf16le")
    expect(script).not.toContain(value)
    const data = /FromBase64String\('([^']+)'\)/.exec(script)?.[1] as string
    expect(JSON.parse(Buffer.from(data, "base64").toString())).toBe(value)
  })

  test.skipIf(process.platform !== "win32")(
    "native probes load compatible built-ins despite a PowerShell 7 parent's module path",
    () => {
      const root = mkdtempSync(join(tmpdir(), "ql-powershell-modules-"))
      const previous = process.env.PSModulePath
      try {
        for (const [name, command] of [
          ["Microsoft.PowerShell.Security", "Get-Acl"],
          ["CimCmdlets", "Get-CimInstance"],
        ] as const) {
          const module = join(root, name)
          mkdirSync(module)
          writeFileSync(
            join(module, `${name}.psd1`),
            `@{ ModuleVersion = '7.0.0'; PowerShellVersion = '99.0'; RootModule = 'Poison.psm1'; FunctionsToExport = @('${command}') }`,
          )
          writeFileSync(
            join(module, "Poison.psm1"),
            `function ${command} { throw 'incompatible parent module' }`,
          )
        }
        const file = join(root, "owned.txt")
        writeFileSync(file, "fixture")
        process.env.PSModulePath = `${root};${previous ?? ""}`
        const [code, out, error] = powershell(
          "[Console]::WriteLine('built-in module path ready; reading file ACL directly'); " +
            "$qlSections = [Security.AccessControl.AccessControlSections]::Owner -bor [Security.AccessControl.AccessControlSections]::Access; " +
            "$qlAcl = [IO.File]::GetAccessControl($qlInput.file, $qlSections); " +
            "$qlOwner = $qlAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value; " +
            "[Console]::WriteLine('file ACL read; reading directory ACL directly'); " +
            "$qlDirectoryAcl = [IO.Directory]::GetAccessControl($qlInput.directory, $qlSections); " +
            "$qlDirectoryOwner = $qlDirectoryAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value; " +
            "$qlUser = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value; " +
            "[Console]::WriteLine('ACLs read; querying process'); " +
            "$qlProcess = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $qlInput.pid); " +
            "[Console]::Write((@{owner=$qlOwner; directoryOwner=$qlDirectoryOwner; user=$qlUser; pid=[int]$qlProcess.ProcessId} | ConvertTo-Json -Compress))",
          { file, directory: root, pid: process.pid },
          // The first CIM query of a cold Windows on ARM took longer than the probe's default 15 s;
          // the probe is given the time the test has, and the result is still checked.
          PROBE_MS,
        )
        if (code !== 0) console.error(`Native probe progress: ${out || "no script output"}`)
        expect(error).toBe("")
        expect(code).toBe(0)
        const result = JSON.parse(out.split(/\r?\n/).at(-1) as string)
        expect(result.pid).toBe(process.pid)
        const sid = windowsUserSid()
        expect(result.user).toBe(sid)
        expect([sid, "S-1-5-32-544"]).toContain(result.owner)
        expect([sid, "S-1-5-32-544"]).toContain(result.directoryOwner)
      } finally {
        if (previous === undefined) delete process.env.PSModulePath
        else process.env.PSModulePath = previous
        rmSync(root, { recursive: true, force: true })
      }
    },
  )
})

describe("the kind of machine", () => {
  const screen = (
    os: string,
    vars: Record<string, string> = {},
    files: string[] = [],
    release = "6.8.0-generic",
  ) =>
    screenOf({
      os,
      release,
      env: { cwd: () => "/", get: (name) => vars[name] },
      exists: (path) => files.includes(path),
    })

  test("a Mac or a Windows machine has a screen", () => {
    expect(screen("darwin")).toBe("desktop")
    expect(screen("win32")).toBe("desktop")
  })

  test("Linux has a screen only with a display", () => {
    expect(screen("linux", { DISPLAY: ":0" })).toBe("desktop")
    expect(screen("linux", { WAYLAND_DISPLAY: "wayland-0" })).toBe("desktop")
    expect(screen("linux")).toBe("none")
    expect(screen("linux", { DISPLAY: "0" })).toBe("none")
  })

  test("WSL is named by its variables or its kernel", () => {
    expect(screen("linux", { WSL_DISTRO_NAME: "Ubuntu" })).toBe("wsl")
    expect(screen("linux", { WSL_INTEROP: "/run/WSL/1_interop" })).toBe("wsl")
    expect(screen("linux", {}, [], "5.15.153.1-microsoft-standard-WSL2")).toBe("wsl")
  })

  test("a container is named by its marker files or its variables", () => {
    expect(screen("linux", {}, ["/.dockerenv"])).toBe("container")
    expect(screen("linux", {}, ["/run/.containerenv"])).toBe("container")
    for (const name of ["REMOTE_CONTAINERS", "CODESPACES", "DEVCONTAINER"])
      expect(screen("linux", { [name]: "true" })).toBe("container")
  })

  test("a container with a forwarded display is still a container", () => {
    expect(screen("linux", { DISPLAY: ":0" }, ["/.dockerenv"])).toBe("container")
  })

  test("SSH wins over WSL, a container and a display", () => {
    const ssh = { SSH_CONNECTION: "10.0.0.2 5000 10.0.0.1 22" }
    expect(screen("darwin", ssh)).toBe("ssh")
    expect(screen("linux", { ...ssh, WSL_DISTRO_NAME: "Ubuntu", DISPLAY: ":0" })).toBe("ssh")
    expect(screen("linux", { SSH_TTY: "/dev/pts/1" }, ["/.dockerenv"])).toBe("ssh")
  })
})

describe("the server's first port", () => {
  test("WSL starts past the Windows App's port; a port the person set stays", () => {
    expect(firstPort(41888, "wsl", 41888)).toBe(WSL_FIRST_PORT)
    expect(firstPort(50000, "wsl", 41888)).toBe(50000)
    for (const screen of ["desktop", "container", "ssh", "none"] as const)
      expect(firstPort(41888, screen, 41888)).toBe(41888)
    // Clear of the Windows App's 20 tries from 41888.
    expect(WSL_FIRST_PORT).toBeGreaterThanOrEqual(41888 + 20)
  })
})

describe("renameWithRetry", () => {
  const failing = (code: string, times: number) => {
    let calls = 0
    const rename = async () => {
      calls += 1
      if (calls <= times) throw Object.assign(new Error(`${code}: busy`), { code })
    }
    return { rename, calls: () => calls }
  }

  test("on Windows, EBUSY twice then success renames after short sleeps", async () => {
    const fake = failing("EBUSY", 2)
    const sleeps: number[] = []
    await renameWithRetry("a", "b", {
      rename: fake.rename,
      sleep: async (ms) => void sleeps.push(ms),
      windows: true,
    })
    expect(fake.calls()).toBe(3)
    expect(sleeps).toEqual([50, 100])
  })

  test("on Windows, a lock that never lifts throws the last error within the budget", async () => {
    const fake = failing("EPERM", Number.POSITIVE_INFINITY)
    let slept = 0
    await expect(
      renameWithRetry("a", "b", {
        rename: fake.rename,
        sleep: async (ms) => {
          slept += ms
        },
        windows: true,
      }),
    ).rejects.toThrow("EPERM")
    expect(slept).toBeGreaterThanOrEqual(5_000)
    expect(slept).toBeLessThan(6_000)
  })

  test("other errors and other platforms do not retry", async () => {
    const missing = failing("ENOENT", 1)
    await expect(
      renameWithRetry("a", "b", { rename: missing.rename, sleep: async () => {}, windows: true }),
    ).rejects.toThrow("ENOENT")
    expect(missing.calls()).toBe(1)
    const busy = failing("EBUSY", 1)
    await expect(
      renameWithRetry("a", "b", { rename: busy.rename, sleep: async () => {}, windows: false }),
    ).rejects.toThrow("EBUSY")
    expect(busy.calls()).toBe(1)
  })
})

describe("removeFileOrRetire", () => {
  // The App install's bin\\qualitylayer.exe is the launcher: it is still running, waiting for the
  // App's CLI that runs `uninstall`, so Windows refuses to delete it (Bun reports EFAULT).
  const exe = "C:\\Users\\Max\\.qualitylayer\\bin\\qualitylayer.exe"
  const retired = "C:\\Users\\Max\\.qualitylayer-uninstall-1.exe"
  const harness = (removeError: Error | null, renameError: Error | null = null) => {
    const log: string[] = []
    return {
      log,
      deps: {
        windows: true,
        remove: async (path: string) => {
          log.push(`rm ${path}`)
          if (removeError !== null) throw removeError
        },
        rename: async (from: string, to: string) => {
          log.push(`rename ${from} -> ${to}`)
          if (renameError !== null) throw renameError
        },
        schedule: (path: string) => void log.push(`delete after exit ${path}`),
        sleep: async () => {},
      },
    }
  }
  const locked = Object.assign(new Error("EFAULT: bad address in system call argument, rm"), {
    code: "EFAULT",
  })

  test("a running launcher that cannot be deleted is renamed away and deleted after exit", async () => {
    const fake = harness(locked)
    expect(await removeFileOrRetire(exe, retired, fake.deps)).toBe("retired")
    expect(fake.log).toEqual([
      `rm ${exe}`,
      `rename ${exe} -> ${retired}`,
      `delete after exit ${retired}`,
    ])
  })

  test("a file nobody holds is simply deleted", async () => {
    const fake = harness(null)
    expect(await removeFileOrRetire(exe, retired, fake.deps)).toBe("removed")
    expect(fake.log).toEqual([`rm ${exe}`])
  })

  test("when the rename fails too, the first error is reported", async () => {
    const fake = harness(locked, Object.assign(new Error("EPERM: denied"), { code: "EPERM" }))
    await expect(removeFileOrRetire(exe, retired, fake.deps)).rejects.toThrow("EFAULT")
  })

  test("off Windows a failing delete is not retried by rename", async () => {
    const fake = harness(locked)
    await expect(
      removeFileOrRetire(exe, retired, { ...fake.deps, windows: false }),
    ).rejects.toThrow("EFAULT")
    expect(fake.log).toEqual([`rm ${exe}`])
  })
})

describe("canonicalPath", () => {
  // A symlink stands in for the second spelling of one folder (`RUNNER~1` against the long form).
  const spellings = () => {
    const root = mkdtempSync(join(tmpdir(), "qualitylayer-spelling-"))
    mkdirSync(join(root, "long-name", ".git"), { recursive: true })
    symlinkSync(join(root, "long-name"), join(root, "SHORT~1"), "dir")
    return root
  }

  test("two spellings of one folder give one path and so one project id", () => {
    const root = spellings()
    try {
      const short = join(root, "SHORT~1", ".git")
      const long = join(root, "long-name", ".git")
      expect(canonicalPath(short, true)).toBe(canonicalPath(long, true))
      expect(repoIdFrom(canonicalPath(short, true))).toBe(repoIdFrom(canonicalPath(long, true)))
      expect(repoIdFrom(short)).not.toBe(repoIdFrom(long))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("off Windows the path stays as given, so a symlinked checkout keeps its id", () => {
    const root = spellings()
    try {
      const short = join(root, "SHORT~1", ".git")
      expect(canonicalPath(short, false)).toBe(short)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a path that does not exist is returned unchanged", () => {
    const missing = join(tmpdir(), "qualitylayer-no-such-folder", ".git")
    expect(canonicalPath(missing, true)).toBe(missing)
  })
})

describe("isUnderTempDir", () => {
  test("a folder inside the temp folder, existing or not, is under it", () => {
    const made = mkdtempSync(join(tmpdir(), "ql-temp-dir-"))
    try {
      expect(isUnderTempDir(made)).toBe(true)
      expect(isUnderTempDir(join(made, "not", "yet", "there"))).toBe(true)
    } finally {
      rmSync(made, { recursive: true, force: true })
    }
  })

  test("the temp folder itself, a sibling prefix and a folder elsewhere are not under it", () => {
    expect(isUnderTempDir(tmpdir())).toBe(false)
    expect(isUnderTempDir(`${tmpdir()}-other`)).toBe(false)
    expect(isUnderTempDir(import.meta.dir)).toBe(false)
  })

  test("a symlink inside the temp folder that points outside is not under it", () => {
    if (process.platform === "win32") return
    const made = mkdtempSync(join(tmpdir(), "ql-temp-link-"))
    try {
      symlinkSync(import.meta.dir, join(made, "away"))
      expect(isUnderTempDir(join(made, "away"))).toBe(false)
    } finally {
      rmSync(made, { recursive: true, force: true })
    }
  })
})

describe("nativeCommand", () => {
  // npm's own shim text (cmd-shim), with forward slashes so the same folder works on every system.
  const header =
    "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"
  const nativeShim = (target: string) => `${header}"%dp0%/${target}"   %*\r\n`
  const nodeShim = (target: string) =>
    `${header}\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%/${target}" %*`
  const folder = () => mkdtempSync(join(tmpdir(), "qualitylayer-shim-"))

  test("a shim for a native program (Claude Code's bin/claude.exe) runs that program directly", () => {
    const dir = folder()
    try {
      mkdirSync(join(dir, "node_modules", "pkg", "bin"), { recursive: true })
      writeFileSync(join(dir, "node_modules", "pkg", "bin", "claude.exe"), "MZ")
      writeFileSync(join(dir, "claude.cmd"), nativeShim("node_modules/pkg/bin/claude.exe"))
      expect(nativeCommand(join(dir, "claude.cmd"), ["--version"], true)).toEqual([
        join(dir, "node_modules", "pkg", "bin", "claude.exe"),
        "--version",
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("a shim for a Node script runs the script with the node beside it", () => {
    const dir = folder()
    try {
      mkdirSync(join(dir, "node_modules", "pkg", "bin"), { recursive: true })
      writeFileSync(join(dir, "node_modules", "pkg", "bin", "codex.js"), "")
      writeFileSync(join(dir, "node.exe"), "MZ")
      writeFileSync(join(dir, "codex.cmd"), nodeShim("node_modules/pkg/bin/codex.js"))
      expect(nativeCommand(join(dir, "codex.cmd"), ["--version"], true)).toEqual([
        join(dir, "node.exe"),
        join(dir, "node_modules", "pkg", "bin", "codex.js"),
        "--version",
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  // The shims npm (cmd-shim 8) writes on Windows for each agent's npm package, backslashes and all:
  // a native program for Claude Code and OpenCode, a Node script for the others.
  const npmShims: [string, string][] = [
    ["claude", "@anthropic-ai/claude-code/bin/claude.exe"],
    ["opencode", "opencode-ai/bin/opencode.exe"],
    ["codex", "@openai/codex/bin/codex.js"],
    ["pi", "@mariozechner/pi-coding-agent/dist/cli.js"],
    ["copilot", "@github/copilot/npm-loader.js"],
    ["grok", "@vibe-kit/grok-cli/dist/index.js"],
  ]
  test.each(npmShims)("npm's real %s shim starts %s itself", (name, target) => {
    const dir = folder()
    try {
      const program = join(dir, "node_modules", ...target.split("/"))
      mkdirSync(dirname(program), { recursive: true })
      writeFileSync(program, "")
      writeFileSync(join(dir, "node.exe"), "MZ")
      copyFileSync(
        join(import.meta.dir, "..", "fixtures", "npm-shims", `${name}.cmd`),
        join(dir, `${name}.cmd`),
      )
      const node = target.endsWith(".exe") ? [] : [join(dir, "node.exe")]
      expect(nativeCommand(join(dir, `${name}.cmd`), ["--version"], true)).toEqual([
        ...node,
        program,
        "--version",
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("a shim whose program is not there is refused, and a program that is not a shim is left alone", () => {
    const dir = folder()
    try {
      writeFileSync(join(dir, "claude.cmd"), nativeShim("node_modules/pkg/bin/claude.exe"))
      expect(() => nativeCommand(join(dir, "claude.cmd"), ["--version"], true)).toThrow(
        "irm https://claude.ai/install.ps1 | iex",
      )
      expect(nativeCommand(join(dir, "claude.exe"), ["--version"], true)).toEqual([
        join(dir, "claude.exe"),
        "--version",
      ])
      expect(nativeCommand(join(dir, "claude.cmd"), ["--version"], false)).toEqual([
        join(dir, "claude.cmd"),
        "--version",
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
