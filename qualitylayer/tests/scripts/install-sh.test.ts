// The public install.sh, run for real against a local release fixture: it
// installs only a binary whose checksum matches its signed line, and with Pilot Shell 11 on
// the machine, it leaves Pilot, its tools and memories in place.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { assetName } from "../../src/core/install/download.ts"
import { diff, snapshot } from "../helpers/homeSnapshot.ts"
import { makeSigner, sumsOf, versionLine } from "../helpers/releaseSigning.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { seedV11Home } from "../helpers/v11Home.ts"

const SCRIPT = join(import.meta.dir, "..", "..", "..", "install.sh")
const VERSION = "12.0.0-beta.1"
const ASSET = assetName() ?? "qualitylayer-unsupported"
// Stands in for Pilot Shell 11.0.11's installer: it records how it was called and changes nothing.
const PILOT_INSTALLER = '#!/bin/sh\nprintf \'%s %s\\n\' "$VERSION" "$*" >> "$PILOT_RECORD"\n'

let binary: Uint8Array
const signer = makeSigner()
let tamper = false
let fixtureVersion = VERSION
/** The version the signed list names, when it is another release's. */
let listedVersion: string | undefined
let requests: string[] = []
let server: ReturnType<typeof Bun.serve>
let repo: TmpRepo

beforeAll(async () => {
  await ensureBuilt()
  binary = await Bun.file(BINARY).bytes()
  // The binary is hashed once: every release the server hands out is this same file.
  const goodLine = sumsOf({ [ASSET]: binary })
  const sums = (bad: boolean) =>
    (bad ? `${"0".repeat(64)}  ${ASSET}\n` : goodLine) +
    versionLine(listedVersion ?? fixtureVersion)
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const path = new URL(request.url).pathname
      requests.push(path)
      if (path === "/api/releases") {
        return Response.json([
          { tag_name: "v11.4.0", assets: [{ name: "pilot-linux-x64" }] },
          { tag_name: `v${fixtureVersion}`, assets: [{ name: ASSET }, { name: "SHA256SUMS" }] },
        ])
      }
      if (path === `/download/v${fixtureVersion}/${ASSET}`) return new Response(Bun.file(BINARY))
      // The sums are signed as served: a tampered release is one whose signed line is wrong.
      if (path === `/download/v${fixtureVersion}/SHA256SUMS`) return new Response(sums(tamper))
      if (path === `/download/v${fixtureVersion}/SHA256SUMS.sig`)
        return new Response(signer.sign(sums(tamper)))
      if (path === "/pilot-install.sh") return new Response(PILOT_INSTALLER)
      return new Response("not found", { status: 404 })
    },
  })
}, 120_000)

afterAll(() => server?.stop(true))

afterEach(() => {
  tamper = false
  fixtureVersion = VERSION
  listedVersion = undefined
  requests = []
  repo?.cleanup()
})

