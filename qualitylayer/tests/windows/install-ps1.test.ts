// install.ps1 on native Windows: the per-user setup is downloaded, verified against the release's
// signed SHA256SUMS and run silently, then
// the App's own command line installs. The release mirror is a local server; the setup and the
// command line are recorders, so the test sees exactly how install.ps1 calls them. It runs on the
// Windows legs of the proof workflow, where `pwsh` ships; elsewhere it is skipped, since a setup
// program cannot be executed from a downloaded file on Linux or macOS.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { makeSigner, sumsOf } from "../helpers/releaseSigning.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const SCRIPT = join(import.meta.dir, "..", "..", "..", "install.ps1")
const PWSH = process.env.QUALITYLAYER_TEST_PWSH ?? Bun.which("pwsh")
const WINDOWS_PS = process.platform === "win32" ? Bun.which("powershell.exe") : null
const SHELLS = [PWSH, WINDOWS_PS].filter((shell): shell is string => shell !== null)
const VERSION = "13.0.0-test.1"

const files = new Map<string, Uint8Array>()
// What the mirror does to the release: serves it as published, signs a hash that is not the file's,
// leaves the signature out, or signs with another key.
type Fault = "none" | "tamper" | "no signature" | "wrong key" | "another version"
let fault: Fault = "none"
const signer = makeSigner()
let server: ReturnType<typeof Bun.serve> | undefined
let work = ""
let publishedSums = ""
let caseNumber = 0
let caseShell = "fixture"
let traceEntries = 0
const traceStarted = performance.now()

function trace(phase: string, fields: Record<string, string | number> = {}) {
  if (traceEntries >= 160) return
  const line = JSON.stringify({
    sequence: ++traceEntries,
    elapsedMs: Math.round(performance.now() - traceStarted),
    case: caseNumber,
    shell: caseShell,
    phase: phase.slice(0, 64),
    ...fields,
  })
  console.error(`Installer fixture ${line}`)
  // The file runner buffers stderr until exit. The step summary survives a job deadline.
  if (process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n- \`install-ps1 ${line}\`\n`)
    } catch {
      console.error("Installer fixture step summary unavailable")
    }
  }
}

/** The sums the mirror serves for this fault. */
function sums(): string {
  if (fault === "another version") return publishedSums.replace(`-${VERSION}-`, "-12.0.0-")
  return fault === "tamper"
    ? publishedSums.replace(/^[0-9a-f]{64}/gm, "0".repeat(64))
    : publishedSums
}

beforeAll(async () => {
  if (process.platform !== "win32") return
  if (PWSH === null || WINDOWS_PS === null)
    throw new Error("Both PowerShell 7 and Windows PowerShell 5.1 are required")
  trace("compile-cli-start")
  work = realpathSync(mkdtempSync(join(tmpdir(), "qualitylayer-install-ps1-")))
  const cli = fakeExecutable(
    work,
    "recorded-cli",
    `require("node:fs").appendFileSync(process.env.QL_RECORD, "cli " + process.argv.slice(2).join(" ") + "\\n")\n`,
  )
  trace("compile-cli-done", { bytes: Bun.file(cli).size })
  trace("compile-setup-start")
  const setup = fakeExecutable(
    work,
    "recorded-setup",
    [
      `const fs = require("node:fs"), path = require("node:path")`,
      `const args = process.argv.slice(2)`,
      `if (fs.existsSync(process.execPath + ":Zone.Identifier")) throw new Error("setup still has its download marker")`,
      `fs.appendFileSync(process.env.QL_RECORD, "setup " + args.join(" ") + "\\n")`,
      // NSIS consumes the unquoted remainder of the command line after its final /D=.
      `const dir = args.slice(args.findIndex((a) => a.startsWith("/D="))).join(" ").slice(3)`,
      `fs.mkdirSync(dir, { recursive: true })`,
      `for (const name of ["qualitylayer-cli.exe", "qualitylayer-launcher.exe", "QualityLayer.exe"])`,
      `  fs.copyFileSync(process.env.QL_FAKE_CLI, path.join(dir, name))`,
      // An unattended bootstrap must not invoke a repair that could show consent or UAC.
      `fs.writeFileSync(path.join(dir, "QualityLayer-Windows-Repair.ps1"), "throw 'Unattended setup invoked the Defender repair'\\n")`,
      "",
    ].join("\n"),
  )
  trace("compile-setup-done", { bytes: Bun.file(setup).size })
  process.env.QL_FAKE_CLI = cli
  for (const cpu of ["x64"]) {
    files.set(`QualityLayer-${VERSION}-${cpu}-setup.exe`, await Bun.file(setup).bytes())
    files.set(`qualitylayer-windows-${cpu}.exe`, await Bun.file(cli).bytes())
  }
  publishedSums = sumsOf(Object.fromEntries(files))
  trace("immutable-assets-published", { assets: files.size })
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const name = new URL(request.url).pathname.split("/").at(-1) ?? ""
      trace("mirror-request", {
        asset:
          name === "SHA256SUMS" || name === "SHA256SUMS.sig" || files.has(name) ? name : "unknown",
        fault,
      })
      if (name === "SHA256SUMS") return new Response(sums())
      if (name === "SHA256SUMS.sig")
        return fault === "no signature"
          ? new Response("not found", { status: 404 })
          : new Response((fault === "wrong key" ? makeSigner() : signer).sign(sums()))
      const bytes = files.get(name)
      return bytes === undefined
        ? new Response("not found", { status: 404 })
        : new Response(new Blob([new Uint8Array(bytes)]))
    },
  })
}, 180_000)

