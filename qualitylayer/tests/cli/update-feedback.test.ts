// `qualitylayer update` and `qualitylayer feedback` through the built binary, in a temp HOME. The
// release list is a local fake: nothing reaches the network, and this Mac's install is
// never touched.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { assetName } from "../../src/core/install/download.ts"
import { makeSigner, sumsOf } from "../helpers/releaseSigning.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let releases: ReturnType<typeof Bun.serve> | null = null

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(async () => {
  repo?.cleanup()
  releases?.stop(true)
  releases = null
})

/** The binary with its text output, as a person sees it. */
async function plain(args: string[], env: Record<string, string> = {}) {
  const child = Bun.spawn([BINARY, ...args], {
    cwd: repo.home,
    env: { ...repo.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, code }
}

const NOTES = [
  "### New",
  "",
  "- A second opinion runs by itself on a **risky Plan**.",
  "- Fable 5.1 in every [model picker](https://qualitylayer.dev).",
  "",
  "### Fixed",
  "",
  "- The App counts a task's changes when it was started from the Dock.",
  "",
  "### Good to know",
  "",
  "- Settings has fewer choices, see `qualitylayer task`.",
  "",
].join("\n")

describe("qualitylayer update", () => {
  test("prints the release's notes grouped as New, Fixed and Good to know, then the closing line", async () => {
    repo = await tmpRepo()
    expect((await repo.run(["install"])).json.ok).toBe(true)
    const bytes = await Bun.file(BINARY).arrayBuffer()
    const signer = makeSigner()
    const sums = sumsOf({ [assetName() ?? ""]: new Uint8Array(bytes) }, "12.0.0-beta.99")
    releases = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const path = new URL(request.url).pathname
        if (path === "/api/releases")
          return Response.json([{ tag_name: "v12.0.0-beta.99", body: NOTES, assets: [] }])
        if (path.endsWith("/SHA256SUMS")) return new Response(sums)
        if (path.endsWith("/SHA256SUMS.sig")) return new Response(signer.sign(sums))
        return new Response(bytes)
      },
    })
    const base = `http://127.0.0.1:${releases.port}`
    const result = await plain(["update", "--force", "--version", "12.0.0-beta.99"], {
      QUALITYLAYER_RELEASE_BASE: base,
      QUALITYLAYER_RELEASE_API: `${base}/api/releases`,
      QUALITYLAYER_RELEASE_SIGNER: signer.publicKey,
    })
    expect(result.stderr).toBe("")
    expect(result.code).toBe(0)
    const lines = result.stdout.split("\n")
    expect(lines[0]).toMatch(/^QualityLayer .+ → 12\.0\.0-beta\.99$/)
    expect(result.stdout).toContain("Downloaded and checked against its published checksum.")
    expect(result.stdout).toContain("New\n  · A second opinion runs by itself on a risky Plan.")
    expect(result.stdout).toContain("  · Fable 5.1 in every model picker.")
    expect(result.stdout).toContain("Fixed\n  · The App counts")
    expect(result.stdout).toContain(
      "Good to know\n  · Settings has fewer choices, see qualitylayer task.",
    )
    // plain text for the terminal
    expect(result.stdout).not.toMatch(/\*\*|`|\]\(/)
    expect(result.stdout).toContain("; the next ones use 12.0.0-beta.99.")
    expect(result.stdout).toMatch(
      /Updated\. Running agent commands finish on .+; the next ones use/,
    )
    expect(result.stdout).toContain(
      "Full notes: https://github.com/maxritter/qualitylayer/releases/tag/v12.0.0-beta.99",
    )
  })

  test("--json carries the same notes as data", async () => {
    repo = await tmpRepo()
    expect((await repo.run(["install"])).json.ok).toBe(true)
    // Nothing newer than this version: no download, no notes.
    // The binary is built with the package's version.
    const { version } = await Bun.file(join(import.meta.dir, "../../package.json")).json()
    const same = await repo.run(["update", "--version", version])
    expect(same.json).toMatchObject({ ok: true, updated: false })
    // An older one is not "up to date": the answer is the installer's command.
    const older = await repo.run(["update", "--version", "0.0.1"])
    expect(older.code).not.toBe(0)
    expect(older.json.error).toMatchObject({
      message: expect.stringContaining(`To go back from ${version} to 0.0.1, run: `),
    })
  })
})

describe("qualitylayer feedback", () => {
  test("answers with a prefilled GitHub issue address and sends nothing", async () => {
    repo = await tmpRepo()
    const reply = await repo.run([
      "feedback",
      "The board misses a row.",
      "--title",
      "Board row",
      "--idea",
    ])
    expect(reply.code).toBe(0)
    const url = new URL(String(reply.json.url))
    expect(url.hostname).toBe("github.com")
    expect(url.searchParams.get("title")).toContain("Board row")
    expect(url.searchParams.get("body")).toContain("The board misses a row.")
    expect(existsSync(join(repo.home, ".qualitylayer", "outbox"))).toBe(false)
    // The details are in the address, so opening it already hands them to GitHub.
    const printed = String(reply.json.printed)
    expect(printed).toContain("Opening this address sends GitHub")
    expect(printed).toContain("before you submit")
    expect(printed).not.toContain("nothing is sent until you submit")
  })

  test("no title and no text, or an unknown option, are refused with the usage", async () => {
    repo = await tmpRepo()
    for (const args of [["feedback"], ["feedback", "words", "--image", "x.png"]]) {
      const reply = await repo.run(args)
      expect(reply.code).not.toBe(0)
      expect((reply.json.error as { message: string }).message).toContain(
        'qualitylayer feedback "<description>" --title "<title>" [--idea]',
      )
    }
  })
})
