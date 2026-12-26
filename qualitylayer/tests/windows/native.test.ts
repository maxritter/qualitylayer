// Native acceptance checks, in temporary user homes. Run on both Windows architectures.
import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { copyFileSync, existsSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { nativeCommand } from "../../src/core/platform.ts"
import {
  toolhelpProcesses,
  windowsFileHolders,
  windowsProcesses,
  windowsProcessStart,
  windowsUserSid,
} from "../../src/core/windows-processes.ts"
import { realCtx } from "../../src/ctx.ts"
import { expectPrivateFile } from "../helpers/privateFile.ts"
import { makeSigner, sumsOf } from "../helpers/releaseSigning.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const native = describe.skipIf(process.platform !== "win32")
let repo: TmpRepo
let fixture: ReturnType<typeof Bun.serve> | undefined
beforeAll(ensureBuilt)
afterEach(async () => {
  await fixture?.stop(true)
  fixture = undefined
  // Uninstall returns after moving its loaded executable out of the state folder;
  // its detached remover must also finish before the temporary user home is removed.
  if (repo && existsSync(repo.home)) {
    let retired: string[] = []
    for (let i = 0; i < 400; i++) {
      retired = await Array.fromAsync(
        new Bun.Glob(".qualitylayer-uninstall-*.exe").scan({ cwd: repo.home }),
      )
      if (retired.length === 0) break
      await Bun.sleep(100)
    }
    expect(retired).toEqual([])
  }
  repo?.cleanup()
})

async function isolatedHome(): Promise<void> {
  repo = await tmpRepo()
  repo.home = join(repo.root, "Windows home ü with spaces")
  await mkdir(join(repo.home, ".claude"), { recursive: true })
  await mkdir(join(repo.home, ".codex"), { recursive: true })
  delete repo.env.HOME
  repo.env.USERPROFILE = repo.home
  repo.env.QUALITYLAYER_HOME = join(repo.home, ".qualitylayer")
}

async function run(binary: string, args: string[], input?: string) {
  const child = Bun.spawn([binary, ...args], {
    cwd: repo.repo,
    env: repo.env,
    stdout: "pipe",
    stderr: "pipe",
    ...(input === undefined ? {} : { stdin: new Blob([input]) }),
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, code }
}

const windowsPowerShell = join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
)

async function bootstrapArgs(): Promise<string[]> {
  await isolatedHome()
  for (const variable of ["PROCESSOR_ARCHITECTURE", "PROCESSOR_ARCHITEW6432"]) {
    const value = process.env[variable]
    if (value !== undefined) repo.env[variable] = value
  }
  console.info(
    "Native bootstrap tools",
    JSON.stringify({
      powershell: windowsPowerShell,
      signer: Bun.which("ssh-keygen"),
    }),
  )
  return [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    join(import.meta.dir, "..", "..", "..", "install.ps1"),
    "-Version",
    (await run(BINARY, ["--version"])).stdout.trim(),
    "-NonInteractive",
    "-CliOnly",
  ]
}

/**
 * A release mirror serving the binary under every name asked for, with a SHA256SUMS signed by a
 * throwaway key (named in the environment of the program under test) that lists those names.
 */
async function releases(badChecksum = false): Promise<string> {
  const bytes = await Bun.file(BINARY).arrayBuffer()
  const signer = makeSigner()
  const asked = new Set<string>()
  const sums = () =>
    sumsOf(Object.fromEntries([...asked].map((name) => [name, new Uint8Array(bytes)]))).replace(
      /^[0-9a-f]{64}/gm,
      (hash) => (badChecksum ? "0".repeat(64) : hash),
    )
  fixture = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const [version = "", name = ""] = new URL(request.url).pathname.split("/").slice(-2)
      if (name.startsWith("SHA256SUMS")) asked.add(`QualityLayer-${version.slice(1)}-x64-setup.exe`)
      if (name === "SHA256SUMS") return new Response(sums())
      if (name === "SHA256SUMS.sig") return new Response(signer.sign(sums()))
      asked.add(name)
      return new Response(bytes)
    },
  })
  repo.env.QUALITYLAYER_RELEASE_SIGNER = signer.publicKey
  return `http://127.0.0.1:${fixture.port}`
}

