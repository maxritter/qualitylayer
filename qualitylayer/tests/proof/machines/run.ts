// Machines, proved against a real machine: a Linux with an ssh server gets QualityLayer from
// install.sh (a local release mirror), and this computer's
// side reaches it only through the system's `ssh`, with a key pair, a known-hosts file and an ssh
// config made for the run in a temporary folder. The real `~/.ssh` and the real home are neither
// read nor written. The machine is a container (macOS, Linux; no network, its ssh reached through
// `docker exec`) or a WSL distribution (Windows).
//
//   bun run proof:machines [--step <name>]... [--machine docker|wsl|self] [--evidence <folder>]
//
// Without --step every step runs. Each prints `pass <name>` or `FAIL <name>: <reason>`; the run
// exits 0 only when all of them passed. A step that needs a container is skipped on another kind of
// machine unless it was named. With --evidence (or QUALITYLAYER_EVIDENCE) it writes
// machines-proof.txt, the transcript, and machines-proof.json, the result with the commit it ran on,
// and a folder per page step with its screenshots and the facts it read.
//
// The steps that drive the real page (add-page, own-page, no-sign-in-crosses, question-reaches,
// approval-reaches, offline-page, needs-you-page, no-switcher, remove-keeps-page)
// run this checkout's built QualityLayer as this computer's server and a headless Chromium with a
// throwaway profile in front of it, against two containers: one with QualityLayer and one whose page
// never confirms a switcher (silent-page.ts). They share a container of their own and run in this order.

import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { systemSshProgram } from "../../../src/server/machines/ssh.ts"
import { makeSigner, versionLine } from "../../helpers/releaseSigning.ts"
import { type Machine, must, run, type Setup } from "./machine.ts"
import { dockerMachine, type Variant } from "./machine-docker.ts"
import { selfMachine } from "./machine-self.ts"
import { wslMachine } from "./machine-wsl.ts"
import { STEPS, type World } from "./steps.ts"
import type { Second } from "./world.ts"

const root = join(import.meta.dir, "..", "..", "..")
const VERSION = "13.99.0-proof.1"
const WINDOWS = process.platform === "win32"
const flag = (name: string): string | undefined => {
  const at = process.argv.indexOf(name)
  return at === -1 ? undefined : process.argv[at + 1]
}
const evidenceDir = flag("--evidence") ?? process.env.QUALITYLAYER_EVIDENCE
// Windows has WSL; a Mac runner has no Docker and is its own machine; everything else has Docker.
const onMacRunner = process.platform === "darwin" && process.env.GITHUB_ACTIONS === "true"
const kind = flag("--machine") ?? (WINDOWS ? "wsl" : onMacRunner ? "self" : "docker")
// A WSL distribution is x64; a container has this computer's own architecture.
const ARCH = kind === "wsl" || process.arch !== "arm64" ? "x64" : "arm64"
const named = process.argv.flatMap((arg, at) => (arg === "--step" ? [process.argv[at + 1]] : []))
const chosen = STEPS.filter((step) => named.length === 0 || named.includes(step.name))
if (
  chosen.length === 0 ||
  named.some((name) => !STEPS.some((step) => step.name === name)) ||
  !["docker", "wsl", "self"].includes(kind)
) {
  console.error(
    `usage: proof:machines [--step ${STEPS.map((step) => step.name).join("|")}]... [--machine docker|wsl|self] [--evidence <folder>]`,
  )
  process.exit(2)
}

const transcript: string[] = []
const say = (line: string) => {
  transcript.push(line)
  console.log(line)
}

/** A tool that comes with ssh: beside Windows' own ssh.exe there, on the PATH elsewhere. */
const sshTool = (name: string): string =>
  WINDOWS ? join(systemSshProgram(), "..", `${name}.exe`) : name

// A short folder: the forward's socket file lies under it, and a socket's path has a length limit.
const scratch = mkdtempSync(join(tmpdir(), "ql-mp-"))
if (!WINDOWS) chmodSync(scratch, 0o700)
let machine: Machine | undefined
const results: {
  step: string
  result: "pass" | "fail" | "skip"
  reason?: string
  seconds?: number
}[] = []

/** What a step started that goes with its machine: its server, its browser, its forwards. */
let ends: (() => Promise<void> | void)[] = []
async function endAll(): Promise<void> {
  const todo = ends.reverse()
  ends = []
  for (const end of todo) {
    try {
      await end()
    } catch (error) {
      say(`something a step started did not end cleanly: ${String(error)}`)
    }
  }
}

