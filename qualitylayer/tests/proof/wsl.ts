// The command line inside WSL2, proved on a Windows runner: a distribution is imported, install.sh
// runs inside it against a local release mirror, the CLI starts a server there, and Windows reaches
// its page on another port than the one it listens on, with the cookie a pairing link gives. If the
// runner cannot start a WSL2 distribution, the leg falls back to WSL1 and says `wsl2: unavailable`
// in its result: that is a finding for the owner, never a pass.
//
//   bun tests/proof/wsl.ts          (on windows-2025; writes $RUNNER_TEMP/wsl-result.json)

import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeSigner, versionLine } from "../helpers/releaseSigning.ts"
import { reachThroughForward, startForward, toLocalPort } from "./forward.ts"
import { toWslPath } from "./wsl-path.ts"

const root = join(import.meta.dir, "..", "..")
const repoRoot = join(root, "..")
const VERSION = "12.0.0-proof.1"
const DISTRO = "ql-proof"
const OFFLINE_API = "QUALITYLAYER_RELEASE_API=http://127.0.0.1:9"
const CLI = `${OFFLINE_API} ~/.qualitylayer/bin/qualitylayer`
const ROOTFS =
  "https://cloud-images.ubuntu.com/wsl/releases/24.04/current/ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz"

const evidence: string[] = []
const say = (line: string) => {
  evidence.push(line)
  console.log(line)
}

type Ran = { code: number; stdout: Uint8Array; text: string }

async function run(command: string[], input?: string): Promise<Ran> {
  const child = Bun.spawn(command, {
    stdout: "pipe",
    stderr: "pipe",
    stdin: input === undefined ? "ignore" : new Blob([input]),
  })
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  const stdout = new Uint8Array(out)
  return { code, stdout, text: `${new TextDecoder().decode(stdout)}${err}` }
}

/** A shell command inside the distribution, as `user`. */
async function inside(user: string, script: string): Promise<Ran> {
  return run(["wsl", "-d", DISTRO, "-u", user, "--", "bash", "-lc", script])
}

async function must(what: string, ran: Promise<Ran>): Promise<string> {
  const done = await ran
  if (done.code !== 0) throw new Error(`${what} failed (${done.code}):\n${done.text}`)
  return done.text.trim()
}

/** `wsl` prints its own listings in UTF-16. */
async function wslVersionOfDistro(): Promise<number | null> {
  const listed = await run(["wsl", "-l", "-v"])
  const text = utf16(listed.stdout)
  const line = text.split(/\r?\n/).find((l) => l.includes(DISTRO))
  const version = line?.trim().split(/\s+/).pop()
  return version === undefined ? null : Number(version)
}

async function sha256(file: string): Promise<string> {
  return createHash("sha256")
    .update(new Uint8Array(await Bun.file(file).arrayBuffer()))
    .digest("hex")
}

/** `wsl` prints its own reports in UTF-16. */
const utf16 = (bytes: Uint8Array) => new TextDecoder("utf-16le").decode(bytes).replace(/\0/g, "")

async function importDistro(scratch: string): Promise<{ wsl2: boolean }> {
  say(utf16((await run(["wsl", "--version"])).stdout).trim())
  const rootfs = join(scratch, "rootfs.tar.gz")
  await must(
    "download the Ubuntu root file system",
    run(["curl.exe", "-fsSL", "--retry", "3", "-o", rootfs, ROOTFS]),
  )
  for (const version of [2, 1]) {
    const target = join(scratch, `distro-v${version}`)
    mkdirSync(target, { recursive: true })
    const imported = await run([
      "wsl",
      "--import",
      DISTRO,
      target,
      rootfs,
      "--version",
      String(version),
    ])
    if (imported.code === 0) {
      // A first command starts the distribution: WSL2 may import and still fail to boot its VM.
      const started = await run(["wsl", "-d", DISTRO, "--", "true"])
      if (started.code === 0) return { wsl2: (await wslVersionOfDistro()) === 2 }
      say(`WSL${version} imported but would not start: ${started.text.trim()}`)
      await run(["wsl", "--unregister", DISTRO])
    } else {
      say(`WSL${version} import failed: ${imported.text.trim()}`)
    }
  }
  throw new Error("no WSL distribution could be started, neither under WSL2 nor under WSL1")
}

const scratch = mkdtempSync(join(tmpdir(), "ql-wsl-"))
let result: Record<string, unknown> = { leg: "wsl2", result: "fail" }

