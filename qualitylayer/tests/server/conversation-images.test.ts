import { afterEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { claudeProjectSlug } from "../../src/core/conversation/locate.ts"
import { clearConversationCache } from "../../src/core/conversation/service.ts"
import { createRun, runDir, updateRun } from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { wireAttachmentEvents } from "../../src/server/conversation-images.ts"
import { keepLaunchFiles } from "../../src/server/run-launch-files.ts"
import { messageFilesResponse } from "../../src/server/run-message-files.ts"
import { RunAttachments } from "../../src/server/runs.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { present } from "../helpers/present"

const roots: string[] = []
afterEach(() => {
  clearConversationCache()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
async function fixture(
  content: unknown[] = [
    { type: "text", text: "[Image #3]Describe it" },
    {
      type: "image",
      source: { type: "base64", media_type: "image/png", data: bytes.toString("base64") },
    },
  ],
  queued = false,
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-image-")))
  roots.push(root)
  const home = join(root, "home"),
    repo = join(root, "repo"),
    ql = join(home, ".qualitylayer")
  mkdirSync(repo, { recursive: true })
  mkdirSync(home, { recursive: true })
  const ctx = realCtx({
    cwd: repo,
    env: { HOME: home, QUALITYLAYER_HOME: ql, PATH: process.env.PATH ?? "" },
  })
  const run = createRun(ctx.home, {
    agent: "claude-code",
    cwd: repo,
    purpose: { kind: "terminal" },
    idempotencyKey: "fixture",
  })
  const session = "11111111-2222-4333-8444-555555555555"
  updateRun(ctx.home, run.id, 1, { status: "running", nativeSession: session })
  const folder = join(home, ".claude", "projects", claudeProjectSlug(repo))
  mkdirSync(folder, { recursive: true })
  const record = join(folder, `${session}.jsonl`)
  const row = queued
    ? {
        type: "attachment",
        uuid: "envelope",
        attachment: {
          type: "queued_command",
          commandMode: "prompt",
          origin: { kind: "human" },
          source_uuid: "native-image",
          imagePasteIds: [1],
          prompt: content,
        },
      }
    : {
        type: "user",
        uuid: "native-image",
        timestamp: "2026-11-05T12:00:00.000Z",
        message: { role: "user", content },
      }
  writeFileSync(record, `${JSON.stringify(row)}\n`)
  const sessions = new Sessions(ctx),
    cookie = await sessions.start(true),
    token = "fixture-image-token",
    port = 41967
  const api = new RunAttachments(ctx, { sessions, token, port })
  const get = (path: string, paired = true) =>
    api.route(
      new Request(`http://127.0.0.1:${port}${path}`, {
        headers: paired
          ? { cookie: `${sessionCookieName(token)}=${cookie}`, host: `127.0.0.1:${port}` }
          : { host: `127.0.0.1:${port}` },
      }),
    )
  const path = `/api/agent-runs/${run.id}/conversation`
  return { root, ctx, run, record, row, path, get }
}
test("paired Conversation returns metadata, then the exact image bytes without inline payloads", async () => {
  const f = await fixture()
  expect((await f.get(f.path, false))?.status).toBe(401)
  const response = await f.get(f.path)
  expect(response?.status).toBe(200)
  const snapshot = await present(response, "response").json()
  const event = snapshot.events.find((event: { kind: string }) => event.kind === "user")
  expect(event.text).toBe("Describe it")
  expect(event.attachments[0]).toMatchObject({
    name: "Image 1",
    type: "image/png",
    size: bytes.length,
  })
  expect(event.attachments[0].source).toBeUndefined()
  expect(JSON.stringify(snapshot)).not.toContain(bytes.toString("base64"))
  const image = await f.get(event.attachments[0].url)
  expect(image?.status).toBe(200)
  expect(image?.headers.get("content-type")).toBe("image/png")
  expect(Buffer.from(await present(image, "image").arrayBuffer())).toEqual(bytes)
  expect((await f.get(event.attachments[0].url, false))?.status).toBe(401)
  const changedRevision = new URL(event.attachments[0].url, "http://localhost")
  changedRevision.searchParams.set("version", "stale")
  expect((await f.get(changedRevision.pathname + changedRevision.search))?.status).toBe(404)
})

test("changed image bytes with the same event identity get a new image URL", async () => {
  const f = await fixture()
  const read = async () => (await present(await f.get(f.path), "the response").json()).events[0]
  const before = await read()
  const changed = Buffer.from(bytes)
  changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1
  writeFileSync(
    f.record,
    `${JSON.stringify({
      ...f.row,
      message: {
        role: "user",
        content: [
          { type: "text", text: "[Image #3]Describe it" },
          {
            type: "image",
            source: { type: "base64", media_type: "image/png", data: changed.toString("base64") },
          },
        ],
      },
    })}\n`,
  )
  clearConversationCache()
  const after = await read()
  expect(after.id).toBe(before.id)
  expect(after.attachments[0].size).toBe(before.attachments[0].size)
  expect(after.attachments[0].url).not.toBe(before.attachments[0].url)
  expect((await f.get(before.attachments[0].url))?.status).toBe(404)
  const image = await f.get(after.attachments[0].url)
  expect(image?.status).toBe(200)
  expect(Buffer.from(await present(image, "image").arrayBuffer())).toEqual(changed)
})
test("image-only history survives a cache reset and stale generation or changed records refuse", async () => {
  const f = await fixture([
    {
      type: "image",
      source: { type: "base64", media_type: "image/png", data: bytes.toString("base64") },
    },
  ])
  const read = async () => (await present(await f.get(f.path), "the response").json()).events[0]
  const event = await read()
  expect(event.text).toBe("")
  expect(event.attachments).toHaveLength(1)
  clearConversationCache()
  expect((await read()).attachments[0].url).toBe(event.attachments[0].url)
  expect(
    (await f.get(event.attachments[0].url.replace("generation=1", "generation=2")))?.status,
  ).toBe(404)
  writeFileSync(
    f.record,
    `${JSON.stringify({
      ...f.row,
      message: { role: "user", content: [{ type: "text", text: "changed" }] },
    })}\n`,
  )
  expect((await f.get(event.attachments[0].url))?.status).toBe(404)
})

test("a native absorbed-mid-turn array prompt keeps its words and loads its exact image", async () => {
  const f = await fixture(
    [
      { type: "text", text: "[Image #1]Inspect the tiny image." },
      {
        type: "image",
        source: { type: "base64", media_type: "image/png", data: bytes.toString("base64") },
      },
    ],
    true,
  )
  const snapshot = await present(await f.get(f.path), "the response").json()
  const event = snapshot.events.find((event: { kind: string }) => event.kind === "user")
  expect(event.text).toBe("Inspect the tiny image.")
  expect(event.attachments).toHaveLength(1)
  const image = await f.get(event.attachments[0].url)
  expect(image?.status).toBe(200)
  expect(Buffer.from(await present(image, "image").arrayBuffer())).toEqual(bytes)
})
test("file references cannot read outside the run, traverse, follow a symlink or fetch remote URLs", async () => {
  const f = await fixture([
    { type: "file", mime: "image/png", path: "/etc/secret.png" },
    { type: "file", mime: "image/png", url: "https://example.invalid/private.png" },
  ])
  const snapshot = await present(await f.get(f.path), "the response").json()
  const images = snapshot.events[0].attachments
  expect(images[0].url).toBeUndefined()
  expect(images[1].url).toBeUndefined()
  const folder = join(
    runDir(f.ctx.home, f.run.id),
    "message-files",
    "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  )
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, "receipt.json"),
    JSON.stringify({ hash: "a".repeat(64), generation: 1 }),
  )
  const outside = join(f.root, "outside.png")
  writeFileSync(outside, bytes)
  const linked = join(folder, "linked.png")
  symlinkSync(outside, linked)
  writeFileSync(
    f.record,
    `${JSON.stringify({
      ...f.row,
      message: { content: [{ type: "file", mime: "image/png", path: linked }] },
    })}\n`,
  )
  clearConversationCache()
  const updated = await present(await f.get(f.path), "the response").json()
  expect(updated.events[0].attachments[0].url).toBeUndefined()
  const regular = join(folder, "photo..png")
  writeFileSync(regular, bytes)
  writeFileSync(
    f.record,
    `${JSON.stringify({
      ...f.row,
      message: { content: [{ type: "file", mime: "image/png", path: regular }] },
    })}\n`,
  )
  clearConversationCache()
  const safe = await present(await f.get(f.path), "the response").json()
  expect((await f.get(safe.events[0].attachments[0].url))?.status).toBe(200)
})

test("worker, detail and nested wire shapes never expose private locators", async () => {
  const f = await fixture()
  const event = {
    id: "u",
    kind: "user",
    text: "",
    attachments: [
      {
        name: "Image",
        type: "image/png",
        source: { kind: "file", path: "/private/hidden.png" },
        url: "https://untrusted.invalid/image.png",
      },
    ],
  }
  const result = wireAttachmentEvents(
    { snapshot: { events: [event] }, event },
    f.path,
    { ...f.run, nativeSession: "s" } as never,
    false,
  )
  expect(JSON.stringify(result)).not.toContain("/private/hidden.png")
  expect(JSON.stringify(result)).not.toContain("untrusted.invalid")
  expect(result.event.attachments[0]?.url).toBeUndefined()
})

async function upload(
  f: Awaited<ReturnType<typeof fixture>>,
  name: string,
  content: string | Uint8Array,
) {
  const form = new FormData()
  form.set("draft", "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")
  form.set("generation", "1")
  form.append(
    "file",
    new File([typeof content === "string" ? content : new Uint8Array(content)], name),
  )
  const response = await messageFilesResponse(
    f.ctx,
    new Request("http://localhost/upload", { method: "POST", body: form }),
    f.run.id,
    () => true,
  )
  expect(response.status).toBe(200)
  return (await response.json()).files[0] as {
    name: string
    path: string
    size: number
    type: string
  }
}

function textRecord(f: Awaited<ReturnType<typeof fixture>>, text: string) {
  writeFileSync(
    f.record,
    `${JSON.stringify({ ...f.row, message: { role: "user", content: text } })}\n`,
  )
  clearConversationCache()
}

test("generic uploaded native files recover cards and download inert bytes", async () => {
  for (const [name, bytes, type] of [
    ["source.ts", Buffer.from("export const value = 1"), "text/plain"],
    ["archive.zip", Buffer.from([80, 75, 3, 4, 0, 255]), "application/octet-stream"],
    ["office.docx", Buffer.from([80, 75, 3, 4, 0, 254]), "application/octet-stream"],
    ["program.exe", Buffer.from([77, 90, 0, 128]), "application/octet-stream"],
    ["no-extension", Buffer.from([0, 255, 128]), "application/octet-stream"],
    ["page.html", Buffer.from("<script>window.executed = true</script>"), "text/plain"],
  ] as const) {
    const f = await fixture()
    const file = await upload(f, name, bytes)
    textRecord(f, `${JSON.stringify(file.path)}\n\nInspect this file`)
    const event = (await present(await f.get(f.path), "the response").json()).events[0]
    expect(event.text).toBe("Inspect this file")
    expect(event.attachments[0]).toMatchObject({ name, type, size: bytes.length })
    const response = await f.get(event.attachments[0].url)
    expect(response?.status).toBe(200)
    expect(response?.headers.get("content-type")).toBe(type)
    expect(response?.headers.get("x-content-type-options")).toBe("nosniff")
    expect(response?.headers.get("content-security-policy")).toContain("sandbox")
    expect(response?.headers.get("content-disposition")).toStartWith(
      type === "application/octet-stream" ? "attachment;" : "inline;",
    )
    expect(Buffer.from(await present(response, "response").arrayBuffer())).toEqual(bytes)
  }
})

test("structured arbitrary-MIME file parts use verified bytes instead of transcript MIME claims", async () => {
  const f = await fixture()
  const file = await upload(f, "archive.zip", new Uint8Array([80, 75, 3, 4, 0, 255]))
  writeFileSync(
    f.record,
    `${JSON.stringify({
      ...f.row,
      message: {
        role: "user",
        content: [
          { type: "text", text: "Inspect it" },
          { type: "file", mime: "text/html", path: file.path },
        ],
      },
    })}\n`,
  )
  clearConversationCache()
  const event = (await present(await f.get(f.path), "the response").json()).events[0]
  expect(event.attachments[0].type).toBe("application/octet-stream")
  const response = await f.get(event.attachments[0].url)
  expect(response?.headers.get("content-type")).toBe("application/octet-stream")
  expect(response?.headers.get("content-disposition")).toStartWith("attachment;")
})

for (const [name, content, type] of [
  ["report.pdf", "%PDF-1.7\nfixture PDF", "application/pdf"],
  ["notes.txt", "plain notes", "text/plain"],
  ["design.md", "# A design\nReadable Markdown", "text/plain"],
  ["output.log", "build output", "text/plain"],
  ["record.json", '{"ok":true}', "text/plain"],
  ["rows.csv", "name,value\none,two", "text/plain"],
  ["config.yaml", "enabled: true", "text/plain"],
  ["config.yml", "enabled: true", "text/plain"],
])
  test(`a quoted ${name} native paste becomes a clean sent card with guarded bytes after reload`, async () => {
    const f = await fixture()
    const file = await upload(f, present(name, "name"), present(content, "content"))
    textRecord(f, `${JSON.stringify(file.path)}\n\nExplain this document`)
    const read = async () => (await present(await f.get(f.path), "the response").json()).events[0]
    const event = await read()
    expect(event.text).toBe("Explain this document")
    expect(event.attachments).toHaveLength(1)
    expect(event.attachments[0]).toMatchObject({
      name,
      type,
      size: Buffer.byteLength(present(content, "content")),
    })
    expect(JSON.stringify(event)).not.toContain(file.path)
    const response = await f.get(event.attachments[0].url)
    expect(response?.status).toBe(200)
    expect(response?.headers.get("content-type")).toBe(present(type, "type"))
    expect(response?.headers.get("content-disposition")).toContain(present(name, "name"))
    expect(await present(response, "response").text()).toBe(present(content, "content"))
    clearConversationCache()
    expect((await read()).attachments[0].url).toBe(event.attachments[0].url)
    expect((await f.get(event.attachments[0].url, false))?.status).toBe(401)
    const session = new URL(event.attachments[0].url, "http://localhost")
    session.searchParams.set("session", "another-session")
    expect((await f.get(session.pathname + session.search))?.status).toBe(404)
    const detail = await present(await f.get(`${f.path}?event=${event.id}`), "the response").json()
    expect(detail.event).toEqual(event)
  })

test("legacy document wrappers and image-only versus file-only messages preserve cards and words", async () => {
  const f = await fixture()
  const file = await upload(f, "report.pdf", "%PDF-1.7\nfixture")
  textRecord(
    f,
    `Summarize this\n\nAttached files (open each file before responding):\n- ${JSON.stringify(file.path)}`,
  )
  let event = (await present(await f.get(f.path), "the response").json()).events[0]
  expect(event.text).toBe("Summarize this")
  expect(event.attachments).toHaveLength(1)
  textRecord(f, `${JSON.stringify(file.path)}\n\n`)
  event = (await present(await f.get(f.path), "the response").json()).events[0]
  expect(event.text).toBe("")
  expect(event.attachments).toHaveLength(1)
})

test("native inline PDF documents use the same bounded lazy attachment route", async () => {
  const pdf = Buffer.from("%PDF-1.7\ninline fixture")
  const f = await fixture([
    { type: "text", text: "Read this PDF" },
    {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") },
    },
  ])
  const snapshot = await present(await f.get(f.path), "the response").json()
  expect(snapshot.events[0].text).toBe("Read this PDF")
  expect(snapshot.events[0].attachments[0].type).toBe("application/pdf")
  expect(JSON.stringify(snapshot)).not.toContain(pdf.toString("base64"))
  const response = await f.get(snapshot.events[0].attachments[0].url)
  expect(response?.status).toBe(200)
  expect(Buffer.from(await present(response, "response").arrayBuffer())).toEqual(pdf)
})

test("a document upload from a future generation cannot become an attachment card", async () => {
  const f = await fixture()
  const file = await upload(f, "notes.txt", "fixture")
  writeFileSync(
    join(file.path, "..", "receipt.json"),
    JSON.stringify({ hash: "a".repeat(64), generation: 2 }),
  )
  const text = `${JSON.stringify(file.path)}\n\nExplain it`
  textRecord(f, text)
  const event = (await present(await f.get(f.path), "the response").json()).events[0]
  expect(event.text).toBe(text)
  expect(event.attachments).toBeUndefined()
})

test("quoted ordinary prose, arbitrary local files and remote references remain literal", async () => {
  const f = await fixture()
  const file = await upload(f, "notes.txt", "fixture")
  for (const text of [
    `Why did ${JSON.stringify(file.path)} fail?`,
    '"/etc/passwd"\nExplain it',
    '"https://example.invalid/private.pdf"\nExplain it',
    `"${file.path.replace("notes.txt", "../notes.txt")}"\nExplain it`,
  ]) {
    textRecord(f, text)
    const event = (await present(await f.get(f.path), "the response").json()).events[0]
    expect(event.text).toBe(text)
    expect(event.attachments).toBeUndefined()
  }
})

test("the verified old launch wrapper recovers registered run launch files", async () => {
  const f = await fixture()
  const files = await keepLaunchFiles(f.ctx, f.run, [
    { name: "launch.md", bytes: Buffer.from("# Launch") },
  ])
  updateRun(f.ctx.home, f.run.id, 1, { launchFiles: files })
  textRecord(
    f,
    `Review this\n\nRead these files attached to this request before starting:\n${JSON.stringify(present(files[0], "files[0]").path)}`,
  )
  const event = (await present(await f.get(f.path), "the response").json()).events[0]
  expect(event.text).toBe("Review this")
  expect(event.attachments[0].name).toBe("launch.md")
  expect(await present(await f.get(event.attachments[0].url), "the response").text()).toBe(
    "# Launch",
  )
})

test("changed, deleted or symlinked private document files cannot reuse a previous revision", async () => {
  const f = await fixture()
  const file = await upload(f, "notes.txt", "first")
  textRecord(f, `${JSON.stringify(file.path)}\n\nRead this`)
  const first = (await present(await f.get(f.path), "the response").json()).events[0].attachments[0]
  writeFileSync(file.path, "other")
  const next = (await present(await f.get(f.path), "the response").json()).events[0].attachments[0]
  expect(next.url).not.toBe(first.url)
  expect((await f.get(first.url))?.status).toBe(404)
  expect(await present(await f.get(next.url), "the response").text()).toBe("other")
  rmSync(file.path)
  const outside = join(f.root, "outside.txt")
  writeFileSync(outside, "private")
  symlinkSync(outside, file.path)
  expect((await f.get(next.url))?.status).toBe(404)
  const refused = (await present(await f.get(f.path), "the response").json()).events[0]
  expect(refused.attachments).toBeUndefined()
  expect(refused.text).toContain(file.path)
})
