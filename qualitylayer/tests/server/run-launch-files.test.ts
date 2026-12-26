import { expect, test } from "bun:test"
import { readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { createRun, runDir } from "../../src/core/run/registry.ts"
import {
  keepLaunchFiles,
  readLaunchBody,
  readLaunchFiles,
  sharedPlanOf,
} from "../../src/server/run-launch-files.ts"
import { world } from "../helpers/lastingWorld.ts"

const incoming = (name: string, text: string) => ({ name, bytes: new TextEncoder().encode(text) })

function upload(files: { name: string; bytes: Uint8Array }[], extra?: [string, string]) {
  const form = new FormData()
  form.set("request", JSON.stringify({ agent: "codex", idempotencyKey: "launch" }))
  for (const file of files) form.append("file", new Blob([new Uint8Array(file.bytes)]), file.name)
  if (extra) form.append(...extra)
  return new Request("http://localhost/api/agent-runs", { method: "POST", body: form })
}

test("only the plan a run starts from is somebody else's, not a file that has its name", () => {
  const from = (fromPlan?: string) =>
    sharedPlanOf({ purpose: { kind: "new-task", request: "x", fromPlan } } as RunRecord)
  expect(from("shared-plan.html")).toEqual({ sharedPlan: true })
  expect(from("plan.md")).toEqual({})
  expect(from()).toEqual({})
})

test("launch upload validates bytes, counts, fields and JSON without trusting paths or MIME", async () => {
  const readJson = (request: Request) => request.json()
  const good = await readLaunchBody(upload([incoming("../log.txt", "log")]), readJson)
  expect(good.files[0]?.name).toBe("../log.txt")
  expect(good.input).toEqual({ agent: "codex", idempotencyKey: "launch" })
  await expect(
    readLaunchBody(upload([incoming("looks.png", "not an image")]), readJson),
  ).rejects.toThrow("not an image")
  await expect(readLaunchBody(upload([incoming("a.txt", "")]), readJson)).rejects.toThrow("empty")
  await expect(
    readLaunchBody(
      upload(Array.from({ length: 7 }, (_, i) => incoming(`${i}.txt`, "text"))),
      readJson,
    ),
  ).rejects.toThrow("one to six")
  await expect(
    readLaunchBody(upload([incoming("a.txt", "text")], ["path", "/secret"]), readJson),
  ).rejects.toThrow("Unknown")
  expect(
    await readLaunchBody(
      new Request("http://localhost", { method: "POST", body: '{"request":"plain"}' }),
      readJson,
    ),
  ).toEqual({ input: { request: "plain" }, files: [] })
})

test("launch attachments retain exact bytes and unique safe names across retry and refuse changed retries", async () => {
  const w = await world()
  try {
    const repo = await w.repo("launch-files")
    const run = createRun(w.home, {
      agent: "codex",
      cwd: repo.dir,
      purpose: { kind: "task", task: "task" },
      idempotencyKey: "files",
    })
    const files = [
      incoming("../log.txt", "one"),
      incoming("log.txt", "two"),
      incoming("receipt.json", "{}"),
    ]
    const saved = await keepLaunchFiles(repo.ctx, run, files)
    expect(saved.map((file) => file.name)).toEqual(["log.txt", "log (2).txt", "receipt.json"])
    expect(await readFile(saved[0]?.path ?? "", "utf8")).toBe("one")
    expect(await keepLaunchFiles(repo.ctx, run, files)).toEqual(saved)
    const original = { ...run, launchFiles: saved }
    await expect(readLaunchFiles(repo.ctx, run)).rejects.toThrow("registration is missing")
    const copy = await readLaunchFiles(repo.ctx, original)
    expect(copy.files.map((file) => file.name)).toEqual(saved.map((file) => file.name))
    expect(copy.files.map((file) => new TextDecoder().decode(file.bytes))).toEqual([
      "one",
      "two",
      "{}",
    ])
    expect((await readdir(join(runDir(w.home, run.id), "launch-files"))).sort()).toEqual([
      "files",
      "receipt.json",
    ])
    await expect(keepLaunchFiles(repo.ctx, run, [incoming("log.txt", "changed")])).rejects.toThrow(
      "different attachments",
    )
    await expect(keepLaunchFiles(repo.ctx, run, [])).rejects.toThrow("different attachments")
    await writeFile(saved[0]?.path ?? "", "tampered")
    await expect(readLaunchFiles(repo.ctx, original)).rejects.toThrow("changed")
    await expect(keepLaunchFiles(repo.ctx, run, files)).rejects.toThrow("changed")
  } finally {
    await w.cleanup()
  }
})

test("launch attachment storage rejects symlink redirection and invalid content before writing", async () => {
  const w = await world()
  try {
    const repo = await w.repo("launch-files-safety")
    const run = createRun(w.home, {
      agent: "pi",
      cwd: repo.dir,
      purpose: { kind: "new-task", request: "Plan it" },
      idempotencyKey: "safe",
    })
    const files = [incoming("log.txt", "log")]
    const folder = join(runDir(w.home, run.id), "launch-files")
    await symlink(repo.dir, folder)
    await expect(keepLaunchFiles(repo.ctx, run, files)).rejects.toThrow("Unsafe")
    await rm(folder)
    await expect(keepLaunchFiles(repo.ctx, run, [incoming("bad.exe", "bad")])).rejects.toThrow(
      "not an image",
    )
    expect(await readdir(runDir(w.home, run.id))).toEqual(["run.json"])
    const saved = await keepLaunchFiles(repo.ctx, run, files)
    const contents = join(folder, "files")
    const redirected = join(runDir(w.home, run.id), "redirected-files")
    await rename(contents, redirected)
    await symlink(redirected, contents)
    await expect(readLaunchFiles(repo.ctx, { ...run, launchFiles: saved })).rejects.toThrow(
      "Unsafe",
    )
    await expect(keepLaunchFiles(repo.ctx, run, files)).rejects.toThrow("Unsafe")
    await rm(contents)
    await rename(redirected, contents)
    await rm(saved[0]?.path ?? "")
    await symlink(join(repo.dir, "README.md"), saved[0]?.path ?? "")
    await expect(readLaunchFiles(repo.ctx, { ...run, launchFiles: saved })).rejects.toThrow()
    await expect(keepLaunchFiles(repo.ctx, run, files)).rejects.toThrow("changed")
  } finally {
    await w.cleanup()
  }
})

test("HTML task launches carry a packed original as text and retain its exact bytes on retry", async () => {
  const w = await world()
  try {
    const repo = await w.repo("html-launch")
    const purpose = {
      kind: "new-task",
      type: "feature",
      request: "Existing plan",
      fromPlan: "plan.html",
    } as const
    const run = createRun(w.home, {
      agent: "codex",
      cwd: repo.dir,
      purpose,
      idempotencyKey: "plan",
    })
    const page = incoming("plan.html", "<h1>Überblick</h1>\r\n")
    const form = new FormData()
    form.set("request", JSON.stringify({ purpose }))
    form.append("file", new Blob([page.bytes]), page.name)
    const { files } = await readLaunchBody(
      new Request("http://localhost/api/agent-runs", { method: "POST", body: form }),
      (r) => r.json(),
    )
    const launchFiles = await keepLaunchFiles(repo.ctx, run, files)
    expect(launchFiles[0]?.type).toBe("text/plain")
    const saved = { ...run, launchFiles }
    const copy = await readLaunchFiles(repo.ctx, saved)
    expect(Array.from(copy.files[0]?.bytes ?? [])).toEqual(Array.from(page.bytes))
    const { allocatePlanningTask } = await import("../../src/core/run/start-task.ts")
    const task = await allocatePlanningTask(repo.ctx, saved, repo.dir)
    expect(await readFile(join(task.dir, "original-plan.html"), "utf8")).toBe(
      "<h1>Überblick</h1>\r\n",
    )
  } finally {
    await w.cleanup()
  }
})
