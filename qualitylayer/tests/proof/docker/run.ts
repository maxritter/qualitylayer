// A Linux server and a VS Code dev container, proved with Docker on this machine: each runs install.sh
// against a local release mirror, ends up with the command line only (no App), starts a task
// server, and is reached from the host through a forward to another port, with the cookie a pairing
// link gives and no key in any address.
//
//   bun run proof:docker [--evidence <folder>]
//
// Exits 0 only when both containers pass. With --evidence (or QUALITYLAYER_EVIDENCE) it writes
// docker-proof.txt, the transcript, and docker-proof.json, the result with the commit it ran on.

import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { entitleState } from "../../helpers/entitled.ts"
import { makeSigner, versionLine } from "../../helpers/releaseSigning.ts"
import { reachThroughForward, startForward, type Upstream } from "../forward.ts"

const root = join(import.meta.dir, "..", "..", "..")
const VERSION = "12.0.0-proof.1"
const ARCH = process.arch === "arm64" ? "arm64" : "x64"
const evidenceFlag = process.argv.indexOf("--evidence")
const evidenceDir =
  (evidenceFlag === -1 ? undefined : process.argv[evidenceFlag + 1]) ??
  process.env.QUALITYLAYER_EVIDENCE

const transcript: string[] = []
const say = (line: string) => {
  transcript.push(line)
  console.log(line)
}

type Ran = { code: number; text: string }

function docker(args: string[], input?: string): Ran {
  const done = spawnSync("docker", args, { encoding: "utf8", input })
  return { code: done.status ?? 1, text: `${done.stdout ?? ""}${done.stderr ?? ""}` }
}

function must(what: string, ran: Ran): string {
  if (ran.code !== 0) throw new Error(`${what} failed (${ran.code}):\n${ran.text}`)
  return ran.text.trim()
}

/** The two machines: what the image is, who its user is, and the port its page is forwarded to. */
const MACHINES = [
  { name: "server", user: "dev" },
  { name: "devcontainer", user: "vscode" },
]

const scratch = mkdtempSync(join(tmpdir(), "ql-docker-proof-"))
const started: string[] = []
let failed = false

