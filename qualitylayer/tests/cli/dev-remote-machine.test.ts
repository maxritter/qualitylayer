import { afterEach, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  checkDockerAvailable,
  createSandboxWorkspace,
  cutTransport,
  parseArgs,
  restoreTransport,
  sshdTunnelMarker,
  usageText,
} from "../../scripts/dev-remote-machine.ts"

const SCRIPT = join(import.meta.dir, "..", "..", "scripts", "dev-remote-machine.ts")
const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function makeFakeBin(name: string, logPath: string, body: string): string {
  const dir = mkdtempSync(join(tmpdir(), `ql-fake-${name}-`))
  tempDirs.push(dir)
  const script = join(dir, name)
  writeFileSync(script, `#!/bin/sh\necho "$*" >> "${logPath}"\n${body}\n`)
  chmodSync(script, 0o755)
  return script
}

test("dev:remote-machine --help prints commands and exits 0 without touching host files", () => {
  const proc = Bun.spawnSync([process.execPath, "run", SCRIPT, "--help"], {
    stdout: "pipe",
    stderr: "pipe",
  })
  expect(proc.exitCode).toBe(0)
  const out = new TextDecoder().decode(proc.stdout)
  expect(out).toContain("dev:remote-machine")
  expect(out).toContain("cut")
  expect(out).toContain("restore")
  expect(out).toContain("stop")
  expect(usageText()).toContain("--check")
})

test("dev:remote-machine refuses cleanly when Docker is unavailable", () => {
  const missing = checkDockerAvailable("/nonexistent-docker-binary-for-test")
  expect(missing.ok).toBe(false)
  if (!missing.ok) {
    expect(missing.message).toContain("Docker is unavailable")
  }

  const proc = Bun.spawnSync([process.execPath, "run", SCRIPT, "--check"], {
    env: { ...process.env, QL_DOCKER_BIN: "/nonexistent-docker-binary-for-test" },
    stdout: "pipe",
    stderr: "pipe",
  })
  expect(proc.exitCode).toBe(1)
  expect(new TextDecoder().decode(proc.stderr)).toContain("Docker is unavailable")
})

test("sandbox workspace stays inside tmpdir and cleans up completely", () => {
  const ws = createSandboxWorkspace()
  expect(existsSync(ws.root)).toBe(true)
  expect(ws.sshConfig.startsWith(ws.root)).toBe(true)
  expect(ws.qlHome.startsWith(ws.root)).toBe(true)
  expect(ws.root.includes("/.ssh")).toBe(false)
  expect(ws.root.includes("/.qualitylayer")).toBe(false)
  ws.cleanup()
  expect(existsSync(ws.root)).toBe(false)
  expect(parseArgs(["--name", "mini-test", "--check"]).name).toBe("mini-test")
})

test("interactive cut kills live sshd exec tunnels, restore clears gate, and stop tears down cleanly", () => {
  const logDir = mkdtempSync(join(tmpdir(), "ql-dev-log-"))
  tempDirs.push(logDir)
  const dockerLog = join(logDir, "docker.log")
  const pkillLog = join(logDir, "pkill.log")
  const fakeDocker = makeFakeBin(
    "docker",
    dockerLog,
    'if [ "$1" = "info" ]; then echo "29.4.0"; fi',
  )
  const fakePkill = makeFakeBin("pkill", pkillLog, "exit 0")

  // Unit check for cutTransport / restoreTransport helpers
  const ws = createSandboxWorkspace()
  cutTransport(ws.gateFile, "ql-dev-test-1", fakePkill)
  expect(existsSync(ws.gateFile)).toBe(true)
  expect(readFileSync(pkillLog, "utf8")).toContain(sshdTunnelMarker("ql-dev-test-1"))
  restoreTransport(ws.gateFile)
  expect(existsSync(ws.gateFile)).toBe(false)
  ws.cleanup()

  // End-to-end interactive session via stdin: cut -> status -> restore -> status -> stop
  const proc = Bun.spawnSync([process.execPath, "run", SCRIPT, "--name", "mini-live"], {
    env: { ...process.env, QL_DOCKER_BIN: fakeDocker, QL_PKILL_BIN: fakePkill },
    stdin: new TextEncoder().encode("cut\nstatus\nrestore\nstatus\nstop\n"),
    stdout: "pipe",
    stderr: "pipe",
  })
  expect(proc.exitCode).toBe(0)
  const out = new TextDecoder().decode(proc.stdout)
  expect(out).toContain("gate=cut")
  expect(out).toContain("gate=open")
  const sshMatch = out.match(/SSH config:\s+(\S+)/)
  expect(sshMatch).toBeTruthy()
  // Workspace is cleaned up on exit
  if (sshMatch?.[1]) expect(existsSync(sshMatch[1])).toBe(false)
  const dockerCalls = readFileSync(dockerLog, "utf8")
  expect(dockerCalls).toContain("mock-agent.sh")
  expect(dockerCalls).toContain("rm --force ql-dev-remote-machine-")
  const pkillCalls = readFileSync(pkillLog, "utf8")
  expect(pkillCalls).toContain("QL_DEV_SANDBOX=ql-dev-remote-machine-")
})

test("SIGINT tears down the container and removes the temporary sandbox workspace", async () => {
  const logDir = mkdtempSync(join(tmpdir(), "ql-dev-sigint-"))
  tempDirs.push(logDir)
  const dockerLog = join(logDir, "docker.log")
  const pkillLog = join(logDir, "pkill.log")
  const fakeDocker = makeFakeBin(
    "docker",
    dockerLog,
    'if [ "$1" = "info" ]; then echo "29.4.0"; fi',
  )
  const fakePkill = makeFakeBin("pkill", pkillLog, "exit 0")

  const proc = Bun.spawn([process.execPath, "run", SCRIPT, "--name", "mini-sigint"], {
    env: { ...process.env, QL_DOCKER_BIN: fakeDocker, QL_PKILL_BIN: fakePkill },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  })
  const reader = proc.stdout.getReader()
  let out = ""
  const deadline = Date.now() + 45_000
  while (!out.includes("Commands: cut") && Date.now() < deadline) {
    const chunk = await reader.read()
    if (chunk.done) break
    out += new TextDecoder().decode(chunk.value)
  }
  const sshMatch = out.match(/SSH config:\s+(\S+)/)
  expect(sshMatch).toBeTruthy()
  proc.kill("SIGINT")
  const exitCode = await proc.exited
  expect(exitCode).toBe(0)
  if (sshMatch?.[1]) expect(existsSync(sshMatch[1])).toBe(false)
  expect(readFileSync(dockerLog, "utf8")).toContain("rm --force ql-dev-remote-machine-")
})
