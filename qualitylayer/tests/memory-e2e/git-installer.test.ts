import { afterAll, beforeAll, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { chmod, mkdir, readFile, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { assetName } from "../../src/core/install/download.ts"
import { ancestryOf, portableDigest } from "../../src/core/memory/portable.ts"
import type { MemoryRecord } from "../../src/memory-contracts.ts"
import { makeSigner, sumsOf } from "../helpers/releaseSigning.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { BINARY, type RunResult, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let alice: TmpRepo
let bob: TmpRepo
let remote = ""
let task = ""
let lesson: MemoryRecord
let wirePath = ""
let published: MemoryRecord
let bobWorktree = ""
const profiles: TmpRepo[] = []

function data(result: RunResult): Record<string, unknown> {
  expect(result.code).toBe(0)
  expect(result.json.ok).toBe(true)
  return result.json
}
async function memory(profile: TmpRepo, args: string[], cwd = profile.repo) {
  return data(await profile.run(["memory", ...args], { cwd }))
}
async function record(profile: TmpRepo, id = lesson.id, cwd = profile.repo) {
  return (await memory(profile, ["read", id], cwd)) as MemoryRecord
}
async function history(profile: TmpRepo, cwd = profile.repo) {
  return {
    head: await profile.git(["rev-parse", "HEAD"], cwd),
    count: await profile.git(["rev-list", "--count", "HEAD"], cwd),
    index: await profile.git(["ls-files", "--stage"], cwd),
    refs: await profile.git(["for-each-ref", "--format=%(refname):%(objectname)"], remote),
  }
}
async function transport(message: string) {
  await alice.git(["add", "--", "docs/memories"])
  await alice.git(["commit", "-qm", message])
  await alice.git(["push", "-q", "origin", "HEAD:main"])
  await bob.git(["pull", "-q", "--ff-only"])
}

beforeAll(async () => {
  alice = await tmpRepo()
  profiles.push(alice)
  // A lesson with a contact detail stays out of Git however it is saved; a lesson without one is
  // shared once sharing is on, so the privacy checks below use personal text.
  const manual = (
    await memory(alice, [
      "store",
      "--title",
      "Local manual note",
      "--content",
      "Keep local formatting reminders and ask fixture@example.com.",
    ])
  ).record as MemoryRecord
  expect(manual.source).toBe("session")
  expect(manual.visibility).toBe("private")
  const pilot = join(alice.root, "pilot.md")
  await writeFile(
    pilot,
    "---\ntype: pattern\ntitle: Pilot private note\n---\nRetain historical migration context.\n",
  )
  expect((await memory(alice, ["import-pilot", pilot])).imported).toBe(1)
  const trace = await runAgent(alice, "add a schema version flag", {
    build: true,
    stopAt: "final",
  })
  if (!trace.final.json.ok) throw new Error(trace.final.stdout + trace.final.stderr)
  expect(trace.final.json.ok).toBe(true)
  expect(trace.final.json.phase).toBe("final")
  task = trace.taskSlug
  const saved = await memory(alice, [
    "store",
    "--title",
    "Checked schema version lesson",
    "--content",
    "Include a schema revision in parser cache keys.",
    "--kind",
    "bugfix",
  ])
  lesson = saved.record as MemoryRecord
  expect(lesson.source).toBe("task")
  expect(lesson.visibility).toBe("project")
  expect(lesson.evidence?.task).toBe(task)
  expect(lesson.evidence?.checks.length).toBeGreaterThan(0)
  expect(lesson.evidence?.commit).toMatch(/^[a-f0-9]{40,64}$/)
  expect((saved.exchange as { written: number }).written).toBe(0)
  const preference = (
    await memory(alice, [
      "store",
      "--title",
      "Private editing preference",
      "--content",
      "My editor preference is vim.",
      "--kind",
      "preference",
    ])
  ).record as MemoryRecord
  expect(preference.visibility).toBe("private")
  remote = await alice.withRemote()
  bob = await tmpRepo({ cloneOf: remote })
  profiles.push(bob)
  const before = await history(alice)
  expect((await memory(alice, ["share", "on"])).sharing).toBe(true)
  expect((await memory(alice, ["export"])).written).toBe(1)
  expect(await history(alice)).toEqual(before)
  wirePath = `docs/memories/${lesson.origin}/${lesson.id}.json`
  published = JSON.parse(await readFile(join(alice.repo, wirePath), "utf8")) as MemoryRecord
  const exports = await alice.git(["ls-files", "--others", "--exclude-standard", "docs/memories"])
  // The record, and beside it the origin's readable LESSONS.md for whoever reviews the pull
  // request (core/memory/exchange.ts); nothing else.
  expect(exports.split("\n").filter(Boolean).sort()).toEqual(
    [`docs/memories/${lesson.origin}/LESSONS.md`, wirePath].sort(),
  )
  await transport("Fixture explicit lesson publication")
  const probe = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, "git-installer-native-probe.ts"),
      "--binary",
      BINARY,
      "--donor-repo",
      alice.repo,
      "--donor-home",
      alice.home,
      "--donor-state",
      join(alice.home, ".qualitylayer"),
      "--record",
      lesson.id,
    ],
    { stdout: "pipe", stderr: "pipe" },
  )
  const [out, error, code] = await Promise.all([
    new Response(probe.stdout).text(),
    new Response(probe.stderr).text(),
    probe.exited,
  ])
  if (code !== 0) throw new Error(out + error)
  expect(JSON.parse(out).receivedAsRepositoryHistory).toBe(true)
}, 120000)

