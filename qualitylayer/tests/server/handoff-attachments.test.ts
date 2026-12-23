// POST /api/handoff-attachments: files for a prompt the person copies into their own agent are saved
// on this computer and named by absolute path. The home is the test's, never the real one.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, isAbsolute, join } from "node:path"
import { MAX_ATTACHMENT_BYTES } from "../../src/core/interaction-docs/attachment-rules.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"

const TOKEN = "handoff-token-handoff-token-0001"
const PORT = 41989
const BASE = `http://127.0.0.1:${PORT}`
const roots: string[] = []

let ctx: Ctx
let home: string
let handle: (request: Request) => Promise<Response>

beforeEach(async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-handoff-attachments-")))
  roots.push(root)
  const cwd = join(root, "checkout")
  await mkdir(cwd)
  home = join(root, "home", ".qualitylayer")
  ctx = realCtx({
    cwd,
    env: { HOME: join(root, "home"), QUALITYLAYER_HOME: home, PATH: process.env.PATH ?? "" },
  })
  handle = createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub())
})

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const note = (text = "notes\n") => new Blob([text], { type: "text/plain" })

async function upload(
  files: { name: string; blob: Blob }[],
  headers: Record<string, string> = { "x-qualitylayer-token": TOKEN },
  method = "POST",
) {
  const form = new FormData()
  for (const file of files) form.append("file", file.blob, file.name)
  const response = await handle(
    new Request(`${BASE}/api/handoff-attachments`, {
      method,
      body: method === "GET" ? undefined : form,
      headers: { host: `127.0.0.1:${PORT}`, origin: BASE, ...headers },
    }),
  )
  const text = await response.text()
  let data: { ok?: boolean; paths?: string[]; error?: { code: string; message: string } } = {}
  try {
    data = JSON.parse(text)
  } catch {
    // a plain refusal
  }
  return { status: response.status, data, text }
}

const attachments = () => join(home, "attachments")
const saved = async () => readdir(attachments()).catch(() => [] as string[])

test("saves the files under the home's attachments folder and answers their absolute paths", async () => {
  const picture = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])], {
    type: "image/png",
  })
  const answer = await upload([
    { name: "spec.md", blob: note("# Spec\n") },
    { name: "screen.png", blob: picture },
  ])
  expect(answer.status).toBe(200)
  expect(answer.data.ok).toBe(true)
  const paths = answer.data.paths ?? []
  expect(paths).toHaveLength(2)
  expect(paths.every((path) => isAbsolute(path))).toBe(true)
  expect(paths.map((path) => basename(path))).toEqual(["spec.md", "screen.png"])
  const folder = dirname(paths[0] ?? "")
  expect(dirname(folder)).toBe(attachments())
  expect(dirname(paths[1] ?? "")).toBe(folder)
  expect(basename(folder)).toMatch(/^\d{4}-\d{2}-\d{2}-\d{4}-[a-z0-9]{6}$/)
  expect(await readFile(paths[0] ?? "", "utf8")).toBe("# Spec\n")
  expect(new Uint8Array(await readFile(paths[1] ?? ""))).toEqual(
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
  )
  // The test's home, not the real one.
  expect(paths.every((path) => path.startsWith(`${home}/`))).toBe(true)
  expect((await lstat(folder)).mode & 0o077).toBe(0)
})

test("each upload gets a folder of its own", async () => {
  const first = await upload([{ name: "a.md", blob: note() }])
  const second = await upload([{ name: "a.md", blob: note() }])
  expect(dirname(first.data.paths?.[0] ?? "")).not.toBe(dirname(second.data.paths?.[0] ?? ""))
  expect(await saved()).toHaveLength(2)
})

test("a name with a path keeps only its last part; a traversal stays inside the folder", async () => {
  const answer = await upload([
    { name: "../../outside.md", blob: note() },
    { name: "C:\\Users\\max\\win.md", blob: note() },
  ])
  expect(answer.status).toBe(200)
  const paths = answer.data.paths ?? []
  expect(paths.map((path) => basename(path))).toEqual(["outside.md", "win.md"])
  const folder = dirname(paths[0] ?? "")
  expect(dirname(folder)).toBe(attachments())
  expect(await readdir(dirname(attachments()))).toEqual(["attachments"])
})

