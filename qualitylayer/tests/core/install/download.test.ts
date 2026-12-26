// `update` shares install.sh's rule: the release's SHA256SUMS must carry a valid signature, and
// the binary must hash to its signed line; otherwise nothing is written. The release list picks
// the newest QualityLayer build for this platform, excluding Pilot Shell.

import { describe, expect, test } from "bun:test"
import { downloadBinary, newestRelease } from "../../../src/core/install/download.ts"
import type { Ctx } from "../../../src/ctx.ts"
import { memCtx } from "../../helpers/memCtx.ts"
import { makeSigner, sumsOf } from "../../helpers/releaseSigning.ts"

const ASSET = "qualitylayer-linux-x64"
const BYTES = new TextEncoder().encode("#!/bin/sh\necho qualitylayer\n")
const signer = makeSigner()

const latestVersion = async (ctx: Ctx, asset: string, channel: "stable" | "beta") => {
  const found = await newestRelease(ctx, asset, channel, null)
  return found.ok ? { ok: true as const, data: found.data.newest } : found
}

/** A release mirror serving `files` under v12.0.0; the signer's key is the one the update trusts. */
function releases(files: Record<string, string | Uint8Array | null>) {
  const seen: string[] = []
  const { ctx } = memCtx({
    env: {
      QUALITYLAYER_RELEASE_BASE: "https://mirror.test/releases",
      QUALITYLAYER_RELEASE_SIGNER: signer.publicKey,
    },
    http: (url) => {
      seen.push(url)
      const body = files[url.replace("https://mirror.test/releases/download/v12.0.0/", "")]
      if (body === undefined || body === null) return new Response("missing", { status: 404 })
      return new Response(typeof body === "string" ? body : new Blob([new Uint8Array(body)]))
    },
  })
  return { ctx, seen }
}

/** A release as the workflow publishes it: the binary, its SHA256SUMS and the signature over it. */
function signedRelease(binary: Uint8Array = BYTES, version = "12.0.0") {
  const sums = sumsOf({ [ASSET]: BYTES, "install.sh": "#!/bin/sh\n" }, version)
  return { [ASSET]: binary, SHA256SUMS: sums, "SHA256SUMS.sig": signer.sign(sums) }
}

const download = (files: Record<string, string | Uint8Array | null>) =>
  downloadBinary(releases(files).ctx, "12.0.0", ASSET)