afterAll(() => {
  for (const profile of profiles.reverse()) profile.cleanup()
})

test("separate profile consent, explicit restore and linked worktrees share facts without hidden Git actions", async () => {
  expect(alice.home).not.toBe(bob.home)
  const before = await history(bob)
  expect((await memory(bob, ["overview"])).total).toBe(0)
  expect((await memory(bob, ["context", "schema"])).memories).toEqual([])
  expect((await memory(bob, ["projects"])).items).toEqual(
    expect.arrayContaining([expect.objectContaining({ sharing: false })]),
  )
  expect((await memory(bob, ["share", "on"])).sharing).toBe(true)
  expect((await memory(bob, ["context", "schema"])).memories).toEqual([])
  const restored = await memory(bob, ["import"])
  expect(restored.imported).toBe(1)
  expect(restored.issues).toEqual([])
  const hits = (await memory(bob, ["context", "schema"])).memories as MemoryRecord[]
  expect(hits.map((hit) => hit.id)).toContain(lesson.id)
  const imported = await record(bob)
  expect(imported.source).toBe("repository")
  expect(imported.project).not.toBe(lesson.project)
  expect(imported.content).toBe(lesson.content)
  expect((await memory(bob, ["list"])).total).toBe(1)
  expect(await history(bob)).toEqual(before)
  const projectIds = async () =>
    ((await memory(bob, ["projects"])).items as { id: string }[])
      .map((project) => project.id)
      .sort()
  const projectsBeforeWorktree = await projectIds()
  bobWorktree = join(bob.root, "worktree")
  await bob.git(["worktree", "add", "-q", "-b", "memory-worktree", bobWorktree])
  expect((await memory(bob, ["context", "schema"], bobWorktree)).memories).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: lesson.id })]),
  )
  expect(await projectIds()).toEqual(projectsBeforeWorktree)
  const third = await tmpRepo({ cloneOf: remote })
  profiles.push(third)
  expect((await memory(third, ["context", "schema"])).memories).toEqual([])
  expect((await memory(third, ["projects"])).items).toEqual(
    expect.arrayContaining([expect.objectContaining({ sharing: false })]),
  )
})