// Asynchronous on purpose: the release fixture is served from this very process.
async function runScript(r: TmpRepo, args: string[] = [], env: Record<string, string> = {}) {
  const base = `http://127.0.0.1:${server.port}`
  const proc = Bun.spawn(["bash", SCRIPT, ...args], {
    cwd: r.home,
    env: {
      ...r.env,
      QUALITYLAYER_RELEASE_BASE: base,
      QUALITYLAYER_RELEASE_API: `${base}/api/releases`,
      QUALITYLAYER_CHANNEL: "beta",
      QUALITYLAYER_RELEASE_SIGNER: signer.publicKey,
      // These cases are about the command line itself; a machine with a screen would get the App
      // (tests/cli/install-sh.test.ts), which this fixture holds no package for.
      SSH_CONNECTION: "10.0.0.2 5000 10.0.0.1 22",
      ...env,
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { code, out, err }
}

/** Pilot lives in the temporary home; any uninstaller request fails. */
async function v11Repo(): Promise<TmpRepo> {
  const r = await tmpRepo({ licence: "none" })
  await seedV11Home(r.home)
  r.env.QUALITYLAYER_V11_UNINSTALL_URL = `http://127.0.0.1:${server.port}/uninstall.sh`
  r.env.QUALITYLAYER_PILOT_INSTALLER = `http://127.0.0.1:${server.port}/pilot-install.sh`
  r.env.QUALITYLAYER_PILOT_INSTALLER_SHA256 = new Bun.CryptoHasher("sha256")
    .update(PILOT_INSTALLER)
    .digest("hex")
  r.env.PILOT_RECORD = join(r.root, "pilot-calls.txt")
  return r
}

describe("install.sh", () => {
  test("passes shellcheck", () => {
    const check = Bun.spawnSync(["shellcheck", SCRIPT])
    expect(check.stderr.toString() + check.stdout.toString()).toBe("")
    expect(check.exitCode).toBe(0)
  })

  test("resolves the newest v12 release, verifies it and lets the binary install itself", async () => {
    repo = await tmpRepo({ licence: "none" })
    const result = await runScript(repo)
    expect(result.err).toBe("")
    expect(result.code).toBe(0)
    expect(result.out).toContain(`Downloading QualityLayer ${VERSION}`)
    expect(result.out).toContain("Checksum verified")
    const installed = join(repo.home, ".qualitylayer", "bin", "qualitylayer")
    expect(Bun.hash(await Bun.file(installed).bytes())).toBe(Bun.hash(binary))
    expect(await Bun.file(join(repo.home, ".qualitylayer", "manifest.json")).exists()).toBe(true)
  })

  test("discovers and installs the new major through the signed release fixture", async () => {
    fixtureVersion = "13.0.0"
    repo = await tmpRepo({ licence: "none" })
    const result = await runScript(repo)
    expect(result.err).toBe("")
    expect(result.code).toBe(0)
    expect(result.out).toContain("Downloading QualityLayer 13.0.0")
    expect(result.out).toContain("Checksum verified")
    expect(requests).toContain(`/download/v13.0.0/${ASSET}`)
    const installed = join(repo.home, ".qualitylayer", "bin", "qualitylayer")
    expect(Bun.hash(await Bun.file(installed).bytes())).toBe(Bun.hash(binary))
    expect(await Bun.file(join(repo.home, ".qualitylayer", "manifest.json")).exists()).toBe(true)
  })

  test("a genuinely signed older release offered under a newer number installs nothing", async () => {
    fixtureVersion = "99.0.0"
    listedVersion = "16.0.0"
    repo = await tmpRepo({ licence: "none" })
    const result = await runScript(repo)
    expect(result.code).toBe(1)
    expect(result.err).toContain("is for another version than 99.0.0; nothing was installed")
    expect(await Bun.file(join(repo.home, ".qualitylayer", "bin", "qualitylayer")).exists()).toBe(
      false,
    )
  })

  test("the public installer leaves Pilot Shell 11 installed alongside QualityLayer", async () => {
    repo = await v11Repo()
    const before = snapshot(repo.home)
    const result = await runScript(repo, ["--auto-update", "--non-interactive", "--quiet"])
    expect(result.code).toBe(0)
    const after = snapshot(repo.home)
    for (const [path, value] of before) {
      if (path === ".claude/settings.json" || path === ".codex/config.toml") continue
      expect(after.get(path), path).toBe(value)
    }
    const settings = await Bun.file(join(repo.home, ".claude/settings.json")).json()
    expect(settings.env.PILOT_SHELL).toBe("1")
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toContain(".pilot/hooks/guard.py")
    expect(requests.some((path) => path.includes("uninstall"))).toBe(false)
    // Pilot Shell 11.0.5 offers this update on every start, so its own installer brings it to 11.0.11.
    expect(await Bun.file(repo.env.PILOT_RECORD ?? "").text()).toBe(
      "11.0.11 --auto-update --non-interactive --quiet\n",
    )
    for (const name of ["ql-workflow", "ql-artifact", "ql-manage"])
      expect(await Bun.file(join(repo.home, ".claude/skills", name, "SKILL.md")).exists()).toBe(
        true,
      )
  })

  test("with Pilot Shell 11 installed, a tampered release still installs and removes nothing", async () => {
    repo = await v11Repo()
    tamper = true
    const before = snapshot(repo.home)
    const result = await runScript(repo, ["--auto-update", "--non-interactive", "--quiet"])
    expect(result.code).not.toBe(0)
    expect(result.err).toContain("checksum mismatch")
    expect(result.err).toContain("nothing was installed")
    expect(diff(before, snapshot(repo.home))).toEqual([])
  })

  test("`update` downloads, verifies, replaces and refreshes; a tampered release changes nothing", async () => {
    repo = await tmpRepo({ licence: "none" })
    expect((await runScript(repo)).code).toBe(0)
    const installed = join(repo.home, ".qualitylayer", "bin", "qualitylayer")
    const base = `http://127.0.0.1:${server.port}`
    const update = async (args: string[]) => {
      const proc = Bun.spawn([installed, "update", ...args, "--json"], {
        cwd: repo.home,
        env: {
          ...repo.env,
          QUALITYLAYER_RELEASE_BASE: base,
          QUALITYLAYER_RELEASE_API: `${base}/api/releases`,
          QUALITYLAYER_RELEASE_SIGNER: signer.publicKey,
        },
        stdout: "pipe",
        stderr: "pipe",
      })
      const [out] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
      return JSON.parse(out) as Record<string, unknown>
    }
    // What the command answered is its own JSON (messages, no source text), so a mismatch shows it.
    const answered = (result: Record<string, unknown>, want: Record<string, unknown>) => {
      if (Object.entries(want).some(([key, value]) => result[key] !== value))
        throw new Error(
          `update answered ${JSON.stringify(result)}, expected ${JSON.stringify(want)}`,
        )
    }

    // The channel is the person's choice, so the result never depends on the version the build
    // was stamped with: Stable offers no prerelease, Beta offers the fixture's beta.
    const chooseChannel = (channel: "stable" | "beta") =>
      Bun.write(
        join(repo.home, ".qualitylayer", "config.json"),
        JSON.stringify({ updates: { channel } }),
      )
    await chooseChannel("stable")
    const installRequests = requests.length
    answered(await update([]), { ok: false })
    expect(requests.slice(installRequests).some((path) => path.includes("/download/"))).toBe(false)

    // The fixture's beta is older than this build, so Beta finds nothing newer and nothing happens.
    await chooseChannel("beta")
    answered(await update([]), { ok: true, updated: false })

    tamper = true
    const before = snapshot(repo.home)
    const refused = await update(["--version", VERSION, "--force"])
    answered(refused, { ok: false })
    expect(JSON.stringify(refused)).toContain("checksum mismatch")
    expect(diff(before, snapshot(repo.home))).toEqual([])

    tamper = false
    const updated = await update(["--version", VERSION, "--force"])
    answered(updated, { ok: true, updated: true, to: VERSION })
    expect(Bun.hash(await Bun.file(installed).bytes())).toBe(Bun.hash(binary))
    const manifest = await Bun.file(join(repo.home, ".qualitylayer", "manifest.json")).json()
    expect(manifest.entries.length).toBeGreaterThan(1)
  }, 180_000)

  test("an explicit VERSION skips the release list", async () => {
    repo = await tmpRepo({ licence: "none" })
    const result = await runScript(repo, [], {
      VERSION: `v${VERSION}`,
      QUALITYLAYER_RELEASE_API: "http://127.0.0.1:9/unreachable",
    })
    expect(result.code).toBe(0)
    expect(requests.some((path) => path.includes("releases"))).toBe(false)
  })
})
