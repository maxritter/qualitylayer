// Release notes come from GitHub Releases, read when About opens; a bounded copy keeps them offline.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RELEASE_LIST_MAX_BYTES, RELEASE_NOTES_MAX_BYTES } from "../../src/core/home-caps.ts"
import { publishedReleases } from "../../src/core/update/releases.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"

let home: string
let ctx: Ctx
let now = 1_000_000
const release = { version: "12.1.0", label: "12.1.0", notes: "- GitHub's corrected notes." }
const github = (patch: Record<string, unknown> = {}) => ({
  tag_name: "v12.1.0",
  name: "12.1.0",
  body: "- GitHub's corrected notes.",
  draft: false,
  prerelease: false,
  published_at: "2026-11-04T08:38:30Z",
  ...patch,
})
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ql-release-notes-"))
  ctx = realCtx({ env: { QUALITYLAYER_HOME: home }, cwd: home })
  ctx.clock = { now: () => now, sleep: async () => {} }
  now = 1_000_000
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

test("GitHub Releases is read once per five minutes, edits are picked up, and the last good copy is kept offline", async () => {
  let calls = 0
  ctx.http = {
    fetch: async () => {
      calls++
      return Response.json([github({ body: `Edit ${calls}` })])
    },
  }
  expect((await publishedReleases(ctx))[0]?.notes).toBe("Edit 1")
  expect((await publishedReleases(ctx))[0]?.notes).toBe("Edit 1")
  expect(calls).toBe(1)
  now += 300_001
  expect((await publishedReleases(ctx))[0]?.notes).toBe("Edit 2")
  now += 300_001
  ctx.http = {
    fetch: async () => {
      throw new Error("offline")
    },
  }
  expect((await publishedReleases(ctx))[0]?.notes).toBe("Edit 2")

  const asked: string[] = []
  ctx.http = {
    fetch: async (url) => {
      asked.push(String(url))
      return Response.json([github()])
    },
  }
  await publishedReleases(ctx)
  expect(asked).toEqual([
    "https://api.github.com/repos/maxritter/qualitylayer/releases?per_page=100",
  ])
})

test("each release carries its version, name, notes and publication time; drafts and odd tags stay out", async () => {
  ctx.http = {
    fetch: async () =>
      Response.json([
        github(),
        github({ tag_name: "v16.0.0-beta.1", name: "", body: null, prerelease: true }),
        github({ tag_name: "v17.0.0", draft: true }),
        github({ tag_name: "not-a-version" }),
        github({ tag_name: "v12.0.0", published_at: "yesterday" }),
      ]),
  }
  const fresh = await publishedReleases(ctx)
  expect(fresh).toEqual([
    { ...release, published: "2026-11-04T08:38:30Z" },
    {
      version: "16.0.0-beta.1",
      label: "16.0.0-beta.1",
      notes: "",
      published: "2026-11-04T08:38:30Z",
    },
    { version: "12.0.0", label: "12.1.0", notes: release.notes },
  ])
  now += 300_001
  ctx.http = {
    fetch: async () => {
      throw new Error("offline")
    },
  }
  expect((await publishedReleases(ctx))[0]?.published).toBe("2026-11-04T08:38:30Z")
})

test("failed and malformed responses preserve an expired valid cache", async () => {
  writeFileSync(join(home, "release-notes.json"), JSON.stringify({ at: 0, notes: [release] }))
  for (const response of [
    new Response("rate limit", { status: 403 }),
    Response.json({ message: "Not Found" }),
    Response.json([github({ body: "x".repeat(RELEASE_LIST_MAX_BYTES) })]),
    // Malformed rows: nothing valid in them must not replace good notes with an empty list.
    Response.json([{}]),
    Response.json([{ tag_name: "bad" }, null, github({ draft: true })]),
    Response.json([]),
  ]) {
    ctx.http = { fetch: async () => response }
    expect(await publishedReleases(ctx)).toEqual([release])
  }
})

test("GitHub's full list, with every release's assets, is read: 100 releases weigh several MB", async () => {
  const assets = Array.from({ length: 40 }, (_, i) => ({
    name: `qualitylayer-${i}.tar.gz`,
    browser_download_url: `https://github.com/maxritter/qualitylayer/releases/download/v1/${"a".repeat(1000)}`,
  }))
  const list = Array.from({ length: 100 }, (_, i) =>
    github({ tag_name: `v15.${i}.0`, name: `15.${i}.0`, assets }),
  )
  const text = JSON.stringify(list)
  expect(Buffer.byteLength(text)).toBeGreaterThan(RELEASE_NOTES_MAX_BYTES)
  ctx.http = { fetch: async () => new Response(text) }
  const notes = await publishedReleases(ctx)
  expect(notes).toHaveLength(100)
  expect(notes[0]?.version).toBe("15.0.0")
})

test("without a cache, an unavailable service or a malformed list is an error instead of invented releases", async () => {
  ctx.http = { fetch: async () => new Response("offline", { status: 502 }) }
  await expect(publishedReleases(ctx)).rejects.toThrow("Release notes could not be loaded")

  ctx.http = { fetch: async () => Response.json([{}]) }
  await expect(publishedReleases(ctx)).rejects.toThrow("could not be loaded")
})