test("checked owner revisions arrive while private/manual/Pilot content never enters Git", async () => {
  data(await alice.run(["check", "all", "--task", task]))
  const saved = (
    await memory(alice, [
      "store",
      "--title",
      lesson.title,
      "--content",
      "Include schema revisions and bounded migration locks in parser caches.",
      "--kind",
      "bugfix",
    ])
  ).record as MemoryRecord
  expect(saved.revision).toBe(2)
  expect(saved.visibility).toBe("project")
  await memory(alice, ["export"])
  await transport("Fixture explicit checked revision")
  expect((await memory(bob, ["import"])).imported).toBe(1)
  expect((await memory(bob, ["context", "migration"])).memories).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: lesson.id })]),
  )
  expect((await record(bob)).revision).toBe(2)
  const files = (await alice.git(["ls-files", "docs/memories"])).split("\n").filter(Boolean)
  const historyPrefix = `docs/memories/${lesson.origin}/history/`
  const records = files.filter((path) => path.startsWith(`${historyPrefix}${lesson.id}/`))
  const readable = files.filter((path) => path.startsWith(`${historyPrefix}readable/`))
  expect(records).toHaveLength(1)
  expect(readable).toHaveLength(1)
  expect(files.sort()).toEqual(
    [`docs/memories/${lesson.origin}/LESSONS.md`, wirePath, ...records, ...readable].sort(),
  )
  const priorRecord = await readFile(join(alice.repo, records[0] as string), "utf8")
  expect(JSON.parse(priorRecord)).toEqual(published)
  const priorReadable = await readFile(join(alice.repo, readable[0] as string), "utf8")
  expect(priorReadable).toContain(lesson.title)
  expect(priorReadable).toContain(lesson.content)
  for (const path of [...records, ...readable]) {
    const bytes = await readFile(join(alice.repo, path))
    const name = path.split("/").at(-1) as string
    expect(name).toStartWith(createHash("sha256").update(bytes).digest("hex"))
    expect(name).toMatch(/^[a-f0-9]{64}-[a-f0-9-]{36}\.(?:json|md)$/)
  }
  for (const path of files) {
    const bytes = await readFile(join(alice.repo, path), "utf8")
    expect(bytes).not.toContain("Local manual note")
    expect(bytes).not.toContain("Pilot private note")
    expect(bytes).not.toContain("Private editing preference")
    expect(bytes).not.toContain("fixture@example.com")
    expect(bytes).not.toContain("My editor preference is vim.")
    expect(bytes).not.toContain("Retain historical migration context.")
  }
})

