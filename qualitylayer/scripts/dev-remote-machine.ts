#!/usr/bin/env bun
// Interactive single-hardware Docker sandbox for testing QualityLayer remote machines locally.
// Boots an isolated Ubuntu+sshd container (reusing tests/proof/machines/Dockerfile) with a
// temporary SSH config and isolated QUALITYLAYER_HOME (never touching ~/.ssh or ~/.qualitylayer),
// exposing interactive `cut`, `restore`, `status`, and `stop` commands with clean SIGINT teardown.

import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"

const IMAGE = "ql-dev-remote-machine"
const DOCKERFILE_DIR = join(import.meta.dir, "..", "tests", "proof", "machines")

export type SandboxOptions = {
  dockerBin: string
  pkillBin: string
  help: boolean
  check: boolean
  name: string
}

export function parseArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): SandboxOptions {
  let name = "local-docker-mini"
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--name" && argv[i + 1]) name = argv[i + 1] as string
  }
  return {
    dockerBin: env.QL_DOCKER_BIN || "docker",
    pkillBin: env.QL_PKILL_BIN || "pkill",
    help: argv.includes("--help") || argv.includes("-h"),
    check: argv.includes("--check"),
    name,
  }
}

export function usageText(): string {
  return [
    "Usage: bun run dev:remote-machine [--name <machine-name>] [--check] [--help]",
    "",
    "Boots an isolated Ubuntu+SSH Docker container with QualityLayer for single-hardware",
    "remote-machine testing without touching ~/.ssh or ~/.qualitylayer.",
    "",
    "Options:",
    "  --name <name>  Friendly machine name (default: local-docker-mini)",
    "  --check        Verify Docker availability and print isolated sandbox paths, then exit",
    "  --help, -h     Show this help",
    "",
    "Interactive commands once running:",
    "  cut            Cut the SSH transport gate (simulates network/tunnel drop)",
    "  restore        Restore the SSH transport gate",
    "  status         Show container and gate status",
    "  stop           Tear down the container and temporary files cleanly",
  ].join("\n")
}

export function checkDockerAvailable(
  dockerBin: string,
): { ok: true; version: string } | { ok: false; message: string } {
  const probe = spawnSync(dockerBin, ["info", "--format", "{{.ServerVersion}}"], {
    encoding: "utf8",
    timeout: 10_000,
  })
  if (probe.error || probe.status !== 0) {
    const detail = probe.error?.message || probe.stderr?.trim() || "daemon not reachable"
    return {
      ok: false,
      message: `Docker is unavailable (${detail}). Start Docker Desktop or Colima and retry \`bun run dev:remote-machine\`.`,
    }
  }
  return { ok: true, version: probe.stdout.trim() || "unknown" }
}

export const MOCK_AGENT_SCRIPT = `#!/bin/sh
case "$1" in --version) echo "codex-cli 0.163.0"; exit 0 ;; esac
(while :; do date +%s >> "$HOME/agent-ticks"; sleep 1; done) &
ticker=$!
printf 'Ready\\n'
cat >> "$HOME/agent-typed"
kill "$ticker" 2>/dev/null
`

export function sshdTunnelMarker(container: string): string {
  return `QL_DEV_SANDBOX=${container} -u root ${container} /usr/sbin/sshd`
}

export function cutTransport(gateFile: string, container: string, pkillBin = "pkill"): void {
  writeFileSync(gateFile, "")
  spawnSync(pkillBin, ["-f", "--", sshdTunnelMarker(container)], { stdio: "ignore" })
}

export function restoreTransport(gateFile: string): void {
  rmSync(gateFile, { force: true })
}

export function createSandboxWorkspace(prefix = "ql-dev-remote-"): {
  root: string
  sshConfig: string
  qlHome: string
  gateFile: string
  cleanup: () => void
} {
  const root = mkdtempSync(join(tmpdir(), prefix))
  chmodSync(root, 0o700)
  return {
    root,
    sshConfig: join(root, "ssh_config"),
    qlHome: join(root, "ql-home"),
    gateFile: join(root, "gate-cut"),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

type Workspace = ReturnType<typeof createSandboxWorkspace>

type Sandbox = {
  opts: SandboxOptions
  ws: Workspace
  dockerVersion: string
  container: string
  keyPath: string
}

/** A step of the start that failed; its message is what the person reads. */
class SandboxError extends Error {}

function buildImage(sandbox: Sandbox): void {
  const build = spawnSync(
    sandbox.opts.dockerBin,
    ["build", "--quiet", "-t", IMAGE, DOCKERFILE_DIR],
    {
      encoding: "utf8",
    },
  )
  if (build.status !== 0) {
    throw new SandboxError(`Failed to build sandbox image: ${build.stderr}`)
  }
}

function createKey(sandbox: Sandbox): void {
  const keygen = spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", sandbox.keyPath], {
    encoding: "utf8",
  })
  if (keygen.status !== 0) {
    throw new SandboxError(`ssh-keygen failed: ${keygen.stderr}`)
  }
}

