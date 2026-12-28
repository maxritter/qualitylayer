// install.sh decides by one rule: a machine with a screen gets the App, one without gets the
// command line. It runs for real against a local release mirror (QUALITYLAYER_RELEASE_BASE)
// holding the development CLI, an AppImage that unpacks to the real CLI (or to a recorder), and on
// a Mac a real disk image. A fake `uname` stands in for another system, as the OS is not ours.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { basename, delimiter, join } from "node:path"
import { assetName } from "../../src/core/install/download.ts"
import { diff, snapshot } from "../helpers/homeSnapshot.ts"
import { makeSigner, versionLine } from "../helpers/releaseSigning.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const SCRIPT = join(import.meta.dir, "..", "..", "..", "install.sh")
const ARCH = process.arch === "arm64" ? "arm64" : "x64"

// One mirror, several releases, each with a SHA256SUMS signed by a throwaway key: the real CLI in
// an AppImage, a recorder in an AppImage (to see how install.sh calls the CLI), an AppImage whose
// hash differs from its signed line, a Mac disk image, and three releases whose signature is
// missing, made by another key, or no longer matches the sums.
const REAL = "12.0.0-test.1"
const RECORDED = "12.0.0-test.2"
const TAMPERED = "12.0.0-test.3"
const DMG = "12.0.0-test.4"
const NO_SIGNATURE = "12.0.0-test.5"
const WRONG_KEY = "12.0.0-test.6"
const EDITED_SUMS = "12.0.0-test.7"
/** For a licence bought once: updates ended between the first two and the third. */
const [OLDER, COVERED, LATER] = ["16.0.0", "16.10.0", "17.0.0"] as const
const PUBLISHED = {
  [OLDER]: "2027-01-01T00:00:00Z",
  // GitHub names it a moment after the updates ended; QualityLayer's own list says when it came out.
  [COVERED]: "2027-05-05T10:20:00Z",
  [LATER]: "2027-06-01T00:00:00Z",
}
const UPDATES_ENDED = Date.parse("2027-05-05T10:00:00Z")

let work = ""
let mirror = ""
let stubs = ""
let desktopEnv = ""

const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex")

const signer = makeSigner()
/** The hash each release's SHA256SUMS names for a file, by version. */
const signedHashes = new Map<string, Record<string, string>>()

function publish(version: string, name: string, file: string, hash = sha(file)): void {
  const dir = join(mirror, "download", `v${version}`)
  mkdirSync(dir, { recursive: true })
  symlinkSync(file, join(dir, name))
  signedHashes.set(version, { ...signedHashes.get(version), [name]: hash })
}

/** The release's SHA256SUMS and its signature, as the release job publishes them. */
function seal(
  version: string,
  how: "signed" | "unsigned" | "wrong key" | "edited" = "signed",
): void {
  const dir = join(mirror, "download", `v${version}`)
  const sums = Object.entries(signedHashes.get(version) ?? {})
    .map(([name, hash]) => `${hash}  ${name}\n`)
    .concat(versionLine(version))
    .join("")
  const signature = (how === "wrong key" ? makeSigner() : signer).sign(sums)
  // "edited": one character of the sums changes after signing, as a forger who owns the mirror would.
  writeFileSync(
    join(dir, "SHA256SUMS"),
    how === "edited" ? sums.replace(/^./, (c) => (c === "0" ? "1" : "0")) : sums,
  )
  if (how !== "unsigned") writeFileSync(join(dir, "SHA256SUMS.sig"), signature)
}

/** A shell script standing in for an AppImage: `--appimage-extract` unpacks `cli` and a launcher. */
function appImage(file: string, cli: string): void {
  writeFileSync(
    file,
    [
      "#!/bin/sh",
      '[ "$1" = "--appimage-extract" ] || exit 0',
      "d=squashfs-root/usr/share/qualitylayer",
      'mkdir -p "$d"',
      `cp '${cli}' "$d/qualitylayer-cli"`,
      "printf '#!/bin/sh\\n' > \"$d/qualitylayer-launcher\"",
      'chmod 755 "$d/qualitylayer-cli" "$d/qualitylayer-launcher"',
      "",
    ].join("\n"),
  )
}