test("same-time revisions, equal-revision conflict and retractions survive replay without resurrection", async () => {
  data(await alice.run(["check", "all", "--task", task]))
  const withdrawn = (
    await memory(alice, [
      "store",
      "--title",
      lesson.title,
      "--content",
      "User prompt: synthetic private debugging detail.",
      "--kind",
      "bugfix",
    ])
  ).record as MemoryRecord
  expect(withdrawn.visibility).toBe("private")
  expect(withdrawn.revision).toBe(3)
  const withdrawalWire = JSON.parse(
    await readFile(join(alice.repo, wirePath), "utf8"),
  ) as MemoryRecord
  expect(withdrawalWire.state).toBe("retired")
  expect(withdrawalWire.content).not.toContain("private debugging")
  await transport("Fixture explicit privacy withdrawal")
  expect((await memory(bob, ["import"])).imported).toBe(1)
  await memory(bob, ["context", "schema"])
  expect((await record(bob)).state).toBe("retired")
  data(await alice.run(["check", "all", "--task", task]))
  const restoredSave = await memory(alice, [
    "store",
    "--title",
    lesson.title,
    "--content",
    "Use explicit schema revisions for parser cache keys.",
    "--kind",
    "bugfix",
  ])
  const restored = restoredSave.record as MemoryRecord
  expect(restored.visibility).toBe("project")
  expect(restored.revision).toBe(4)
  expect(restoredSave.exchange).toMatchObject({ written: 0, conflicts: 1 })
  const publicRetraction = JSON.parse(
    await readFile(join(alice.repo, wirePath), "utf8"),
  ) as MemoryRecord
  expect(publicRetraction).toMatchObject({
    id: lesson.id,
    origin: lesson.origin,
    revision: 3,
    state: "retired",
    visibility: "project",
  })
  const conflicts = (await memory(alice, ["conflicts"])).conflicts as {
    fingerprint: string
    record: MemoryRecord
  }[]
  expect(conflicts).toHaveLength(1)
  const conflict = conflicts[0]
  if (!conflict) throw new Error("The published retirement must remain a conflict")
  expect(conflict.record.id).toBe(lesson.id)
  expect(portableDigest(conflict.record)).toBe(portableDigest(publicRetraction))
  const beforeRepublish = await history(alice)
  const reconciled = (await memory(alice, [
    "reconcile",
    conflict.record.id,
    "--revision",
    String(restored.revision),
    "--candidate",
    "local",
  ])) as MemoryRecord
  expect(reconciled.revision).toBe(restored.revision + 1)
  expect(reconciled).toMatchObject({
    id: restored.id,
    origin: restored.origin,
    content: restored.content,
    state: "active",
    visibility: "project",
  })
  expect(reconciled.ancestry).toEqual(
    expect.arrayContaining([portableDigest(restored), portableDigest(publicRetraction)]),
  )
  expect((await memory(alice, ["conflicts"])).conflicts).toEqual([])
  expect(await memory(alice, ["export"])).toMatchObject({
    written: 1,
    conflicts: 0,
    issues: [],
  })
  expect(await history(alice)).toEqual(beforeRepublish)
  await transport("Fixture explicit checked republishing")
  expect((await memory(bob, ["import"])).imported).toBe(1)
  await memory(bob, ["context", "schema"])
  expect((await record(bob)).state).toBe("active")
  expect((await record(bob)).revision).toBe(reconciled.revision)
  for (const path of (await alice.git(["ls-files", "docs/memories"])).split("\n").filter(Boolean))
    expect(await readFile(join(alice.repo, path), "utf8")).not.toContain("private debugging")
  const current = JSON.parse(await readFile(join(bob.repo, wirePath), "utf8")) as MemoryRecord
  const sameTime = {
    ...current,
    revision: current.revision + 1,
    ancestry: ancestryOf(current),
    content: "A same-time schema revision replaces the old cache rule.",
  }
  await writeFile(join(bob.repo, wirePath), JSON.stringify(sameTime))
  await bob.git(["add", "--", wirePath])
  const before = await history(bob)
  expect((await memory(bob, ["import"])).imported).toBe(1)
  expect((await memory(bob, ["context", "same-time"])).memories).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: lesson.id })]),
  )
  expect((await record(bob)).revision).toBe(sameTime.revision)
  expect((await record(bob)).updatedAt).toBe(current.updatedAt)
  expect(await history(bob)).toEqual(before)
  await writeFile(
    join(bob.repo, wirePath),
    JSON.stringify({ ...sameTime, content: "Conflicting same revision must be quarantined." }),
  )
  await bob.git(["add", "--", wirePath])
  expect((await memory(bob, ["import"])).conflicts).toBe(1)
  expect((await record(bob)).content).toBe(sameTime.content)
  const retired = {
    ...sameTime,
    revision: sameTime.revision + 1,
    ancestry: ancestryOf(sameTime),
    state: "retired" as const,
  }
  await writeFile(join(bob.repo, wirePath), JSON.stringify(retired))
  await bob.git(["add", "--", wirePath])
  expect((await memory(bob, ["import"])).imported).toBe(1)
  await memory(bob, ["context", "schema"])
  expect((await record(bob)).state).toBe("retired")
  await writeFile(join(bob.repo, wirePath), JSON.stringify(published))
  await bob.git(["add", "--", wirePath])
  expect((await memory(bob, ["import"])).skipped as number).toBeGreaterThanOrEqual(1)
  await memory(bob, ["context", "schema"])
  expect((await record(bob)).state).toBe("retired")
  expect((await record(bob)).revision).toBe(retired.revision)
  await bob.git(["reset", "-q", "HEAD", "--", wirePath])
  await bob.git(["restore", "--", wirePath])
})

