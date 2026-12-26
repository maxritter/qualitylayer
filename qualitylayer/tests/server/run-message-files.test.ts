import { expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, stat, symlink, truncate, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { RUN_MESSAGE_FILES_MAX_BYTES } from "../../src/core/home-caps.ts"
import { createRun, runDir, updateRun } from "../../src/core/run/registry.ts"
import { messageFilesResponse } from "../../src/server/run-message-files.ts"
import { RunAttachments } from "../../src/server/runs.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { world } from "../helpers/lastingWorld.ts"
import { present } from "../helpers/present"

async function fixture() {
  const w = await world()
  const repo = await w.repo("message-files")
  const run = createRun(w.home, {
    agent: "codex",
    cwd: repo.dir,
    purpose: { kind: "terminal" },
    idempotencyKey: "files",
  })
  updateRun(w.home, run.id, 1, { status: "running" })
  let permitted = true
  const upload = (files: [string, string | Uint8Array][], draft = randomUUID(), generation = 1) => {
    const form = new FormData()
    form.set("draft", draft)
    form.set("generation", String(generation))
    for (const [name, contents] of files)
      form.append(
        "file",
        new Blob([typeof contents === "string" ? contents : new Uint8Array(contents)]),
        name,
      )
    return messageFilesResponse(
      repo.ctx,
      new Request("http://localhost/api/message-files", { method: "POST", body: form }),
      run.id,
      () => permitted,
    )
  }
  return {
    w,
    repo,
    run,
    upload,
    root: join(runDir(w.home, run.id), "message-files"),
    revoke: () => {
      permitted = false
    },
    permitted: () => permitted,
  }
}

test("message uploads retain exact files with safe unique names, and retry without duplicate storage", async () => {
  const f = await fixture()
  try {
    const draft = randomUUID()
    const files: [string, string][] = [
      ["../build.log", "first log"],
      ["build.log", "second log"],
      ["receipt.json", '{"user":true}'],
    ]
    const first = await f.upload(files, draft)
    expect(first.status).toBe(200)
    const data = (await first.json()) as { files: { name: string; path: string }[] }
    expect(data.files.map((file) => file.name)).toEqual([
      "build.log",
      "build (2).log",
      "receipt (2).json",
    ])
    expect(await readFile(present(data.files[0], "data.files[0]").path, "utf8")).toBe("first log")
    expect(await (await f.upload(files, draft)).json()).toEqual(data)
    expect(await readdir(f.root)).toEqual([draft])
    expect((await f.upload([["build.log", "changed"]], draft)).status).toBe(409)
    expect(await readFile(present(data.files[0], "data.files[0]").path, "utf8")).toBe("first log")
  } finally {
    await f.w.cleanup()
  }
})

test("watchers, stale generations, stopped sessions and empty files cannot upload", async () => {
  const f = await fixture()
  try {
    expect((await f.upload([["build.log", "log"]], randomUUID(), 2)).status).toBe(409)
    expect((await f.upload([["empty.log", ""]])).status).toBe(400)
    updateRun(f.w.home, f.run.id, 1, { status: "stopped" })
    expect((await f.upload([["build.log", "log"]])).status).toBe(403)
    updateRun(f.w.home, f.run.id, 1, { status: "running" })
    f.revoke()
    expect((await f.upload([["build.log", "log"]])).status).toBe(403)
    expect(await readdir(f.root).catch(() => [])).toEqual([])
  } finally {
    await f.w.cleanup()
  }
})

test("local native message uploads accept code, archives, office and unknown files without execution permission", async () => {
  const f = await fixture()
  try {
    for (const [name, bytes, type] of [
      ["source.ts", Buffer.from("export const value = 1"), "text/plain"],
      ["archive.zip", Buffer.from([80, 75, 3, 4, 0, 255]), "application/octet-stream"],
      ["report.docx", Buffer.from([80, 75, 3, 4, 0, 254]), "application/octet-stream"],
      ["program.exe", Buffer.from([77, 90, 0, 128]), "application/octet-stream"],
      ["unknown-format", Buffer.from([0, 255, 128]), "application/octet-stream"],
      ["page.html", Buffer.from("<script>window.executed=true</script>"), "text/plain"],
    ] as const) {
      const batch = randomUUID()
      const response = await f.upload([[name, bytes]], batch)
      expect(response.status).toBe(200)
      const result = await response.json()
      expect(result.files[0]).toMatchObject({ name, type, size: bytes.length })
      expect(await readFile(result.files[0].path)).toEqual(bytes)
      expect((await stat(result.files[0].path)).mode & 0o777).toBe(0o600)
      expect(await (await f.upload([[name, bytes]], batch)).json()).toEqual(result)
    }
    expect((await f.upload(Array.from({ length: 7 }, () => ["file.bin", "data"]))).status).toBe(400)
    expect((await f.upload([["large.bin", new Uint8Array(10 * 1024 * 1024 + 1)]])).status).toBe(400)
  } finally {
    await f.w.cleanup()
  }
})

test("image attachments retain exact PNG bytes and private file permissions across retries", async () => {
  const f = await fixture()
  try {
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
    const batch = randomUUID()
    const response = await f.upload([["screen shot.png", bytes]], batch)
    expect(response.status).toBe(200)
    const data = (await response.json()) as { files: { path: string; type: string }[] }
    const path = present(data.files[0], "data.files[0]").path
    expect(present(data.files[0], "data.files[0]").type).toBe("image/png")
    expect(new Uint8Array(await readFile(path))).toEqual(bytes)
    const { stat } = await import("node:fs/promises")
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect(await (await f.upload([["screen shot.png", bytes]], batch)).json()).toEqual(data)
    expect(await readdir(f.root)).toEqual([batch])
  } finally {
    await f.w.cleanup()
  }
})

test("revocation during a streamed upload refuses the write", async () => {
  const f = await fixture()
  try {
    const form = new FormData()
    form.set("draft", randomUUID())
    form.set("generation", "1")
    form.append("file", new Blob(["log"]), "build.log")
    const source = new Request("http://localhost", { method: "POST", body: form })
    const headers = new Headers(source.headers)
    const bytes = new Uint8Array(await source.arrayBuffer())
    const stream = new ReadableStream({
      pull(controller) {
        controller.enqueue(bytes)
        f.revoke()
        controller.close()
      },
    })
    const response = await messageFilesResponse(
      f.repo.ctx,
      new Request("http://localhost", { method: "POST", headers, body: stream }),
      f.run.id,
      f.permitted,
    )
    expect(response.status).toBe(409)
    expect(await readdir(f.root).catch(() => [])).toEqual([])
  } finally {
    await f.w.cleanup()
  }
})

test("run attachment storage refuses a symlink and a full budget without deleting prior files", async () => {
  const f = await fixture()
  try {
    await mkdir(f.root, { recursive: true })
    const outside = join(f.w.root, "outside")
    await mkdir(outside)
    await symlink(outside, join(f.root, "unsafe"))
    expect((await f.upload([["build.log", "log"]])).status).toBe(400)
    expect(await readdir(outside)).toEqual([])
    const { rm } = await import("node:fs/promises")
    await rm(join(f.root, "unsafe"))
    const saved = join(f.root, randomUUID())
    await mkdir(saved)
    const file = join(saved, "large.log")
    await writeFile(file, "")
    await truncate(file, RUN_MESSAGE_FILES_MAX_BYTES)
    expect((await f.upload([["build.log", "log"]])).status).toBe(409)
    expect(await readdir(f.root)).toHaveLength(1)
  } finally {
    await f.w.cleanup()
  }
})

test("launch attachments consume the same per-run file budget as later messages", async () => {
  const f = await fixture()
  try {
    updateRun(f.w.home, f.run.id, 1, {
      launchFiles: [
        {
          name: "large.log",
          type: "text/plain",
          size: RUN_MESSAGE_FILES_MAX_BYTES,
          path: "/fixture/large.log",
        },
      ],
    })
    expect((await f.upload([["build.log", "log"]])).status).toBe(409)
    expect(await readdir(f.root)).toEqual([])
  } finally {
    await f.w.cleanup()
  }
})

test("the HTTP route requires the controlling attachment, including its current generation", async () => {
  const f = await fixture()
  try {
    const sessions = new Sessions(f.repo.ctx)
    const controller = await sessions.start(true)
    const other = await sessions.start(true)
    const token = "synthetic-message-files-token"
    const port = 41889
    const api = new RunAttachments(f.repo.ctx, { token, port, sessions })
    const socket = { data: { run: f.run.id, session: controller, generation: 1 } }
    const controllers = Reflect.get(api, "controllers") as Map<string, unknown>
    const attachments = Reflect.get(api, "attachments") as Map<unknown, unknown>
    const call = (session: string) => {
      const form = new FormData()
      form.set("draft", randomUUID())
      form.set("generation", "1")
      form.append("file", new Blob(["log"]), "build.log")
      return api.route(
        new Request(`http://127.0.0.1:${port}/api/agent-runs/${f.run.id}/message-files`, {
          method: "POST",
          body: form,
          headers: {
            host: `127.0.0.1:${port}`,
            origin: `http://127.0.0.1:${port}`,
            cookie: `${sessionCookieName(token)}=${session}`,
          },
        }),
      )
    }
    expect((await call(controller)).status).toBe(403)
    controllers.set(f.run.id, socket)
    attachments.set(socket, { closed: false, replaying: true })
    expect((await call(controller)).status).toBe(403)
    attachments.set(socket, { closed: false, replaying: false })
    expect((await call(other)).status).toBe(403)
    expect((await call(controller)).status).toBe(200)
    socket.data.generation = 2
    expect((await call(controller)).status).toBe(403)
  } finally {
    await f.w.cleanup()
  }
})