beforeAll(async () => {
  await ensureBuilt()
  work = realpathSync(mkdtempSync(join(tmpdir(), "qualitylayer-install-sh-")))
  mirror = join(work, "mirror")
  stubs = join(work, "stubs")
  mkdirSync(stubs)

  // A Linux x64 machine for the cases the host is not.
  const uname = join(stubs, "uname")
  writeFileSync(
    uname,
    `#!/bin/sh\ncase "$1" in -s) echo Linux;; -m) echo x86_64;; -r) echo 6.8.0-generic;; *) exec /usr/bin/uname "$@";; esac\n`,
  )
  chmodSync(uname, 0o755)

  // uname and DISPLAY describe a simulated desktop, not the Docker host running this suite.
  // Only the two host marker probes are replaced; all other shell tests stay real.
  desktopEnv = join(stubs, "desktop-env.sh")
  writeFileSync(
    desktopEnv,
    `function [() {
  if builtin [ "$#" -eq 3 ] && builtin [ "$1" = -e ]; then
    case "$2" in /.dockerenv|/run/.containerenv) return 1;; esac
  fi
  builtin [ "$@"
}
`,
  )

  const recorder = join(work, "recorder.sh")
  writeFileSync(recorder, '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$QL_RECORD"\n')
  chmodSync(recorder, 0o755)

  const releases = Object.entries(PUBLISHED).map(([version, at]) => ({
    tag_name: `v${version}`,
    draft: false,
    published_at: at,
    body: `"tag_name": "v99.0.0", "published_at": "2020-01-01T00:00:00Z"`,
  }))
  writeFileSync(join(work, "releases.json"), JSON.stringify(releases, null, 2))

  const faulty = [REAL, RECORDED, TAMPERED, DMG, NO_SIGNATURE, WRONG_KEY, EDITED_SUMS]
  for (const version of [...faulty, OLDER, COVERED, LATER]) {
    // The command line for the host, and for the fake Linux x64. Only REAL carries the 170 MB
    // program, whose own install the two tests that need a manifest watch; every other release
    // hands the installer the recorder, which keeps what the installer called it with.
    for (const asset of new Set([assetName() ?? "", "qualitylayer-linux-x64"]))
      if (asset !== "") publish(version, asset, version === REAL ? BINARY : recorder)
  }
  const real = join(work, "real.AppImage")
  const recorded = join(work, "recorded.AppImage")
  appImage(real, BINARY)
  appImage(recorded, recorder)
  publish(REAL, `QualityLayer-${REAL}-linux-x64.AppImage`, real)
  publish(RECORDED, `QualityLayer-${RECORDED}-linux-x64.AppImage`, recorded)
  publish(TAMPERED, `QualityLayer-${TAMPERED}-linux-x64.AppImage`, real, "0".repeat(64))

  for (const version of [REAL, RECORDED, TAMPERED, OLDER, COVERED, LATER]) seal(version)
  seal(NO_SIGNATURE, "unsigned")
  seal(WRONG_KEY, "wrong key")
  seal(EDITED_SUMS, "edited")
  // The disk image takes seconds to make and check: it is made while the tests that do not need it
  // run, and the two Mac tests wait for it.
  if (process.platform === "darwin") {
    imageReady = makeImage(recorder)
    imageReady.catch(() => {})
  } else seal(DMG)
}, 180_000)

let imageReady: Promise<void> = Promise.resolve()