test("tracked malformed/private/credential/future inputs and executable/symlink/untracked files preserve valid facts", async () => {
  const directory = `docs/memories/invalid-origin`
  await mkdir(join(bob.repo, directory), { recursive: true })
  const cases = [
    { schema: 2 },
    { visibility: "private" },
    { content: "api_key=private-secret-value" },
    { files: ["../escape"] },
    { updatedAt: Date.now() + 120000 },
  ]
  for (const [index, patch] of cases.entries()) {
    const id = `invalid-${index}`
    const path = `${directory}/${id}.json`
    await writeFile(
      join(bob.repo, path),
      JSON.stringify({ ...published, id, origin: "invalid-origin", ...patch }),
    )
    await bob.git(["add", "--", path])
  }
  const untracked = `${directory}/untracked.json`
  await writeFile(
    join(bob.repo, untracked),
    JSON.stringify({ ...published, id: "untracked", origin: "invalid-origin" }),
  )
  const executable = `${directory}/executable.json`
  await writeFile(
    join(bob.repo, executable),
    JSON.stringify({ ...published, id: "executable", origin: "invalid-origin" }),
  )
  await chmod(join(bob.repo, executable), 0o755)
  await bob.git(["add", "--", executable])
  await bob.git(["update-index", "--chmod=+x", "--", executable])
  if (process.platform !== "win32") {
    const linked = `${directory}/linked.json`
    await symlink(join(bob.repo, wirePath), join(bob.repo, linked))
    await bob.git(["add", "--", linked])
  }
  const before = await history(bob)
  const result = await memory(bob, ["import"])
  expect(result.skipped as number).toBeGreaterThanOrEqual(7)
  expect((result.issues as string[]).length).toBeGreaterThan(0)
  expect((await memory(bob, ["list"])).total).toBe(1)
  expect((await record(bob)).state).toBe("retired")
  expect(await history(bob)).toEqual(before)
})

test("an actual Git merge conflict is not imported and leaves the last accepted lesson intact", async () => {
  const profile = await tmpRepo({ cloneOf: remote })
  profiles.push(profile)
  await memory(profile, ["share", "on"])
  expect((await memory(profile, ["import"])).imported).toBe(1)
  await memory(profile, ["context", "schema"])
  const accepted = await record(profile)
  const original = JSON.parse(await readFile(join(profile.repo, wirePath), "utf8")) as MemoryRecord
  await profile.git(["checkout", "-q", "-b", "conflicting-writer"])
  await writeFile(
    join(profile.repo, wirePath),
    JSON.stringify({
      ...original,
      revision: original.revision + 1,
      content: "Left writer cache rule.",
    }),
  )
  await profile.git(["add", "--", wirePath])
  await profile.git(["commit", "-qm", "Fixture left concurrent update"])
  await profile.git(["checkout", "-q", "main"])
  await writeFile(
    join(profile.repo, wirePath),
    JSON.stringify({
      ...original,
      revision: original.revision + 1,
      content: "Right writer cache rule.",
    }),
  )
  await profile.git(["add", "--", wirePath])
  await profile.git(["commit", "-qm", "Fixture right concurrent update"])
  const merge = Bun.spawn(["git", "merge", "--no-edit", "conflicting-writer"], {
    cwd: profile.repo,
    env: profile.env,
    stdout: "ignore",
    stderr: "ignore",
  })
  expect(await merge.exited).toBe(1)
  expect((await profile.git(["ls-files", "--unmerged", "--", wirePath])).split("\n")).toHaveLength(
    3,
  )
  const before = await history(profile)
  expect((await memory(profile, ["import"])).skipped as number).toBeGreaterThanOrEqual(3)
  expect((await record(profile)).revision).toBe(accepted.revision)
  expect((await record(profile)).content).toBe(accepted.content)
  expect(await history(profile)).toEqual(before)
  await profile.git(["merge", "--abort"])
})