async function startContainer(sandbox: Sandbox): Promise<void> {
  const offered = join(sandbox.ws.root, "keys")
  spawnSync("mkdir", ["-p", offered])
  writeFileSync(join(offered, "id.pub"), await Bun.file(`${sandbox.keyPath}.pub`).text())
  writeFileSync(
    join(offered, "proof.conf"),
    "PasswordAuthentication no\nKbdInteractiveAuthentication no\nPubkeyAuthentication yes\n",
  )
  const run = spawnSync(
    sandbox.opts.dockerBin,
    [
      "run",
      "--detach",
      "--network",
      "none",
      "--name",
      sandbox.container,
      "-v",
      `${offered}:/keys:ro`,
      IMAGE,
    ],
    { encoding: "utf8" },
  )
  if (run.status !== 0) {
    throw new SandboxError(`docker run failed: ${run.stderr}`)
  }
}

function installAgent(sandbox: Sandbox): void {
  // Install scriptable mock agent + QualityLayer workspace scaffolding inside the container.
  const mockAgentLocal = join(sandbox.ws.root, "mock-agent.sh")
  writeFileSync(mockAgentLocal, MOCK_AGENT_SCRIPT)
  chmodSync(mockAgentLocal, 0o755)
  spawnSync(
    sandbox.opts.dockerBin,
    ["cp", mockAgentLocal, `${sandbox.container}:/home/dev/mock-agent.sh`],
    {
      stdio: "ignore",
    },
  )
  spawnSync(
    sandbox.opts.dockerBin,
    [
      "exec",
      "-u",
      "root",
      sandbox.container,
      "bash",
      "-c",
      "mkdir -p /home/dev/repo /home/dev/.qualitylayer && chown -R dev:dev /home/dev/repo /home/dev/.qualitylayer /home/dev/mock-agent.sh && chmod 755 /home/dev/mock-agent.sh",
    ],
    { stdio: "ignore" },
  )
  const qlLinuxBin = join(import.meta.dir, "..", "dist", "qualitylayer-linux")
  if (existsSync(qlLinuxBin)) {
    spawnSync(
      sandbox.opts.dockerBin,
      ["exec", "-u", "dev", sandbox.container, "mkdir", "-p", "/home/dev/.qualitylayer/bin"],
      { stdio: "ignore" },
    )
    spawnSync(
      sandbox.opts.dockerBin,
      ["cp", qlLinuxBin, `${sandbox.container}:/home/dev/.qualitylayer/bin/qualitylayer`],
      { stdio: "ignore" },
    )
  }
  // Start a background ticking mock agent inside the container so remote sessions have live output.
  spawnSync(
    sandbox.opts.dockerBin,
    [
      "exec",
      "--detach",
      "-u",
      "dev",
      sandbox.container,
      "bash",
      "-lc",
      "nohup /home/dev/mock-agent.sh >/home/dev/mock-agent.log 2>&1 </dev/null &",
    ],
    { stdio: "ignore" },
  )
}

function writeSshConfig(sandbox: Sandbox): void {
  const proxy = join(sandbox.ws.root, "proxy.sh")
  writeFileSync(
    proxy,
    `${[
      "#!/bin/sh",
      `if [ -e '${sandbox.ws.gateFile}' ]; then echo 'sandbox connection cut' >&2; exit 1; fi`,
      `exec ${sandbox.opts.dockerBin} exec -i -e QL_DEV_SANDBOX=${sandbox.container} -u root ${sandbox.container} /usr/sbin/sshd -i`,
    ].join("\n")}\n`,
  )
  chmodSync(proxy, 0o755)
  writeFileSync(
    sandbox.ws.sshConfig,
    [
      `Host ${sandbox.opts.name}`,
      "  HostName 127.0.0.1",
      `  ProxyCommand ${proxy}`,
      "  User dev",
      `  IdentityFile "${sandbox.keyPath}"`,
      "  IdentitiesOnly yes",
      "  IdentityAgent none",
      "  StrictHostKeyChecking no",
      `  UserKnownHostsFile "${join(sandbox.ws.root, "known_hosts")}"`,
      "",
    ].join("\n"),
  )
}