async function makeImage(recorder: string): Promise<void> {
  const volume = join(work, "volume")
  const macos = join(volume, "QualityLayer.app", "Contents", "MacOS")
  mkdirSync(macos, { recursive: true })
  // A disk image holds real files: the recorder in place of the CLI (the real one's install is
  // watched through the AppImage), and stand-ins for the two programs install only needs to find.
  copyFileSync(recorder, join(macos, "qualitylayer-cli"))
  for (const name of ["qualitylayer-launcher", "QualityLayer"])
    writeFileSync(join(macos, name), "#!/bin/sh\n")
  const run = async (command: string[]) => {
    const child = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe" })
    const [out, err, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { exitCode, signalCode: child.signalCode, text: `${out}${err}` }
  }
  let image = ""
  // macOS can refuse image creation while another suite's image is being made.
  // Retry the fixture with a fresh path; never reuse a partially written image.
  for (let attempt = 0; attempt < 3; attempt++) {
    const candidate = join(work, `QualityLayer-${attempt}.dmg`)
    const made = await run([
      "hdiutil",
      "create",
      "-verbose",
      "-size",
      "16m",
      "-volname",
      `QualityLayer-${basename(work)}`,
      "-srcfolder",
      volume,
      candidate,
    ])
    if (made.exitCode === 0) {
      image = candidate
      break
    }
    if (attempt === 2)
      throw new Error(
        `hdiutil create failed (exit ${made.exitCode}, signal ${made.signalCode ?? "none"}):\n${made.text}`,
      )
    await Bun.sleep(500 * (attempt + 1))
  }
  expect((await run(["hdiutil", "verify", image])).exitCode).toBe(0)
  publish(DMG, `QualityLayer-${DMG}-macos-${ARCH}.dmg`, image)
  seal(DMG)
}

afterAll(async () => {
  // The image may still be in the making when only the other tests were asked for.
  await imageReady.catch(() => {})
  if (work !== "") rmSync(work, { recursive: true, force: true })
})

let repo: TmpRepo
afterEach(() => repo?.cleanup())

const SSH = { SSH_CONNECTION: "10.0.0.2 5000 10.0.0.1 22" }
const LINUX_SCREEN = { DISPLAY: ":0" }

/** Run install.sh in the temp HOME against the mirror, as a pipe would: no terminal. */
function runInstaller(
  r: TmpRepo,
  version: string,
  args: string[] = [],
  env: Record<string, string> = {},
  linux = false,
) {
  const done = Bun.spawnSync(["bash", SCRIPT, ...args], {
    cwd: r.home,
    env: {
      ...r.env,
      ...(linux ? { PATH: `${stubs}${delimiter}${r.env.PATH}`, BASH_ENV: desktopEnv } : {}),
      QUALITYLAYER_RELEASE_BASE: `file://${mirror}`,
      QUALITYLAYER_RELEASE_SIGNER: signer.publicKey,
      VERSION: version,
      // Never the machine's own /Applications: a folder that does not exist, unless a test names one.
      QUALITYLAYER_APPLICATIONS: join(r.root, "no-system-applications"),
      ...env,
    },
    stdin: "ignore",
  })
  const out = done.stdout.toString()
  return { code: done.exitCode, out, err: done.stderr.toString(), first: out.split("\n")[0] ?? "" }
}

function manifestOf(r: TmpRepo): { kind: string; app?: { path: string } } {
  return JSON.parse(
    readFileSync(join(realpathSync(r.home), ".qualitylayer", "manifest.json"), "utf8"),
  )
}

const appImageAt = (r: TmpRepo) =>
  join(realpathSync(r.home), "Applications", "QualityLayer.AppImage")

describe.skipIf(process.platform === "win32")("install.sh", () => {
  test("the desktop fixture replaces only container-marker probes and preserves ordinary file tests", () => {
    const ordinary = join(work, "ordinary-file")
    writeFileSync(ordinary, "fixture")
    const result = Bun.spawnSync(
      [
        "bash",
        "-ec",
        '! [ -e /.dockerenv ]; ! [ -e /run/.containerenv ]; [ -e "$1" ]; [ ! -e "$1-missing" ]; [ "$2" = retained ];',
        "fixture",
        ordinary,
        "retained",
      ],
      { env: { PATH: process.env.PATH ?? "", BASH_ENV: desktopEnv } },
    )
    expect(result.exitCode).toBe(0)
    expect(result.stderr.toString()).toBe("")
  })
  test("over SSH it installs the command line only, and says what it found", async () => {
    repo = await tmpRepo({ licence: "none" })
    const result = runInstaller(repo, REAL, [], SSH)
    expect(result.err).toBe("")
    expect(result.code).toBe(0)
    expect(result.first).toContain(`QualityLayer ${REAL}`)
    expect(result.first).toContain("over SSH, no screen")
    const output = result.out.replace(/\s+/g, " ")
    const beforeDownload = output.split("Downloading QualityLayer")[0]
    // A version before 16 does not know the setting: only the installed program may name it.
    expect(beforeDownload).not.toContain("settings set perm own")
    expect(output.match(/qualitylayer settings set perm own/g)).toHaveLength(1)
    expect(output).toContain("Not installed: Qlty, Betterleaks, OSV-Scanner, zizmor, OpenGrep.")
    expect(output.match(/qualitylayer quality setup/g)).toHaveLength(1)
    expect(manifestOf(repo).kind).toBe("standalone")
    expect(existsSync(join(repo.home, "Applications"))).toBe(false)
  })

  test("a Linux machine with a display gets the AppImage and an App install", async () => {
    repo = await tmpRepo({ licence: "none" })
    const result = runInstaller(repo, REAL, [], LINUX_SCREEN, true)
    expect(result.err).toBe("")
    expect(result.code).toBe(0)
    expect(result.first).toContain("Linux x64, with a screen")
    expect(statSync(appImageAt(repo)).mode & 0o111).not.toBe(0)
    expect(manifestOf(repo).kind).toBe("app")
  })

  test("--with-app installs the App over SSH, and --cli-only keeps a desktop to the command line", async () => {
    // What the installer chose is what it called the command line with: the real program's own
    // manifests are read in the SSH and display cases above.
    repo = await tmpRepo({ licence: "none" })
    const record = join(repo.root, "calls.txt")
    const withApp = runInstaller(
      repo,
      RECORDED,
      ["--with-app"],
      { ...SSH, QL_RECORD: record },
      true,
    )
    expect(withApp.code).toBe(0)
    expect(existsSync(appImageAt(repo))).toBe(true)
    expect(readFileSync(record, "utf8").trim()).toMatch(
      /^install --app \S+\/squashfs-root\/usr\/share\/qualitylayer --non-interactive$/,
    )

    const other = await tmpRepo({ licence: "none" })
    const otherRecord = join(other.root, "calls.txt")
    const cliOnly = runInstaller(
      other,
      RECORDED,
      ["--cli-only"],
      { ...LINUX_SCREEN, QL_RECORD: otherRecord },
      true,
    )
    expect(cliOnly.code).toBe(0)
    expect(existsSync(join(other.home, "Applications"))).toBe(false)
    expect(readFileSync(otherRecord, "utf8").trim()).toBe("install --cli-only --non-interactive")
    other.cleanup()
  }, 180_000)

  test("both overrides together are refused before anything is downloaded", async () => {
    repo = await tmpRepo({ licence: "none" })
    const before = snapshot(repo.home)
    const result = runInstaller(repo, REAL, ["--cli-only", "--with-app"], {}, true)
    expect(result.code).not.toBe(0)
    expect(result.err).toContain("--cli-only and --with-app")
    expect(diff(before, snapshot(repo.home))).toEqual([])
  })

  test("WSL and a dev container get the command line even with a display", async () => {
    repo = await tmpRepo({ licence: "none" })
    const record = join(repo.root, "calls.txt")
    const wsl = runInstaller(
      repo,
      RECORDED,
      [],
      { ...LINUX_SCREEN, WSL_DISTRO_NAME: "Ubuntu", QL_RECORD: record },
      true,
    )
    expect(wsl.code).toBe(0)
    expect(wsl.first).toContain("in WSL (Ubuntu)")
    expect(wsl.out).toContain("links open in your Windows browser")
    // The command line alone: the recorder was called without --app, and no App was placed.
    expect(readFileSync(record, "utf8").trim()).toBe("install --non-interactive")
    expect(existsSync(join(repo.home, "Applications"))).toBe(false)

    const other = await tmpRepo({ licence: "none" })
    const otherRecord = join(other.root, "calls.txt")
    const container = runInstaller(
      other,
      RECORDED,
      [],
      { ...LINUX_SCREEN, REMOTE_CONTAINERS: "true", QL_RECORD: otherRecord },
      true,
    )
    expect(container.code).toBe(0)
    expect(container.first).toContain("in a dev container")
    expect(readFileSync(otherRecord, "utf8").trim()).toBe("install --non-interactive")
    expect(existsSync(join(other.home, "Applications"))).toBe(false)
    other.cleanup()
  }, 180_000)

  test("a package whose hash differs from its signed line changes nothing", async () => {
    repo = await tmpRepo({ licence: "none" })
    const before = snapshot(repo.home)
    const result = runInstaller(repo, TAMPERED, [], LINUX_SCREEN, true)
    expect(result.code).toBe(1)
    expect(result.err).toContain("checksum mismatch")
    expect(result.err).toContain("nothing was installed")
    expect(diff(before, snapshot(repo.home))).toEqual([])
  })

  test.each([
    ["a missing signature", NO_SIGNATURE],
    ["a signature by another key", WRONG_KEY],
    ["sums that are not what was signed", EDITED_SUMS],
  ])("%s stops the install with exit 1 and changes nothing", async (_name, version) => {
    repo = await tmpRepo({ licence: "none" })
    const before = snapshot(repo.home)
    const result = runInstaller(repo, version, [], SSH)
    expect(result.code).toBe(1)
    expect(result.err).toContain("not signed by QualityLayer")
    expect(result.err).toContain("nothing was installed")
    expect(diff(before, snapshot(repo.home))).toEqual([])
  })

  test("with no signer named, the installer trusts only the key built into it", async () => {
    repo = await tmpRepo({ licence: "none" })
    const result = runInstaller(repo, RECORDED, [], { ...SSH, QUALITYLAYER_RELEASE_SIGNER: "" })
    expect(result.code).toBe(1)
    expect(result.err).toContain("not signed by QualityLayer")
  })

  describe("a test signing key is trusted only from a mirror on this machine", () => {
    // The mirror served over HTTP by another process: spawnSync below blocks this one.
    let server: ReturnType<typeof Bun.spawn> | undefined
    let port = ""
    beforeAll(async () => {
      const script = `const root = ${JSON.stringify(mirror)};
        const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r) => { const f = Bun.file(root + new URL(r.url).pathname); return f.size > 0 ? new Response(f) : new Response("no", { status: 404 }) } });
        process.stdout.write(String(s.port) + "\\n");`
      server = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stdin: "ignore" })
      const reader = (server.stdout as ReadableStream<Uint8Array>).getReader()
      port = new TextDecoder().decode((await reader.read()).value).trim()
    })
    afterAll(() => server?.kill())

    test("a loopback address with a port takes the test key", async () => {
      repo = await tmpRepo({ licence: "none" })
      const result = runInstaller(repo, RECORDED, [], {
        ...SSH,
        QL_RECORD: join(repo.root, "calls.txt"),
        QUALITYLAYER_RELEASE_BASE: `http://127.0.0.1:${port}`,
      })
      expect(result.err).toBe("")
      expect(result.code).toBe(0)
    })

    test.each([
      [
        "a user part that starts like a loopback address",
        () => `http://127.0.0.1:80@127.0.0.1:${port}`,
      ],
      ["a second host after the loopback port", () => `http://localhost:${port}@127.0.0.1:${port}`],
    ])("%s keeps the built-in key", async (_name, base) => {
      repo = await tmpRepo({ licence: "none" })
      const before = snapshot(repo.home)
      const result = runInstaller(repo, RECORDED, [], {
        ...SSH,
        QUALITYLAYER_RELEASE_BASE: base(),
      })
      expect(result.code).toBe(1)
      expect(result.err).toContain("not signed by QualityLayer")
      expect(diff(before, snapshot(repo.home))).toEqual([])
    })
  })

  test("Pilot Shell 11's unattended update on a desktop installs the App and runs the move", async () => {
    repo = await tmpRepo({ licence: "none" })
    await Bun.write(join(repo.home, ".pilot", "bin", "pilot"), "")
    const record = join(repo.root, "calls.txt")
    const result = runInstaller(
      repo,
      RECORDED,
      ["--auto-update", "--non-interactive", "--quiet"],
      { ...LINUX_SCREEN, QL_RECORD: record },
      true,
    )
    expect(result.err).toBe("")
    expect(result.code).toBe(0)
    expect(existsSync(appImageAt(repo))).toBe(true)
    expect(readFileSync(record, "utf8").trim()).toMatch(
      /^install --app \S+\/squashfs-root\/usr\/share\/qualitylayer --non-interactive$/,
    )
    // Its user sees what the update is and, without a terminal to open it from, where the App is.
    expect(result.out.split("\n")[1]).toContain(
      "Pilot Shell is now QualityLayer. It installs next to Pilot Shell, which keeps working as before.",
    )
    expect(result.out).toContain("Open QualityLayer from ~/Applications to finish setting up.")
  })

  describe("Pilot Shell's opt-in maintenance update", () => {
    /** A Pilot Shell binary that reports `version`, and a Pilot installer that records its call. */
    async function pilotAt(r: TmpRepo, version: string) {
      const pilot = join(r.home, ".pilot", "bin", "pilot")
      await Bun.write(pilot, `#!/bin/sh\necho "Pilot Shell v${version}"\n`)
      chmodSync(pilot, 0o755)
      const installer = join(r.root, "pilot-install.sh")
      writeFileSync(
        installer,
        '#!/bin/sh\nprintf \'%s %s\\n\' "$VERSION" "$*" >> "$PILOT_RECORD"\n',
      )
      const record = join(r.root, "pilot-calls.txt")
      return {
        record,
        env: {
          ...LINUX_SCREEN,
          QL_RECORD: join(r.root, "calls.txt"),
          PILOT_RECORD: record,
          QUALITYLAYER_PILOT_INSTALLER: `file://${installer}`,
          QUALITYLAYER_PILOT_INSTALLER_SHA256: sha(installer),
        },
      }
    }
    const PILOT_UPDATE = ["--auto-update", "--non-interactive", "--quiet"]

    test.each(["11.0.9", "11.0.10"])(
      "updates %s to 11.0.11 with its own installer after QualityLayer is installed",
      async (version) => {
        repo = await tmpRepo({ licence: "none" })
        const pilot = await pilotAt(repo, version)
        const result = runInstaller(repo, RECORDED, PILOT_UPDATE, pilot.env, true)
        expect(result.err).toBe("")
        expect(result.code).toBe(0)
        expect(existsSync(appImageAt(repo))).toBe(true)
        expect(readFileSync(pilot.record, "utf8")).toBe(
          "11.0.11 --auto-update --non-interactive --quiet\n",
        )
        expect(result.out).toContain(
          `Updating Pilot Shell ${version} to 11.0.11, which knows QualityLayer is installed`,
        )
        expect(result.out).toContain("Pilot Shell 11.0.11 is installed")
      },
    )

    test("an installer that differs from its pinned hash is not run, and QualityLayer stays installed", async () => {
      repo = await tmpRepo({ licence: "none" })
      const pilot = await pilotAt(repo, "11.0.9")
      const result = runInstaller(
        repo,
        RECORDED,
        PILOT_UPDATE,
        { ...pilot.env, QUALITYLAYER_PILOT_INSTALLER_SHA256: "0".repeat(64) },
        true,
      )
      expect(result.code).toBe(0)
      expect(existsSync(appImageAt(repo))).toBe(true)
      expect(existsSync(pilot.record)).toBe(false)
      expect(result.err).toContain("does not match its pinned checksum")
      expect(result.err).toContain("export VERSION=11.0.11")
    })

    test.each([
      ["Pilot Shell 11.0.11 itself", "11.0.11", PILOT_UPDATE],
      ["a newer Pilot Shell", "11.0.12", PILOT_UPDATE],
      ["an install that is not Pilot Shell's update", "11.0.9", ["--non-interactive"]],
    ])("%s leaves Pilot Shell alone", async (_name, version, args) => {
      repo = await tmpRepo({ licence: "none" })
      const pilot = await pilotAt(repo, version)
      const result = runInstaller(repo, RECORDED, args, pilot.env, true)
      expect(result.code).toBe(0)
      expect(existsSync(pilot.record)).toBe(false)
      expect(result.out).not.toContain("Updating Pilot Shell")
    })
  })

  test("an unattended install that is not Pilot Shell's update says nothing about Pilot Shell", async () => {
    repo = await tmpRepo({ licence: "none" })
    const result = runInstaller(
      repo,
      RECORDED,
      ["--non-interactive"],
      {
        ...LINUX_SCREEN,
        QL_RECORD: join(repo.root, "calls.txt"),
      },
      true,
    )
    expect(result.code).toBe(0)
    expect(result.out).not.toContain("Pilot Shell")
    expect(result.out).not.toContain("to finish setting up")
  })

  test.skipIf(process.platform !== "darwin")(
    "a Mac gets the App in /Applications when it may write there, and the older copy in ~/Applications goes",
    async () => {
      await imageReady
      repo = await tmpRepo({ licence: "none" })
      const system = join(realpathSync(repo.root), "Applications")
      mkdirSync(system)
      // An earlier install left the App in ~/Applications.
      const older = join(realpathSync(repo.home), "Applications", "QualityLayer.app")
      mkdirSync(join(older, "Contents"), { recursive: true })
      const record = join(repo.root, "calls.txt")
      const result = runInstaller(repo, DMG, [], {
        QUALITYLAYER_APPLICATIONS: system,
        QL_RECORD: record,
      })
      expect(result.err).toBe("")
      expect(result.code).toBe(0)
      expect(result.first).toContain(
        `${ARCH === "arm64" ? "macOS, Apple silicon" : "macOS, Intel"}, with a screen`,
      )
      expect(result.out).toContain(`Installed QualityLayer.app in ${system}`)
      const app = join(system, "QualityLayer.app")
      expect(existsSync(join(app, "Contents", "MacOS", "qualitylayer-cli"))).toBe(true)
      // The App's own command line was called with the App where it was placed.
      expect(readFileSync(record, "utf8").trim()).toBe(`install --app ${app} --non-interactive`)
      expect(existsSync(older)).toBe(false)
    },
    180_000,
  )

  test.skipIf(process.platform !== "darwin")(
    "a Mac whose /Applications this user may not write gets the App in ~/Applications",
    async () => {
      await imageReady
      repo = await tmpRepo({ licence: "none" })
      const system = join(realpathSync(repo.root), "Applications")
      mkdirSync(system)
      chmodSync(system, 0o555)
      try {
        const record = join(repo.root, "calls.txt")
        const result = runInstaller(repo, DMG, [], {
          QUALITYLAYER_APPLICATIONS: system,
          QL_RECORD: record,
        })
        expect(result.err).toBe("")
        expect(result.code).toBe(0)
        expect(result.out).toContain("Installed QualityLayer.app in ~/Applications")
        const app = join(realpathSync(repo.home), "Applications", "QualityLayer.app")
        expect(existsSync(join(app, "Contents", "MacOS", "qualitylayer-cli"))).toBe(true)
        expect(readFileSync(record, "utf8").trim()).toBe(`install --app ${app} --non-interactive`)
        expect(existsSync(join(system, "QualityLayer.app"))).toBe(false)
      } finally {
        chmodSync(system, 0o755)
      }
    },
    180_000,
  )
})