test("temporary distribution install/refresh/uninstall preserve canonical facts and local consent", async () => {
  const before = await record(bob)
  const catalog = join(bob.home, ".qualitylayer/memory/catalog.sqlite")
  data(await bob.run(["install", "--refresh"], { cwd: bob.home }))
  const manifest = JSON.parse(
    await readFile(join(bob.home, ".qualitylayer/manifest.json"), "utf8"),
  ) as { memory: { path: string; sha256: string }; entries: { path: string }[] }
  expect(
    manifest.entries.some(
      (entry) => entry.path === catalog || entry.path.includes("memory/indexes"),
    ),
  ).toBe(false)
  expect(
    createHash("sha256")
      .update(await readFile(manifest.memory.path))
      .digest("hex"),
  ).toBe(manifest.memory.sha256)
  const installed = join(
    bob.home,
    ".qualitylayer/bin",
    process.platform === "win32" ? "qualitylayer.exe" : "qualitylayer",
  )
  const call = Bun.spawn([installed, "memory", "read", lesson.id, "--json"], {
    cwd: bob.repo,
    env: bob.env,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [text, error, code] = await Promise.all([
    new Response(call.stdout).text(),
    new Response(call.stderr).text(),
    call.exited,
  ])
  expect(code).toBe(0)
  expect(error).toBe("")
  expect(JSON.parse(text).state).toBe(before.state)
  const bytes = new Uint8Array(await Bun.file(BINARY).arrayBuffer())
  const signer = makeSigner()
  const asset = assetName()
  if (!asset) throw new Error("The installer fixture has no native release asset")
  const version = (await bob.run(["--version"])).stdout.trim()
  const sums = sumsOf({ [asset]: bytes }, version)
  const requests: string[] = []
  const updateServer = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      requests.push(path)
      if (path.endsWith("/SHA256SUMS")) return new Response(sums)
      if (path.endsWith("/SHA256SUMS.sig")) return new Response(signer.sign(sums))
      if (path === "/api/releases") return Response.json([])
      if (path.endsWith(`/${asset}`)) return new Response(bytes)
      return new Response("not found", { status: 404 })
    },
  })
  try {
    const base = `http://127.0.0.1:${updateServer.port}`
    const updated = data(
      await bob.run(["update", "--force", "--version", version], {
        cwd: bob.home,
        env: {
          QUALITYLAYER_RELEASE_BASE: base,
          QUALITYLAYER_RELEASE_API: `${base}/api/releases`,
          QUALITYLAYER_RELEASE_SIGNER: signer.publicKey,
        },
      }),
    )
    expect(updated.updated).toBe(true)
    expect(requests.some((path) => path.endsWith("/SHA256SUMS.sig"))).toBe(true)
    expect(requests.some((path) => path.endsWith(`/${asset}`))).toBe(true)
    expect((await record(bob)).revision).toBe(before.revision)
    expect((await record(bob)).content).toBe(before.content)
  } finally {
    updateServer.stop(true)
  }
  data(await bob.run(["install", "--refresh"], { cwd: bob.home }))
  data(await bob.run(["uninstall", "--keep-data"], { cwd: bob.home }))
  expect((await record(bob)).revision).toBe(before.revision)
  expect((await record(bob)).state).toBe(before.state)
  expect((await memory(bob, ["projects"])).items).toEqual(
    expect.arrayContaining([expect.objectContaining({ sharing: true })]),
  )
})