afterAll(() => {
  if (process.platform === "win32") trace("fixture-cleanup-start")
  server?.stop(true)
  if (work !== "") rmSync(work, { recursive: true, force: true })
  if (process.platform === "win32") trace("fixture-cleanup-done")
})

let repo: TmpRepo
afterEach(async () => {
  fault = "none"
  trace("case-cleanup-start")
  // Windows may keep a file of the temp home busy or deny its removal for a moment after PowerShell
  // has ended (its own caches live there); what the test checks is already decided, so the cleanup
  // tries again, then leaves the folder to the runner, which discards it.
  for (let attempt = 1; repo !== undefined; attempt++) {
    try {
      repo.cleanup()
      trace("case-cleanup-done", { attempt })
      return
    } catch (error) {
      if (attempt === 10) {
        console.warn(`the temp home ${repo.root} could not be removed: ${error}`)
        return
      }
      await Bun.sleep(1000)
    }
  }
})

/** Run install.ps1 in a temp user home against the local mirror. */
async function runInstaller(
  shell: string,
  r: TmpRepo,
  args: string[],
  env: Record<string, string> = {},
  entry: "file" | "iex" | "marked" = "file",
) {
  const local = join(r.home, "Patrick's AppData", "Local")
  const record = join(r.root, "calls.txt")
  const loader = join(r.root, "iex.ps1")
  if (entry === "iex")
    writeFileSync(
      loader,
      `Get-Content -LiteralPath '${SCRIPT.replaceAll("'", "''")}' -Raw | Invoke-Expression\n`,
    )
  if (entry === "marked")
    writeFileSync(
      loader,
      `
function Invoke-WebRequest {
    [CmdletBinding()]param([switch]$UseBasicParsing, $Uri, $OutFile)
    Microsoft.PowerShell.Utility\\Invoke-WebRequest @PSBoundParameters
    if ($OutFile -like '*setup.exe') {
        Set-Content -LiteralPath $OutFile -Stream Zone.Identifier -Value "[ZoneTransfer]\nZoneId=3" -Encoding ASCII
    }
}
& '${SCRIPT.replaceAll("'", "''")}' -NonInteractive
`,
    )
  const proc = Bun.spawn(
    [
      shell,
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-File",
      entry === "file" ? SCRIPT : loader,
      ...args,
    ],
    {
      cwd: r.home,
      env: {
        ...r.env,
        PROCESSOR_ARCHITECTURE: process.env.PROCESSOR_ARCHITECTURE ?? "AMD64",
        LOCALAPPDATA: local,
        QL_FAKE_CLI: process.env.QL_FAKE_CLI ?? "",
        QL_RECORD: record,
        QUALITYLAYER_RELEASE_BASE: `http://127.0.0.1:${server?.port}`,
        QUALITYLAYER_RELEASE_SIGNER: signer.publicKey,
        VERSION,
        ...env,
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const installerStarted = performance.now()
  trace("installer-spawned", {
    pid: proc.pid,
    entry,
    fault,
    mode: args.includes("-CliOnly") ? "cli" : "app",
  })
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  trace("installer-exited", {
    pid: proc.pid,
    exitCode: code,
    durationMs: Math.round(performance.now() - installerStarted),
  })
  const calls = existsSync(record) ? readFileSync(record, "utf8").trim().split("\n") : []
  return { out, err, code, calls, app: join(local, "Programs", "QualityLayer") }
}

for (const shell of SHELLS) {
  describe.skipIf(process.platform !== "win32")(`install.ps1 on Windows (${shell})`, () => {
    beforeEach(() => {
      caseNumber++
      caseShell = shell === PWSH ? "pwsh" : "windows-powershell"
      trace("case-start")
    })
    const install = (r: TmpRepo, args: string[], env: Record<string, string> = {}) =>
      runInstaller(shell, r, args, env)
    test("refuses unsupported Windows ARM64 before downloading or running an installer", async () => {
      repo = await tmpRepo({ licence: "none" })
      const result = await install(repo, ["-NonInteractive"], {
        PROCESSOR_ARCHITECTURE: "ARM64",
        PROCESSOR_ARCHITEW6432: "ARM64",
      })
      expect(result.code).not.toBe(0)
      expect(result.err).toContain("Windows ARM64 is not supported")
      expect(result.calls).toEqual([])
    })
    test("runs the setup per user and silently, then installs through the App's command line", async () => {
      repo = await tmpRepo({ licence: "none" })
      const result = await install(repo, ["-NonInteractive"])
      expect(result.err).toBe("")
      expect(result.code).toBe(0)
      expect(result.out.split("\n")[0]).toContain("with a screen")
      expect(result.calls).toEqual([
        `setup /S /D=${result.app}`,
        `cli install --non-interactive --app ${result.app}`,
      ])
    }, 180_000)

    test("removes a real Windows download marker after signed verification", async () => {
      repo = await tmpRepo({ licence: "none" })
      const result = await runInstaller(shell, repo, [], {}, "marked")
      expect(result.err).toBe("")
      expect(result.code).toBe(0)
      expect(result.calls).toEqual([
        `setup /S /D=${result.app}`,
        `cli install --non-interactive --app ${result.app}`,
      ])
    }, 180_000)

    test("the user's iex entry point installs successfully with redirected input", async () => {
      repo = await tmpRepo({ licence: "none" })
      const result = await runInstaller(shell, repo, [], {}, "iex")
      expect(result.err).toBe("")
      expect(result.code).toBe(0)
      expect(result.calls).toEqual([
        `setup /S /D=${result.app}`,
        `cli install --non-interactive --app ${result.app}`,
      ])
    }, 180_000)

    test("-CliOnly installs the command line alone", async () => {
      repo = await tmpRepo({ licence: "none" })
      const result = await install(repo, ["-NonInteractive", "-CliOnly"])
      expect(result.code).toBe(0)
      expect(result.calls).toEqual(["cli install --non-interactive --cli-only"])
      expect(existsSync(result.app)).toBe(false)
    }, 180_000)

    test("a setup whose hash differs from its signed line is never run", async () => {
      repo = await tmpRepo({ licence: "none" })
      fault = "tamper"
      const result = await install(repo, ["-NonInteractive"])
      expect(result.code).toBe(1)
      expect(result.err + result.out).toContain("Checksum mismatch")
      expect(result.calls).toEqual([])
      // PowerShell keeps its own caches in the home, so the check is for what QualityLayer would add.
      expect(existsSync(result.app)).toBe(false)
      expect(existsSync(join(repo.home, ".qualitylayer"))).toBe(false)
    }, 180_000)

    test("a genuinely signed release of another version installs no command line", async () => {
      repo = await tmpRepo({ licence: "none" })
      fault = "another version"
      const result = await install(repo, ["-NonInteractive", "-CliOnly"])
      expect(result.code).toBe(1)
      expect(result.err + result.out).toContain("is for another version than")
      expect(result.calls).toEqual([])
    }, 180_000)

    test("a user part that starts like a loopback address keeps the built-in key", async () => {
      repo = await tmpRepo({ licence: "none" })
      const result = await install(repo, ["-NonInteractive"], {
        QUALITYLAYER_RELEASE_BASE: `http://127.0.0.1:80@127.0.0.1:${server?.port}`,
      })
      expect(result.code).toBe(1)
      expect(result.err + result.out).toContain("not signed by QualityLayer")
      expect(result.calls).toEqual([])
      expect(existsSync(result.app)).toBe(false)
    }, 180_000)

    test.each([
      ["a missing signature", "no signature"],
      ["a signature by another key", "wrong key"],
    ] as const)(
      "%s stops the install with exit 1 and runs nothing",
      async (_name, kind) => {
        repo = await tmpRepo({ licence: "none" })
        fault = kind
        const result = await install(repo, ["-NonInteractive"])
        expect(result.code).toBe(1)
        expect(result.err + result.out).toContain("not signed by QualityLayer")
        expect(result.calls).toEqual([])
        expect(existsSync(result.app)).toBe(false)
        expect(existsSync(join(repo.home, ".qualitylayer"))).toBe(false)
      },
      180_000,
    )
  })
}