describe.skipIf(process.platform === "win32")("a licence bought once and the installer", () => {
  /** A home QualityLayer was installed in before, with this licence.json. */
  async function installed(licence: string | null, home: { fresh?: true; dates?: string } = {}) {
    repo = await tmpRepo({ licence: "none" })
    const state = join(repo.home, ".qualitylayer")
    mkdirSync(join(state, "bin"), { recursive: true })
    if (!home.fresh)
      writeFileSync(join(state, "manifest.json"), JSON.stringify({ schema: 2, version: OLDER }))
    // The program that is there cannot run any more: it is never asked.
    writeFileSync(join(state, "bin", "qualitylayer"), "#!/bin/sh\nexit 70\n", { mode: 0o755 })
    if (licence !== null) writeFileSync(join(state, "licence.json"), licence)
    writeFileSync(
      join(state, "release-dates.json"),
      home.dates ?? `${JSON.stringify({ releases: { [COVERED]: "2027-05-05T09:59:00.000Z" } })}\n`,
    )
    const record = join(repo.root, "calls.txt")
    const run = (version: string, env: Record<string, string> = {}) => {
      const result = runInstaller(repo, version, [], {
        ...SSH,
        QL_RECORD: record,
        QUALITYLAYER_RELEASE_API: `file://${join(work, "releases.json")}`,
        ...env,
      })
      return { ...result, ran: existsSync(record) }
    }
    return { run }
  }
  const bought = JSON.stringify(
    { state: { key: "QL-x", updatesUntil: UPDATES_ENDED }, signature: "" },
    null,
    2,
  )

  test("gets the newest version it covers, and one sentence says so", async () => {
    const { run } = await installed(bought)
    const result = run("")
    expect(result.err).toBe("")
    expect(result.code).toBe(0)
    expect(result.first).toContain(`QualityLayer ${COVERED} ·`)
    const beforeDownload = result.out.split("Downloading QualityLayer")[0]
    expect(beforeDownload).toContain("Claude Code and Codex outside QualityLayer")
    expect(beforeDownload).toContain("qualitylayer settings set perm own")
    expect(result.out).toContain(
      "Your updates ended on 5 May 2027, so this installs the newest version your licence covers.",
    )
    expect(result.ran).toBe(true)
  })

  test("a later version asked for by name is refused before anything is fetched or changed", async () => {
    const { run } = await installed(bought)
    const before = snapshot(repo.home)
    const result = run(LATER)
    expect(result.code).toBe(1)
    expect(result.err).toContain(`Version ${LATER} came out after your updates ended on 5 May 2027`)
    expect(result.err).toContain("https://qualitylayer.dev/billing?add=updates")
    expect(result.out).not.toContain("Downloading")
    expect(diff(before, snapshot(repo.home))).toEqual([])
    expect(run(COVERED).code).toBe(0)
  })

  test("a subscription, a trial, a fresh home and a file that does not read get the newest, without a word", async () => {
    const subscription = JSON.stringify({ state: { key: "QL-x" } })
    for (const licence of [null, subscription, "{ torn", '{"state":{"updatesUntil":"soon"}}']) {
      const { run } = await installed(licence)
      const result = run("")
      expect(result.first).toContain(`QualityLayer ${LATER} ·`)
      expect(result.out).not.toContain("updates ended")
      expect(run(LATER).code).toBe(0)
      repo.cleanup()
    }
  })

  /** A release list of the test's own, as the API answers it. */
  function list(releases: unknown): Record<string, string> {
    const file = join(repo.root, "list.json")
    writeFileSync(file, JSON.stringify(releases))
    return { QUALITYLAYER_RELEASE_API: `file://${file}` }
  }

  test("a newer version whose date nobody knows leaves the working one, and one sentence says so", async () => {
    const { run } = await installed(bought)
    const before = snapshot(repo.home)
    // GitHub refuses after too many questions from one address.
    for (const env of [
      { QUALITYLAYER_RELEASE_API: `file://${join(work, "no-releases.json")}` },
      list({ message: "API rate limit exceeded" }),
    ]) {
      const result = run(LATER, env)
      expect(result.code).toBe(1)
      expect(result.err).toContain(
        `When version ${LATER} came out could not be looked up, so your version ${OLDER} was kept. Try again later.`,
      )
      expect(result.out).not.toContain("Downloading")
    }
    expect(diff(before, snapshot(repo.home))).toEqual([])
    // The version it has can be put in place again, whatever is known of it.
    expect(run(OLDER, list([])).code).toBe(0)
  })

  test("a fresh computer is not held up by what cannot be looked up", async () => {
    const { run } = await installed(bought, { fresh: true })
    expect(run(LATER, list([])).code).toBe(0)
  })

  test("a damaged date counts for nothing: the release list's own is used", async () => {
    const dates = JSON.stringify({ releases: { [LATER]: "1", [COVERED]: "corrupt" } })
    const { run } = await installed(bought, { dates })
    expect(run(LATER).code).toBe(1)
    const known = [{ tag_name: `v${COVERED}`, published_at: "2027-05-01T00:00:00Z" }]
    expect(run(COVERED, list(known)).code).toBe(0)
  })
})