function printReady(sandbox: Sandbox): void {
  console.log(
    `Remote-machine sandbox ready (${sandbox.container}, Docker ${sandbox.dockerVersion}).`,
  )
  console.log(`  SSH config:        ${sandbox.ws.sshConfig}`)
  console.log(`  Isolated QL home:  ${sandbox.ws.qlHome}`)
  console.log(`  Host alias:        ${sandbox.opts.name}`)
  console.log(`  Mock agent:        /home/dev/mock-agent.sh (ticks -> ~/agent-ticks)`)
  console.log(`  Test SSH command:  ssh -F "${sandbox.ws.sshConfig}" ${sandbox.opts.name} uname -a`)
  console.log("Commands: cut | restore | status | stop")
}

const STOP_COMMANDS = new Set(["stop", "quit", "exit"])

/** Carries out one interactive command and says what happened. */
function answerCommand({ opts, ws, container }: Sandbox, command: string): string {
  switch (command) {
    case "cut":
      cutTransport(ws.gateFile, container, opts.pkillBin)
      return "SSH transport cut (gate active, live tunnels terminated)."
    case "restore":
      restoreTransport(ws.gateFile)
      return "SSH transport restored."
    case "status":
      return `container=${container} gate=${existsSync(ws.gateFile) ? "cut" : "open"} sshConfig=${ws.sshConfig}`
    default:
      return "Unknown command. Use: cut | restore | status | stop"
  }
}

async function readCommands(sandbox: Sandbox): Promise<void> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: "sandbox> ",
  })
  rl.prompt()
  await new Promise<void>((resolve) => {
    rl.on("line", (line) => {
      const cmd = line.trim().toLowerCase()
      if (STOP_COMMANDS.has(cmd)) {
        rl.close()
        return
      }
      if (cmd !== "") console.log(answerCommand(sandbox, cmd))
      rl.prompt()
    })
    rl.on("close", resolve)
  })
}

/** Removes the sandbox once, however it ends: a stop, a signal or a step that failed. */
function teardownOnce({ opts, ws, container }: Sandbox): () => void {
  let cleaned = false
  return () => {
    if (cleaned) return
    cleaned = true
    spawnSync(opts.pkillBin, ["-f", "--", sshdTunnelMarker(container)], { stdio: "ignore" })
    spawnSync(opts.dockerBin, ["rm", "--force", container], { stdio: "ignore" })
    ws.cleanup()
  }
}

async function runContainer(sandbox: Sandbox): Promise<number> {
  const teardown = teardownOnce(sandbox)
  process.on("SIGINT", () => {
    console.log("\nStopping remote-machine sandbox…")
    teardown()
    process.exit(0)
  })
  process.on("SIGTERM", () => {
    teardown()
    process.exit(0)
  })
  try {
    buildImage(sandbox)
    createKey(sandbox)
    await startContainer(sandbox)
    installAgent(sandbox)
    writeSshConfig(sandbox)
    printReady(sandbox)
    await readCommands(sandbox)
    return 0
  } catch (error) {
    if (!(error instanceof SandboxError)) throw error
    console.error(error.message)
    return 1
  } finally {
    teardown()
  }
}

async function runSandbox(opts: SandboxOptions): Promise<number> {
  if (opts.help) {
    console.log(usageText())
    return 0
  }
  const docker = checkDockerAvailable(opts.dockerBin)
  if (!docker.ok) {
    console.error(docker.message)
    return 1
  }
  const ws = createSandboxWorkspace()
  if (opts.check) {
    console.log(
      JSON.stringify({
        ok: true,
        dockerVersion: docker.version,
        name: opts.name,
        isolatedRoot: ws.root,
        sshConfig: ws.sshConfig,
        qlHome: ws.qlHome,
      }),
    )
    ws.cleanup()
    return 0
  }
  return runContainer({
    opts,
    ws,
    dockerVersion: docker.version,
    container: `${IMAGE}-${process.pid}`,
    keyPath: join(ws.root, "id_ed25519"),
  })
}

if (import.meta.main) {
  process.exit(await runSandbox(parseArgs(process.argv.slice(2))))
}