test("refuses a name that is empty or only a dot, and saves nothing", async () => {
  for (const name of ["..", ".", "", "a/..", "dir/", "nul\0.md"]) {
    const answer = await upload([{ name, blob: note() }])
    expect(answer.status).toBe(400)
    expect(answer.data.ok).toBe(false)
    expect(answer.data.error?.code).toBe("bad_args")
  }
  expect(await saved()).toEqual([])
})

test("a second file of the same name keeps its own copy", async () => {
  const answer = await upload([
    { name: "notes.md", blob: note("one") },
    { name: "Notes.md", blob: note("two") },
    { name: "notes.md", blob: note("three") },
  ])
  const paths = answer.data.paths ?? []
  expect(paths.map((path) => basename(path))).toEqual(["notes.md", "Notes (2).md", "notes (3).md"])
  expect(await Promise.all(paths.map((path) => readFile(path, "utf8")))).toEqual([
    "one",
    "two",
    "three",
  ])
})

test("refuses files over the limit, too many files, empty files and other kinds, saving none", async () => {
  const big = await upload([
    { name: "ok.md", blob: note() },
    { name: "big.md", blob: new Blob([new Uint8Array(MAX_ATTACHMENT_BYTES + 1)]) },
  ])
  expect(big.status).toBe(400)
  expect(big.data.error?.message).toBe("big.md is larger than 10 MB.")
  const many = await upload(
    Array.from({ length: 7 }, (_, n) => ({ name: `${n}.md`, blob: note() })),
  )
  expect(many.status).toBe(400)
  expect(many.data.error?.message).toBe("Attach at most 6 files to a prompt.")
  const empty = await upload([{ name: "empty.md", blob: new Blob([]) }])
  expect(empty.status).toBe(400)
  const program = await upload([{ name: "run.exe", blob: new Blob(["MZ"]) }])
  expect(program.status).toBe(400)
  expect(program.data.error?.code).toBe("bad_args")
  const none = await upload([])
  expect(none.status).toBe(400)
  expect(await saved()).toEqual([])
})

test("refuses an excessive count before inspecting repeated invalid file names", async () => {
  const result = await upload(Array.from({ length: 7 }, () => ({ name: ".", blob: note() })))
  expect(result.status).toBe(400)
  expect(result.data.error?.message).toBe("Attach at most 6 files to a prompt.")
  expect(await saved()).toEqual([])
})

test("needs the key or a paired session, the page's own origin and a POST", async () => {
  const noKey = await upload([{ name: "a.md", blob: note() }], {})
  expect(noKey.status).toBe(401)
  const wrongKey = await upload([{ name: "a.md", blob: note() }], { "x-qualitylayer-token": "no" })
  expect(wrongKey.status).toBe(401)
  const foreign = await upload([{ name: "a.md", blob: note() }], {
    "x-qualitylayer-token": TOKEN,
    origin: "http://evil.example",
  })
  expect(foreign.status).toBe(403)
  const crossSite = await upload([{ name: "a.md", blob: note() }], {
    "x-qualitylayer-token": TOKEN,
    "sec-fetch-site": "cross-site",
  })
  expect(crossSite.status).toBe(403)
  const read = await upload([], { "x-qualitylayer-token": TOKEN }, "GET")
  expect(read.status).toBe(405)
  expect(await saved()).toEqual([])
})

test("a copied start prompt keeps an HTML plan byte for byte and enforces the packed limit", async () => {
  const page = "<h1>Preisübersicht</h1>\r\n"
  const result = await upload([{ name: "usage.html", blob: note(page) }])
  expect(result.status).toBe(200)
  expect(await readFile(result.data.paths?.[0] ?? "", "utf8")).toBe(page)
  const big = await upload([
    { name: "usage.html", blob: new Blob([new Uint8Array(4 * 1024 * 1024 + 1)]) },
  ])
  expect(big.status).toBe(400)
  expect(big.data.error?.message).toContain("4 MB")
})