describe.skipIf(process.platform === "win32")("the release list", () => {
  async function newest(releases: unknown, env: Record<string, string> = {}) {
    repo = await tmpRepo({ licence: "none" })
    const file = join(repo.root, "list.json")
    writeFileSync(file, JSON.stringify(releases))
    return runInstaller(repo, "", [], {
      ...SSH,
      QL_RECORD: join(repo.root, "calls.txt"),
      QUALITYLAYER_RELEASE_API: `file://${file}`,
      ...env,
    })
  }

  test("without a release in it installs nothing and says so", async () => {
    for (const empty of [[], { message: "API rate limit exceeded" }]) {
      const result = await newest(empty)
      expect(result.code).toBe(1)
      expect(result.err).toContain("no QualityLayer release was found")
      expect(result.out).toBe("")
      repo.cleanup()
    }
  })

  test("a draft is never taken, and a prerelease only on the beta channel", async () => {
    const releases = [
      { tag_name: "v18.0.0", draft: true, prerelease: false, published_at: null },
      { tag_name: `v${LATER}`, draft: false, prerelease: true },
      { tag_name: `v${COVERED}`, draft: false, prerelease: false },
    ]
    expect((await newest(releases)).first).toContain(`QualityLayer ${COVERED} ·`)
    repo.cleanup()
    const beta = await newest(releases, { QUALITYLAYER_CHANNEL: "beta" })
    expect(beta.first).toContain(`QualityLayer ${LATER} ·`)
  })
})