describe("download", () => {
  test("a new QualityLayer major remains discoverable on its channel", async () => {
    const { ctx } = memCtx({
      http: () =>
        Response.json([
          { tag_name: "v11.99.0", assets: [{ name: ASSET }] },
          { tag_name: "v12.10.1", assets: [{ name: ASSET }] },
          { tag_name: "v13.0.0", assets: [{ name: ASSET }] },
          { tag_name: "v14.0.0-beta.2", prerelease: true, assets: [{ name: ASSET }] },
          { tag_name: "v15.0.0", draft: true, assets: [{ name: ASSET }] },
          { tag_name: "v099.0.0", assets: [{ name: ASSET }] },
        ]),
    })
    expect(await latestVersion(ctx, ASSET, "stable")).toEqual({ ok: true, data: "13.0.0" })
    expect(await latestVersion(ctx, ASSET, "beta")).toEqual({
      ok: true,
      data: "14.0.0-beta.2",
    })
  })

  test("a correctly signed release returns the bytes and their hash", async () => {
    const result = await download(signedRelease())
    expect(result.ok && result.data.bytes).toEqual(BYTES)
  })

  test("a genuinely signed release offered under another version is refused", async () => {
    for (const version of ["11.9.0", "12.0.0-beta.1"]) {
      const result = await download(signedRelease(BYTES, version))
      expect(result.ok ? "" : result.error.message).toContain("is for another version than 12.0.0")
    }
  })

  test("a missing signature is refused", async () => {
    const result = await download({ ...signedRelease(), "SHA256SUMS.sig": null })
    expect(result.ok).toBe(false)
  })

  test("a bad signature is refused: another key's, an empty one, or one over other sums", async () => {
    const sums = signedRelease().SHA256SUMS
    const others = [makeSigner().sign(sums), "", signer.sign(sumsOf({ [ASSET]: "something else" }))]
    for (const sig of others) {
      const result = await download({ ...signedRelease(), "SHA256SUMS.sig": sig })
      expect(result.ok).toBe(false)
    }
  })

  test("a binary whose hash differs from its signed line is refused", async () => {
    const result = await download(signedRelease(new TextEncoder().encode("#!/bin/sh\necho evil\n")))
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.message).toContain("nothing was installed")
  })

  test("a release whose signed sums name no line for the binary is refused", async () => {
    const sums = sumsOf({ "install.sh": "#!/bin/sh\n" }, "12.0.0")
    const result = await download({
      [ASSET]: BYTES,
      SHA256SUMS: sums,
      "SHA256SUMS.sig": signer.sign(sums),
    })
    expect(result.ok ? "" : result.error.message).toContain("holds no checksum")
  })

  test("the newest v12 release carrying this platform's asset wins; v11 and drafts never do", async () => {
    const { ctx } = memCtx({
      http: () =>
        Response.json([
          { tag_name: "v11.9.0", assets: [{ name: "qualitylayer-linux-x64" }] },
          { tag_name: "v12.0.0-beta.10", assets: [{ name: "qualitylayer-linux-x64" }] },
          { tag_name: "v12.0.0-beta.9", assets: [{ name: "qualitylayer-linux-x64" }] },
          { tag_name: "v12.0.1", draft: true, assets: [{ name: "qualitylayer-linux-x64" }] },
          { tag_name: "v12.1.0", assets: [{ name: "qualitylayer-darwin-arm64" }] },
        ]),
    })
    const latest = await latestVersion(ctx, "qualitylayer-linux-x64", "beta")
    expect(latest.ok && latest.data).toBe("12.0.0-beta.10")
  })

  test("beta reads the release list; a newer stable release beats a beta", async () => {
    const urls: string[] = []
    const { ctx } = memCtx({
      http: (url) => {
        urls.push(url)
        return Response.json([
          { tag_name: "v12.1.0-beta.3", prerelease: true, assets: [{ name: ASSET }] },
          { tag_name: "v12.1.0", assets: [{ name: ASSET }] },
          { tag_name: "v12.0.0", assets: [{ name: ASSET }] },
        ])
      },
    })
    expect(await latestVersion(ctx, ASSET, "beta")).toEqual({ ok: true, data: "12.1.0" })
    expect(urls[0]).toContain("/releases?per_page=100")
  })

  test("stable reads the release list, so a bridge release holding GitHub's pointer never wins", async () => {
    const urls: string[] = []
    const { ctx } = memCtx({
      http: (url) => {
        urls.push(url)
        if (url.endsWith("/releases/latest"))
          return Response.json({ tag_name: "v12.99.0", assets: [{ name: ASSET }] })
        return Response.json([
          { tag_name: "v12.99.0", assets: [{ name: ASSET }] },
          { tag_name: "v13.1.0-beta.1", prerelease: true, assets: [{ name: ASSET }] },
          { tag_name: "v13.0.0", assets: [{ name: ASSET }] },
        ])
      },
    })
    expect(await latestVersion(ctx, ASSET, "stable")).toEqual({ ok: true, data: "13.0.0" })
    expect(urls).toEqual([
      "https://api.github.com/repos/maxritter/qualitylayer/releases?per_page=100",
    ])
  })

  test("stable refuses a mirror's single prerelease answer", async () => {
    let release: Record<string, unknown> = { tag_name: "v12.0.0", assets: [{ name: ASSET }] }
    const { ctx } = memCtx({ http: () => Response.json(release) })
    expect(await latestVersion(ctx, ASSET, "stable")).toEqual({ ok: true, data: "12.0.0" })
    release = { tag_name: "v12.0.1-beta.1", assets: [{ name: ASSET }] }
    expect((await latestVersion(ctx, ASSET, "stable")).ok).toBe(false)
    release = { tag_name: "v12.0.1", prerelease: true, assets: [{ name: ASSET }] }
    expect((await latestVersion(ctx, ASSET, "stable")).ok).toBe(false)
  })

  test("stable with only prereleases says no stable release carries the binary", async () => {
    const { ctx } = memCtx({
      http: () =>
        Response.json([
          { tag_name: "v12.1.0-beta.3", prerelease: true, assets: [{ name: ASSET }] },
        ]),
    })
    const result = await latestVersion(ctx, ASSET, "stable")
    expect(result.ok ? "" : result.error.message).toBe(`no stable release carries ${ASSET}`)
  })

  test("stable skips the prereleases of a release list it is handed", async () => {
    const { ctx } = memCtx({
      http: () =>
        Response.json([
          { tag_name: "v12.1.0-beta.3", prerelease: true, assets: [{ name: ASSET }] },
          { tag_name: "v12.0.0", assets: [{ name: ASSET }] },
        ]),
    })
    expect(await latestVersion(ctx, ASSET, "stable")).toEqual({ ok: true, data: "12.0.0" })
  })
})