/** One host of an ssh config: the machine under the name `name`, on the line of its connection. */
function hostBlock(
  made: Machine,
  knownHosts: string,
  name: string,
  key: string,
  line: string,
): string {
  return [
    `Host ${name}`,
    "  HostName 127.0.0.1",
    made.transport === undefined
      ? `  Port ${made.port}`
      : `  ProxyCommand ${made.transport.command(line)}`,
    `  User ${made.user}`,
    `  IdentityFile "${join(scratch, "keys", key)}"`,
    "  IdentitiesOnly yes",
    "  IdentityAgent none",
    `  UserKnownHostsFile "${knownHosts}"`,
    "",
  ].join("\n")
}

/** The machine of a kind and its world: its host keys, the run's ssh config and the steps' view of it. */
async function bring(setup: Setup, variant: Variant): Promise<{ machine: Machine; world: World }> {
  const made =
    kind === "wsl"
      ? await wslMachine(setup, say)
      : kind === "self"
        ? await selfMachine(setup)
        : await dockerMachine(setup, ARCH, variant)
  machine = made
  say(
    `the machine: ${made.what}, ${
      variant === "bare"
        ? "no QualityLayer"
        : `QualityLayer ${must("version", made.inside("~/.qualitylayer/bin/qualitylayer --version"))}`
    }, ${made.transport === undefined ? `sshd on 127.0.0.1:${made.port}` : "no network, ssh through docker exec"}`,
  )

  // The run's own known hosts and ssh config: the machine under three names, one per key and line.
  const knownHosts = join(scratch, `known_hosts-${variant}`)
  if (made.transport !== undefined) {
    writeFileSync(knownHosts, `127.0.0.1 ${made.transport.hostKey}\n`)
  } else if (made.hostKey !== undefined && made.hostKey !== "") {
    // ssh looks a host on another port up as "[host]:port".
    const name = made.port === "22" ? "127.0.0.1" : `[127.0.0.1]:${made.port}`
    writeFileSync(knownHosts, `${name} ${made.hostKey}\n`)
  } else {
    let scanned = ""
    for (let tries = 0; tries < 60 && scanned === ""; tries++) {
      const scan = spawnSync(sshTool("ssh-keyscan"), ["-p", made.port, "127.0.0.1"], {
        encoding: "utf8",
      })
      scanned = scan.stdout ?? ""
      if (scanned === "") await Bun.sleep(500)
    }
    if (scanned === "")
      throw new Error(
        `ssh-keyscan read no host key from the machine\n${made.diagnose?.() ?? ""}`.trim(),
      )
    const told = made.diagnose?.()
    if (told !== undefined && kind === "self") say(told)
    writeFileSync(knownHosts, scanned)
  }
  const keys = join(scratch, "keys")
  const sshConfig = join(scratch, `ssh_config-${variant}`)
  const host = (name: string, key: string, line: string) =>
    hostBlock(made, knownHosts, name, key, line)
  writeFileSync(
    sshConfig,
    host("ql-proof-box", "id", "box") +
      host("ql-proof-refused", "refused", "box") +
      host("ql-proof-cut", "id", "cut"),
  )
  // A second container, made when a step asks for it: it serves a page that never confirms a switcher.
  let other: Second | undefined
  const second = async (): Promise<Second> => {
    if (other !== undefined) return other
    const silent = await dockerMachine(setup, ARCH, "silent")
    ends.push(() => silent.stop())
    const box = silent.box
    if (box === undefined || silent.transport === undefined)
      throw new Error("the second machine is not a container")
    const known = join(scratch, "known_hosts-silent")
    writeFileSync(known, `127.0.0.1 ${silent.transport.hostKey}\n`)
    say(`the second machine: ${silent.what}, no QualityLayer, no network, ssh through docker exec`)
    other = {
      inside: silent.inside,
      box,
      block: (name) => hostBlock(silent, known, name, "id", "box"),
    }
    return other
  }
  const world: World = {
    scratch,
    sshConfig,
    host: "ql-proof-box",
    refusedHost: "ql-proof-refused",
    cutHost: "ql-proof-cut",
    refusedKey: await Bun.file(join(keys, "refused.pub")).text(),
    inside: made.inside,
    say,
    box: made.box,
    block: host,
    ...(evidenceDir === undefined ? {} : { evidence: resolve(evidenceDir) }),
    ...(kind === "docker" ? { second } : {}),
    onEnd: (end) => {
      ends.push(end)
    },
  }
  return { machine: made, world }
}

