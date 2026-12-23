// Which version install.ps1 takes for a licence bought once, whose updates end on a day. The choice is
// made before anything of Windows is used, so this runs wherever a PowerShell is; the mirror holds no
// package, and the script stops at the download it chose.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const SCRIPT = join(import.meta.dir, "..", "..", "..", "install.ps1")
const PWSH = process.env.QUALITYLAYER_TEST_PWSH ?? Bun.which("pwsh")
const WINDOWS_PS = process.platform === "win32" ? Bun.which("powershell.exe") : null
const SHELLS = [PWSH, WINDOWS_PS].filter((shell): shell is string => shell !== null)
const ENDED = Date.parse("2027-05-05T10:00:00Z")
const RELEASES = {
  "17.0.0": "2027-06-01T00:00:00Z",
  // GitHub names it a moment after the updates ended; QualityLayer's own list says when it came out.
  "16.10.0": "2027-05-05T10:20:00Z",
  "16.0.0": "2027-01-01T00:00:00Z",
}

let server: ReturnType<typeof Bun.serve>
let asked: string[] = []
let repo: TmpRepo
beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const { pathname } = new URL(request.url)
      asked.push(pathname)
      if (pathname !== "/api") return new Response("not found", { status: 404 })
      return Response.json(
        Object.entries(RELEASES).map(([version, at]) => ({
          tag_name: `v${version}`,
          draft: false,
          prerelease: false,
          published_at: at,
          assets: [{ name: "qualitylayer-windows-x64.exe" }],
        })),
      )
    },
  })
})
afterAll(() => server?.stop(true))
afterEach(() => {
  asked = []
  repo?.cleanup()
})

async function choose(
  shell: string,
  licence: string | null,
  version = "",
  home: { api?: string; fresh?: true; dates?: Record<string, string> } = {},
) {
  repo = await tmpRepo({ licence: "none" })
  const state = join(repo.home, ".qualitylayer")
  mkdirSync(state, { recursive: true })
  if (licence !== null) writeFileSync(join(state, "licence.json"), licence)
  if (!home.fresh)
    writeFileSync(join(state, "manifest.json"), JSON.stringify({ schema: 2, version: "16.0.0" }))
  const releases = home.dates ?? { "16.10.0": "2027-05-05T09:59:00.000Z" }
  writeFileSync(join(state, "release-dates.json"), JSON.stringify({ releases }))
  const base = `http://127.0.0.1:${server.port}`
  const proc = Bun.spawn(
    [shell, "-NoLogo", "-NoProfile", "-NonInteractive", "-File", SCRIPT, "-CliOnly"],
    {
      cwd: repo.home,
      env: {
        ...repo.env,
        PROCESSOR_ARCHITECTURE: "AMD64",
        QUALITYLAYER_RELEASE_BASE: base,
        QUALITYLAYER_RELEASE_API: `${base}${home.api ?? "/api"}`,
        VERSION: version,
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  const took = /\/download\/v([^/]+)\//.exec(asked.join(" "))?.[1] ?? null
  expect(existsSync(join(state, "bin"))).toBe(false)
  // PowerShell breaks an error at the width of its console, also inside a word.
  return { took, out, said: Bun.stripANSI(`${out}${err}`).replace(/[\s|]+/g, "") }
}

const bought = JSON.stringify({ state: { key: "QL-x", updatesUntil: ENDED }, signature: "" })

for (const shell of SHELLS) {
  describe(`install.ps1 and a licence bought once (${shell})`, () => {
    test("takes the newest version it covers, and one sentence says so", async () => {
      const { took, out } = await choose(shell, bought)
      expect(took).toBe("16.10.0")
      expect(out).toContain(
        "Your updates ended on 5 May 2027, so this installs the newest version your licence covers.",
      )
    }, 60_000)

    test("refuses a later version asked for by name before any download", async () => {
      const { took, said } = await choose(shell, bought, "17.0.0")
      expect(took).toBeNull()
      expect(said).toContain("Version17.0.0cameoutafteryourupdatesendedon5May2027")
    }, 60_000)

    test("a newer version whose date nobody knows leaves the working one; a fresh computer gets it", async () => {
      const kept = await choose(shell, bought, "17.0.0", { api: "/gone" })
      expect(kept.took).toBeNull()
      expect(kept.said).toContain("couldnotbelookedup,soyourversion16.0.0waskept")
      repo.cleanup()
      expect((await choose(shell, bought, "16.0.0", { api: "/gone" })).took).toBe("16.0.0")
      repo.cleanup()
      asked = []
      const fresh = await choose(shell, bought, "17.0.0", { api: "/gone", fresh: true })
      expect(fresh.took).toBe("17.0.0")
    }, 120_000)

    test("a damaged date counts for nothing", async () => {
      const dates = { "17.0.0": "1", "16.10.0": "corrupt" }
      expect((await choose(shell, bought, "17.0.0", { dates })).took).toBeNull()
      repo.cleanup()
      asked = []
      expect((await choose(shell, bought, "", { dates })).took).toBe("16.0.0")
    }, 120_000)

    test("everyone else gets the newest", async () => {
      for (const licence of [null, '{"state":{"key":"QL-x"}}', "{ torn"]) {
        const { took, out } = await choose(shell, licence)
        expect(took).toBe("17.0.0")
        expect(out).not.toContain("updates ended")
        repo.cleanup()
        asked = []
      }
    }, 120_000)
  })
}