native("Windows lifecycle", () => {
  test("private token writes restrict the actual Windows ACL before keeping contents", async () => {
    await isolatedHome()
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const file = join(repo.home, "private-token.json")
    await ctx.fs.writeFile(file, "private-token-marker", { mode: 0o600 })
    const atomic = join(repo.home, "atomic-token.json")
    await ctx.fs.atomicWrite(atomic, "atomic-token-marker")
    expectPrivateFile(file)
    expectPrivateFile(atomic)
    expect(await ctx.fs.readFile(file)).toBe("private-token-marker")
    expect(await ctx.fs.readFile(atomic)).toBe("atomic-token-marker")
    await expect(
      ctx.fs.writeFile(file, "replacement", { mode: 0o600, exclusive: true }),
    ).rejects.toThrow()
    expect(await ctx.fs.readFile(file)).toBe("private-token-marker")
  })

  test("the Toolhelp snapshot matches the PowerShell process table without starting PowerShell", () => {
    const rows = toolhelpProcesses()
    expect(rows).not.toBeNull()
    const self = rows?.find((row) => row.pid === process.pid)
    expect(self?.ppid).toBe(process.ppid)
    expect(self?.name.toLowerCase()).toMatch(/\.exe$/)
    const [table, error] = windowsProcesses()
    expect(error).toBeNull()
    expect(self?.name.toLowerCase()).toBe(
      table.find((row) => row.pid === process.pid)?.name.toLowerCase(),
    )
  })

  test("native process identity and file ownership APIs can identify a real open file", async () => {
    await isolatedHome()
    const [rows, processError] = windowsProcesses()
    expect(processError).toBeNull()
    expect(rows.find((row) => row.pid === process.pid)?.name).toBeTruthy()
    const [started, startError] = windowsProcessStart(process.pid)
    expect(startError).toBeNull()
    expect(started).toMatch(/^\d{17,}$/)
    expect(BigInt(started as string)).toBeGreaterThan(116444736000000000n)
    expect(windowsUserSid()).toMatch(/^S-\d(?:-\d+)+$/)
    const file = join(repo.root, "held-file.txt")
    await Bun.write(file, "owned by the Windows fixture\n")
    const { open, realpath } = await import("node:fs/promises")
    const handle = await open(file, "r")
    try {
      const path = await realpath(file)
      const [owners, , ownershipError] = windowsFileHolders([path])
      expect(ownershipError).toBeNull()
      expect(owners.get(path)?.has(process.pid)).toBe(true)
    } finally {
      await handle.close()
    }
  })

  test("USERPROFILE, spaces, skills, ql, running-executable update and uninstall", async () => {
    await isolatedHome()
    const installed = await run(BINARY, ["install", "--non-interactive", "--json"])
    expect(installed.code).toBe(0)
    const binary = join(repo.home, ".qualitylayer", "bin", "qualitylayer.exe")
    expect(JSON.parse(installed.stdout).binary.toLowerCase()).toBe(binary.toLowerCase())
    expect(existsSync(binary)).toBe(true)
    const skillNames = ["ql-workflow", "ql-artifact", "ql-manage"]
    for (const name of skillNames)
      expect(existsSync(join(repo.home, ".agents", "skills", name, "SKILL.md"))).toBe(true)
    expect(existsSync(join(repo.home, ".agents", "skills", "ql"))).toBe(false)
    const skill = await Bun.file(
      join(repo.home, ".agents", "skills", "ql-workflow", "SKILL.md"),
    ).text()
    expect(skill).toContain("PowerShell")
    expect(skill).toContain("The `&` prefix invokes the quoted executable path.")
    expect(skill.toLowerCase()).toContain(`The binary: \`${binary}\``.toLowerCase())
    const settings = await Bun.file(join(repo.home, ".claude", "settings.json")).json()
    const git = Bun.which("git") as string
    const bash = join(dirname(git), "..", "bin", "bash.exe")
    // QualityLayer sets no status line.
    expect(settings.statusLine).toBeUndefined()
    // Both agents receive a command that preserves stdin and the installed path.
    const claudeHook = settings.hooks.UserPromptSubmit[0].hooks[0].command
    const codexHooks = await Bun.file(join(repo.home, ".codex", "hooks.json")).json()
    const codexHook = codexHooks.hooks.UserPromptSubmit[0].hooks[0].command
    const hookInput = JSON.stringify({
      session_id: "native-no-gate",
      cwd: repo.repo,
      prompt: "hello",
    })
    for (const command of [claudeHook, codexHook]) {
      expect(command).toContain(" -EncodedCommand ")
      const [shell, ...args] = command.split(" ")
      const hook = await run(shell, args, hookInput)
      expect(hook.code).toBe(0)
      expect(hook.stderr).toBe("")
    }
    const bashHook = await run(bash, ["-c", claudeHook], hookInput)
    expect(bashHook.code).toBe(0)
    expect(bashHook.stderr).toBe("")
    for (const name of skillNames) {
      const policy = await Bun.file(
        join(repo.home, ".agents", "skills", name, "agents", "openai.yaml"),
      ).text()
      expect(policy).toContain("allow_implicit_invocation: true")
    }
    expect((await run(binary, ["--version"])).code).toBe(0)
    const shortcut = await run("cmd.exe", [
      "/d",
      "/c",
      join(repo.home, ".qualitylayer", "bin", "ql.cmd"),
      "--version",
    ])
    expect(shortcut.code).toBe(0)
    const version = (await run(binary, ["--version"])).stdout.trim()
    repo.env.QUALITYLAYER_RELEASE_BASE = await releases()
    const updated = await run(binary, ["update", "--force", "--version", version, "--json"])
    expect(updated.code).toBe(0)
    expect(JSON.parse(updated.stdout).updated).toBe(true)
    expect((await run(binary, ["--version"])).stdout.trim()).toBe(version)
    const removed = await run(binary, ["uninstall", "--purge", "--json"])
    expect(removed.code).toBe(0)
    expect(JSON.parse(removed.stdout).purged).toBe(true)
    expect(existsSync(join(repo.home, ".qualitylayer"))).toBe(false)
    for (const name of skillNames)
      expect(existsSync(join(repo.home, ".agents", "skills", name))).toBe(false)
  })

  test("PowerShell bootstrap refuses a corrupt download after verifying its signed checksums", async () => {
    const args = await bootstrapArgs()
    repo.env.QUALITYLAYER_RELEASE_BASE = await releases(true)
    const refused = await run(windowsPowerShell, args)
    expect(refused.code).not.toBe(0)
    expect(refused.stderr).toContain("Checksum mismatch")
    expect(existsSync(join(repo.home, ".qualitylayer", "manifest.json"))).toBe(false)
  })

  test("PowerShell bootstrap installs a valid signed release and its CLI uninstalls", async () => {
    const args = await bootstrapArgs()
    const version = (await run(BINARY, ["--version"])).stdout.trim()
    repo.env.QUALITYLAYER_RELEASE_BASE = await releases()
    const installed = await run(windowsPowerShell, args)
    if (installed.code !== 0)
      console.error("PowerShell bootstrap failed:", installed.stdout, installed.stderr)
    expect(installed.code).toBe(0)
    expect(installed.stdout).toContain("Checksum verified")
    const binary = join(repo.home, ".qualitylayer", "bin", "qualitylayer.exe")
    expect((await run(binary, ["--version"])).stdout.trim()).toBe(version)
    expect((await run(binary, ["uninstall", "--purge", "--json"])).code).toBe(0)
  })

  test("npm shims pass arguments directly to Node without interpreting shell syntax", async () => {
    await isolatedHome()
    const bin = join(repo.root, "npm bin")
    const script = join(bin, "node_modules", "fixture", "cli.js")
    await mkdir(join(bin, "node_modules", "fixture"), { recursive: true })
    await Bun.write(script, "console.log(JSON.stringify(process.argv.slice(2)))\n")
    const shim = join(bin, "codex.cmd")
    await Bun.write(shim, '@echo off\r\nnode "%dp0%\\node_modules\\fixture\\cli.js" %*\r\n')
    const argumentsToPreserve = [
      "& echo injected",
      'a"quoted argument',
      "value | more",
      "ü with spaces",
    ]
    const [binary, ...args] = nativeCommand(shim, argumentsToPreserve)
    const result = await run(binary as string, args)
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual(argumentsToPreserve)
  })

  test("an npm shim for a native program (Claude Code's bin/claude.exe) runs that program", async () => {
    await isolatedHome()
    const bin = join(repo.root, "npm bin")
    const program = join(bin, "node_modules", "fixture", "bin", "claude.exe")
    await mkdir(dirname(program), { recursive: true })
    copyFileSync(process.execPath, program)
    const shim = join(bin, "claude.cmd")
    // The text npm's cmd-shim writes for a bin that is a program, not a script.
    await Bun.write(
      shim,
      '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\node_modules\\fixture\\bin\\claude.exe"   %*\r\n',
    )
    const [binary, ...args] = nativeCommand(shim, ["--version"])
    expect(binary).toBe(program)
    const result = await run(binary as string, args)
    expect(result.code).toBe(0)
    expect(result.stdout.trim()).toBe(Bun.version)
  })
})