try {
  // The release mirror: this checkout's CLI for the machine's Linux, as install.sh reads it.
  const asset = `qualitylayer-linux-${ARCH}`
  const mirror = join(scratch, "mirror")
  mkdirSync(join(mirror, "download", `v${VERSION}`), { recursive: true })
  const binary = join(mirror, "download", `v${VERSION}`, asset)
  // A Mac runner that is its own machine gets this checkout's command line directly, no Linux one.
  const built =
    kind === "self"
      ? null
      : Bun.spawnSync(
          [
            "bun",
            "run",
            "scripts/build/build.ts",
            "--target",
            `bun-linux-${ARCH}`,
            "--out",
            binary,
          ],
          {
            cwd: root,
            env: { ...process.env, QUALITYLAYER_VERSION: VERSION },
            stdout: "ignore",
            stderr: "inherit",
          },
        )
  if (built === null) writeFileSync(binary, "")
  else if (built.exitCode !== 0) throw new Error("building the Linux CLI failed")
  const digest = createHash("sha256")
    .update(new Uint8Array(await Bun.file(binary).arrayBuffer()))
    .digest("hex")
  const signer = makeSigner()
  const sums = `${digest}  ${asset}\n${versionLine(VERSION)}`
  writeFileSync(join(mirror, "download", `v${VERSION}`, "SHA256SUMS"), sums)
  writeFileSync(join(mirror, "download", `v${VERSION}`, "SHA256SUMS.sig"), signer.sign(sums))

  // Two key pairs of this run: one the machine accepts, one it does not.
  const keys = join(scratch, "keys")
  mkdirSync(keys, { mode: 0o700 })
  for (const name of ["id", "refused"]) {
    const file = join(keys, name)
    must(
      `ssh-keygen ${name}`,
      run(sshTool("ssh-keygen"), ["-q", "-t", "ed25519", "-N", "", "-C", "ql-proof", "-f", file]),
    )
    // Windows' ssh refuses a private key that other accounts can read.
    if (WINDOWS)
      must(
        `close ${name} to other accounts`,
        run("icacls", [file, "/inheritance:r", "/grant:r", `${process.env.USERNAME}:F`]),
      )
  }

  const setup: Setup = {
    scratch,
    root,
    mirror,
    version: VERSION,
    signer: signer.publicKey,
    publicKey: await Bun.file(join(keys, "id.pub")).text(),
  }

  let current: { key: string; world: World } | undefined
  for (const step of chosen) {
    // Only a container offers a connection to cut, a stand-in service and a machine without QualityLayer.
    if (step.container === true && kind !== "docker") {
      if (named.includes(step.name)) {
        results.push({
          step: step.name,
          result: "fail",
          reason: "this step needs --machine docker",
        })
        say(`FAIL ${step.name}: this step needs --machine docker`)
      } else {
        results.push({ step: step.name, result: "skip" })
        say(`skip ${step.name}: it needs a container`)
      }
      continue
    }
    const variant: Variant = step.machine ?? "installed"
    // A step of another kind of container, or of another pool, gets a container of its own.
    const key = `${variant}:${step.pool ?? ""}`
    say(`--- ${step.name}: ${step.proves}`)
    const began = Date.now()
    const seconds = () => Math.round((Date.now() - began) / 100) / 10
    try {
      // A container of the other kind replaces this one; a WSL distribution or a Mac stays for all.
      if (current === undefined || (kind === "docker" && current.key !== key)) {
        await endAll()
        machine?.stop()
        current = undefined
        current = { key, ...(await bring(setup, variant)) }
      }
      await step.run(current.world)
      results.push({ step: step.name, result: "pass", seconds: seconds() })
      say(`pass ${step.name} (${seconds()} s)`)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      results.push({ step: step.name, result: "fail", reason, seconds: seconds() })
      say(`FAIL ${step.name} (${seconds()} s): ${reason}`)
    }
  }
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error)
  results.push({ step: "setup", result: "fail", reason })
  say(`FAIL setup: ${reason}`)
} finally {
  // What this run started, and nothing else; a container's image stays for the next run.
  await endAll()
  machine?.stop()
  rmSync(scratch, { recursive: true, force: true })
  const failed = results.length === 0 || results.some((one) => one.result === "fail")
  const passed = results.filter((one) => one.result === "pass").length
  say(failed ? "the machines proof FAILED" : `the machines proof passed: ${passed} step(s)`)
  if (evidenceDir !== undefined) {
    mkdirSync(evidenceDir, { recursive: true })
    writeFileSync(join(evidenceDir, "machines-proof.txt"), `${transcript.join("\n")}\n`)
    const commit = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).stdout.trim()
    writeFileSync(
      join(evidenceDir, "machines-proof.json"),
      `${JSON.stringify({ proof: "machines", machine: kind, system: `${process.platform} ${process.arch}`, result: failed ? "fail" : "pass", steps: results, commit, at: new Date().toISOString() }, null, 2)}\n`,
    )
  }
  process.exit(failed ? 1 : 0)
}