try {
  const { wsl2 } = await importDistro(scratch)
  say(`wsl2: ${wsl2 ? "available" : "unavailable"}`)

  await must(
    "prepare the distribution",
    inside(
      "root",
      "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates git openssh-client >/dev/null && useradd -m dev",
    ),
  )

  // The release mirror: the development CLI for Linux x64 under the layout install.sh reads, with its checksum.
  const mirror = join(scratch, "mirror")
  const asset = join(mirror, "download", `v${VERSION}`, "qualitylayer-linux-x64")
  mkdirSync(join(mirror, "download", `v${VERSION}`), { recursive: true })
  const built = Bun.spawn(
    ["bun", "run", "scripts/build/build.ts", "--target", "bun-linux-x64", "--out", asset],
    {
      cwd: root,
      env: { ...process.env, QUALITYLAYER_VERSION: VERSION },
      stdout: "inherit",
      stderr: "inherit",
    },
  )
  if ((await built.exited) !== 0) throw new Error("building the Linux CLI failed")
  // The release's checksums, signed by a throwaway key that install.sh is told to trust.
  const signer = makeSigner()
  const sums = `${await sha256(asset)}  qualitylayer-linux-x64\n${versionLine(VERSION)}`
  writeFileSync(join(mirror, "download", `v${VERSION}`, "SHA256SUMS"), sums)
  writeFileSync(join(mirror, "download", `v${VERSION}`, "SHA256SUMS.sig"), signer.sign(sums))

  const mirrorLinux = toWslPath(mirror)
  const installer = toWslPath(join(repoRoot, "install.sh"))
  const installed = await must(
    "install.sh inside WSL",
    inside(
      "dev",
      `QUALITYLAYER_RELEASE_BASE='file://${mirrorLinux}' QUALITYLAYER_RELEASE_SIGNER='${signer.publicKey}' ${OFFLINE_API} VERSION=${VERSION} bash '${installer}' --non-interactive`,
    ),
  )
  say(installed)
  const manifest = JSON.parse(
    await must("read the manifest", inside("dev", "cat ~/.qualitylayer/manifest.json")),
  )
  if (manifest.kind !== "standalone")
    throw new Error(`WSL installs the command line only, kind was ${manifest.kind}`)
  say(`manifest kind: ${manifest.kind}`)
  const reported = await must("qualitylayer --version", inside("dev", `${CLI} --version`))
  if (reported !== VERSION) throw new Error(`installed ${reported}, wanted ${VERSION}`)
  say(`version: ${reported}`)

  // A repository with a task, and the server the CLI starts for it.
  const seeded = JSON.parse(
    await must(
      "a fixture task",
      inside(
        "dev",
        [
          "mkdir -p ~/repo && cd ~/repo && git init -q -b main",
          "git config user.email t@example.invalid && git config user.name T",
          "echo hello > README.md && git add . && git commit -q -m init",
          `${CLI} task start 'Rename a flag' --type feature --title 'Rename a flag' --json`,
        ].join(" && "),
      ),
    ),
  )
  say(
    `fixture seed: ${JSON.stringify({ ok: seeded.ok, task: seeded.task, id: seeded.id, title: seeded.title })}`,
  )
  if (
    seeded.ok !== true ||
    typeof seeded.task !== "string" ||
    !/^[a-z0-9][a-z0-9-]*$/.test(seeded.task) ||
    typeof seeded.id !== "string" ||
    !seeded.id.endsWith(`~${seeded.task}`) ||
    seeded.title !== "Rename a flag"
  )
    throw new Error("The fixture task seed did not return its expected task identity and title")
  const metadata = JSON.parse(
    await must(
      "read the fixture task metadata",
      inside("dev", `cd ~/repo && ${CLI} status --task '${seeded.task}' --json`),
    ),
  )
  say(
    `fixture task metadata: ${JSON.stringify({ ok: metadata.ok, task: metadata.task?.slug, id: metadata.task?.id, title: metadata.task?.title })}`,
  )
  if (
    metadata.ok !== true ||
    metadata.task?.slug !== seeded.task ||
    metadata.task?.id !== seeded.id ||
    metadata.task?.title !== "Rename a flag"
  )
    throw new Error("The fixture task metadata does not match its seed identity and title")
  const app = JSON.parse(
    await must("app --no-open", inside("dev", `cd ~/repo && ${CLI} app --no-open --json`)),
  ) as { url: string; port: number }
  say(
    `server on port ${app.port} inside the distribution; link ${app.url.replace(/pair\/[^#]+/, "pair/<code>")}`,
  )

  // Windows reaches a WSL listener on localhost; the forward then renumbers it, as VS Code does.
  const forward = await startForward(0, toLocalPort(app.port))
  say(`Windows forwards assigned port ${forward.port} to WSL port ${app.port}`)
  try {
    for (const line of await reachThroughForward({
      forwardedPort: forward.port,
      pairingUrl: app.url,
      task: "Rename a flag",
    })) {
      say(line)
    }
  } finally {
    forward.stop()
  }
  result = { leg: "wsl2", result: "pass", wsl2: wsl2 ? "available" : "unavailable" }
} catch (error) {
  say(String(error instanceof Error ? error.message : error))
  result = { ...result, result: "fail" }
  process.exitCode = 1
} finally {
  await run(["wsl", "--unregister", DISTRO])
  const meta = {
    commit: process.env.GITHUB_SHA ?? "",
    run: `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
    at: new Date().toISOString(),
    log: evidence,
  }
  const file = join(process.env.RUNNER_TEMP ?? scratch, "wsl-result.json")
  writeFileSync(file, `${JSON.stringify({ ...result, ...meta }, null, 2)}\n`)
  // A WSL1 fallback runs the proof but is not the proof the plan asks for: the run stays green, the
  // result file says so, and the done-means report fails the WSL2 outcome for it.
  if (result.result === "pass" && result.wsl2 === "unavailable") {
    console.log(
      "::warning title=WSL2 unavailable::this runner could only run the distribution under WSL1",
    )
  }
}