try {
  // The release mirror: the development CLI for this machine's Linux under the layout install.sh reads.
  const asset = `qualitylayer-linux-${ARCH}`
  const mirror = join(scratch, "mirror")
  mkdirSync(join(mirror, "download", `v${VERSION}`), { recursive: true })
  const binary = join(mirror, "download", `v${VERSION}`, asset)
  const built = Bun.spawnSync(
    ["bun", "run", "scripts/build/build.ts", "--target", `bun-linux-${ARCH}`, "--out", binary],
    {
      cwd: root,
      env: { ...process.env, QUALITYLAYER_VERSION: VERSION },
      stdout: "ignore",
      stderr: "inherit",
    },
  )
  if (built.exitCode !== 0) throw new Error("building the Linux CLI failed")
  const digest = createHash("sha256")
    .update(new Uint8Array(await Bun.file(binary).arrayBuffer()))
    .digest("hex")
  // The release's checksums, signed by a throwaway key that install.sh is told to trust.
  const signer = makeSigner()
  const sums = `${digest}  ${asset}\n${versionLine(VERSION)}`
  writeFileSync(join(mirror, "download", `v${VERSION}`, "SHA256SUMS"), sums)
  writeFileSync(join(mirror, "download", `v${VERSION}`, "SHA256SUMS.sig"), signer.sign(sums))

  // A trial the development build trusts, for the containers' home.
  const seed = join(scratch, "seed")
  entitleState(seed)

  for (const machine of MACHINES) {
    say(`--- ${machine.name}`)
    const image = `ql-proof-${machine.name}`
    must(
      `docker build ${machine.name}`,
      docker(["build", "--quiet", "-t", image, join(import.meta.dir, machine.name)]),
    )
    const container = `${image}-${process.pid}`
    must(
      `docker run ${machine.name}`,
      docker([
        "run",
        "--detach",
        "--name",
        container,
        "-v",
        `${mirror}:/mirror:ro`,
        "-v",
        `${seed}:/seed:ro`,
        "-v",
        `${join(root, "..", "install.sh")}:/install.sh:ro`,
        image,
        "sleep",
        "infinity",
      ]),
    )
    started.push(container)
    const inside = (script: string, env: string[] = []) =>
      docker(["exec", ...env.flatMap((e) => ["-e", e]), container, "bash", "-lc", script])

    must(
      "seed the trial",
      inside(
        "mkdir -p ~/.qualitylayer && cp -a /seed/. ~/.qualitylayer/ && chmod 600 ~/.qualitylayer/*",
      ),
    )
    const installed = must(
      "install.sh",
      inside("bash /install.sh --non-interactive", [
        "QUALITYLAYER_RELEASE_BASE=file:///mirror",
        "QUALITYLAYER_API_BASE=http://127.0.0.1:9",
        `QUALITYLAYER_RELEASE_SIGNER=${signer.publicKey}`,
        `VERSION=${VERSION}`,
      ]),
    )
    say(installed)

    const manifest = JSON.parse(must("manifest", inside("cat ~/.qualitylayer/manifest.json")))
    if (manifest.kind !== "standalone")
      throw new Error(`the ${machine.name} got kind ${manifest.kind}`)
    // No App anywhere in the home: not a .app, not an AppImage, no app.json.
    const apps = must(
      "look for an App",
      inside(
        "find ~ \\( -name '*.app' -o -name '*.AppImage' -o -name 'app.json' -o -name 'QualityLayer*' \\) | head",
      ),
    )
    if (apps !== "") throw new Error(`the ${machine.name} holds an App:\n${apps}`)
    say(`${machine.name}: command line only (kind ${manifest.kind}), no App files`)
    const reported = must("version", inside("~/.qualitylayer/bin/qualitylayer --version"))
    if (reported !== VERSION) throw new Error(`installed ${reported}, wanted ${VERSION}`)

    must(
      "a fixture task",
      inside(
        [
          "mkdir -p ~/repo && cd ~/repo && git init -q -b main",
          "git config user.email t@example.invalid && git config user.name T",
          "echo hello > README.md && git add . && git commit -q -m init",
          "~/.qualitylayer/bin/qualitylayer next 'start feature: rename a flag' --title 'Rename a flag' --json",
        ].join(" && "),
      ),
    )
    const app = JSON.parse(
      must(
        "app --no-open",
        inside("cd ~/repo && ~/.qualitylayer/bin/qualitylayer app --no-open --json"),
      ),
    ) as { url: string; port: number }
    say(`${machine.name}: the server listens on ${app.port} inside the container`)

    // The forward: every connection to the host's port runs `socat` in the container, which dials
    // the server's loopback port, as a Dev Containers or SSH forward does.
    const open = (): Upstream => {
      const child = spawn("docker", [
        "exec",
        "-i",
        container,
        "socat",
        "-",
        `TCP:127.0.0.1:${app.port}`,
      ])
      return { input: child.stdin, output: child.stdout, close: () => child.kill() }
    }
    const forward = await startForward(0, open)
    try {
      say(`${machine.name}: the host reaches it on ${forward.port}`)
      for (const line of await reachThroughForward({
        forwardedPort: forward.port,
        pairingUrl: app.url,
        task: "Rename a flag",
      })) {
        say(`${machine.name}: ${line}`)
      }
    } finally {
      forward.stop()
    }
  }
} catch (error) {
  failed = true
  say(error instanceof Error ? error.message : String(error))
} finally {
  // The containers this run started, by their own names.
  for (const container of started) docker(["rm", "--force", container])
  rmSync(scratch, { recursive: true, force: true })
  say(
    failed
      ? "the Docker proof FAILED"
      : "the Docker proof passed: both containers, command line only",
  )
  if (evidenceDir !== undefined) {
    mkdirSync(evidenceDir, { recursive: true })
    writeFileSync(join(evidenceDir, "docker-proof.txt"), `${transcript.join("\n")}\n`)
    const commit = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).stdout.trim()
    writeFileSync(
      join(evidenceDir, "docker-proof.json"),
      `${JSON.stringify({ proof: "docker", result: failed ? "fail" : "pass", commit, at: new Date().toISOString() }, null, 2)}\n`,
    )
  }
  process.exit(failed ? 1 : 0)
}
