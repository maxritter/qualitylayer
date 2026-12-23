import { afterEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { TURN_SNAPSHOT_FILE_MAX_BYTES, TURN_SNAPSHOTS_KEPT } from "../../src/core/home-caps.ts"
import type { RunEvent } from "../../src/core/run/contracts.ts"
import { runAgentHost } from "../../src/core/run/host.ts"
import {
  connectHost,
  createRun,
  processIdentity,
  readHost,
  readRun,
  removeCompletedRun,
  runDir,
  updateRun,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { parseDiffTree } from "../../src/core/run/turn-diff.ts"
import { type Call, stage } from "../../src/core/run/turn-index.ts"
import {
  readTurnSnapshots,
  recordTurnSnapshot,
  type TurnChanges,
  turnChanges,
  watchTurnSnapshots,
} from "../../src/core/run/turn-snapshots.ts"
import { realCtx } from "../../src/ctx.ts"
import { turnChangesResponse, turnChangesRunId } from "../../src/server/turn-changes.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

async function world() {
  const fixture = await tmpRepo()
  cleanups.push(fixture.cleanup)
  const home = fixture.env.QUALITYLAYER_HOME as string
  const lead = processIdentity(process.pid, "host")
  if (!lead) throw new Error("fixture identity missing")
  const made = createRun(home, {
    agent: "claude-code",
    cwd: fixture.repo,
    purpose: { kind: "terminal" },
    idempotencyKey: "turn-snapshots",
  })
  updateRun(home, made.id, 1, { status: "running", lead, host: lead, nativeSession: "native-1" })
  const write = (name: string, text: string) => {
    mkdirSync(join(fixture.repo, name, ".."), { recursive: true })
    writeFileSync(join(fixture.repo, name), text)
  }
  const mark = (sequence: number) => ({
    at: new Date(1_800_000_000_000 + sequence * 1000).toISOString(),
    generation: 1,
    sequence,
  })
  const event = (name: string, sequence: number, extra: Partial<RunEvent> = {}): RunEvent => ({
    generation: 1,
    sequence,
    at: new Date().toISOString(),
    nativeSession: "native-1",
    event: name,
    caller: lead,
    lead: true,
    ...extra,
  })
  const addEvent = (row: RunEvent) =>
    updateRun(home, made.id, 1, (current) => ({
      runEvents: [...(current.runEvents ?? []), row],
      eventSequence: row.sequence,
    }))
  const settleEvent = (sequence: number, patch: Partial<RunEvent>) =>
    updateRun(home, made.id, 1, (current) => ({
      runEvents: (current.runEvents ?? []).map((row) =>
        row.sequence === sequence ? { ...row, ...patch } : row,
      ),
    }))
  const run = () => readRun(home, made.id) as NonNullable<ReturnType<typeof readRun>>
  const snap = (sequence: number, options = {}) =>
    recordTurnSnapshot(home, made.id, fixture.repo, mark(sequence), options)
  /** The paths of a snapshot's tree, read the way the diff reads it: its own store, then the repository's. */
  const treeFiles = async (tree: string | null | undefined) => {
    const proc = Bun.spawn(["git", "ls-tree", "-r", "--name-only", tree as string], {
      cwd: fixture.repo,
      env: {
        ...fixture.env,
        GIT_OBJECT_DIRECTORY: join(runDir(home, made.id), "turn-objects"),
        GIT_ALTERNATE_OBJECT_DIRECTORIES: join(fixture.repo, ".git", "objects"),
      },
      stdout: "pipe",
      stderr: "pipe",
    })
    const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
    if (code !== 0) throw new Error("the snapshot's tree cannot be read")
    return out.trim().split("\n")
  }
  return {
    fixture,
    home,
    id: made.id,
    write,
    mark,
    event,
    addEvent,
    settleEvent,
    run,
    snap,
    treeFiles,
  }
}

/** The files a turn lists; a turn that was skipped lists none. */
const filesOf = (row: TurnChanges | undefined) => (row && "files" in row ? row.files : [])

async function until(check: () => boolean, ms = 8000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out waiting for a turn snapshot")
    await Bun.sleep(20)
  }
}

describe("changes per turn from consecutive worktree snapshots", () => {
  test("an edit, a commit, then a delete and a rename, each turn shows its own files", async () => {
    const w = await world()
    const { fixture, home, id } = w
    await w.snap(0)
    // Turn 1: edit a tracked file, add an untracked one.
    w.write("src/main.ts", "console.log(process.argv[2])\nconsole.log('two')\n")
    w.write("notes.md", "one\ntwo\nthree\n")
    const first = await w.snap(1)
    expect(first?.turn).toBe(1)
    expect(first?.tree).toMatch(/^[0-9a-f]{40,64}$/)
    // Turn 2: the commit moves HEAD but not one byte of the worktree.
    await fixture.git(["add", "-A"])
    await fixture.git(["commit", "--quiet", "-m", "work"])
    const second = await w.snap(2)
    expect(second?.tree).toBe(first?.tree as string)
    expect(second?.head).not.toBe(first?.head as string)
    // Turn 3: delete one file and rename another.
    unlinkSync(join(fixture.repo, "scripts", "build.ts"))
    await Bun.write(join(fixture.repo, "notes.txt"), readFileSync(join(fixture.repo, "notes.md")))
    unlinkSync(join(fixture.repo, "notes.md"))
    await w.snap(3)

    const turns = await turnChanges(home, id, fixture.repo, { limit: 10 })
    expect(turns.map((row) => row.turn)).toEqual([1, 2, 3])
    const byPath = (turn: number) =>
      new Map(filesOf(turns.find((row) => row.turn === turn)).map((file) => [file.path, file]))
    const one = byPath(1)
    expect(one.get("src/main.ts")).toMatchObject({ status: "modified", added: 1, removed: 0 })
    expect(one.get("notes.md")).toMatchObject({ status: "added", added: 3, removed: 0 })
    expect(filesOf(turns.find((row) => row.turn === 2))).toEqual([])
    const three = byPath(3)
    expect(three.get("scripts/build.ts")).toMatchObject({ status: "deleted", added: 0, removed: 1 })
    expect(three.get("notes.txt")).toMatchObject({
      status: "renamed",
      oldPath: "notes.md",
      added: 0,
      removed: 0,
    })
    const total = turns.find((row) => row.turn === 1)
    expect(total).toMatchObject({ added: 4, removed: 0 })
    expect(total?.since).toBe(w.mark(0).at)
  })

  test("the person's index, refs, stash, working tree and ignored files stay untouched", async () => {
    const w = await world()
    const { fixture } = w
    w.write(".gitignore", "build/\n")
    await fixture.git(["add", ".gitignore"])
    await fixture.git(["commit", "--quiet", "-m", "ignore"])
    w.write("src/main.ts", "changed\n")
    w.write("fresh.txt", "untracked\n")
    w.write("build/out.js", "ignored\n")
    const indexFile = join(fixture.repo, ".git", "index")
    const before = {
      index: readFileSync(indexFile),
      status: await fixture.git(["status", "--porcelain"]),
      refs: await fixture.git(["for-each-ref"]),
      stash: await fixture.git(["stash", "list"]),
      gitDir: readdirSync(join(fixture.repo, ".git")).sort(),
      files: readFileSync(join(fixture.repo, "src", "main.ts"), "utf8"),
    }
    const taken = await w.snap(1)
    expect(taken?.tree).toBeTruthy()
    expect(readFileSync(indexFile).equals(before.index)).toBe(true)
    expect(await fixture.git(["status", "--porcelain"])).toBe(before.status)
    expect(await fixture.git(["for-each-ref"])).toBe(before.refs)
    expect(await fixture.git(["stash", "list"])).toBe(before.stash)
    expect(readdirSync(join(fixture.repo, ".git")).sort()).toEqual(before.gitDir)
    expect(readFileSync(join(fixture.repo, "src", "main.ts"), "utf8")).toBe(before.files)
    expect(existsSync(join(fixture.repo, ".git", "index.lock"))).toBe(false)
    const listed = await w.treeFiles(taken?.tree)
    expect(listed).toContain("fresh.txt")
    expect(listed).not.toContain("build/out.js")
  })

  test("a snapshot taken after an unrelated change to the repository still lists only the new work", async () => {
    const w = await world()
    await w.snap(0)
    w.write("one.txt", "1\n")
    await w.snap(1)
    w.write("two.txt", "2\n")
    await w.snap(2)
    const turns = await turnChanges(w.home, w.id, w.fixture.repo, { turn: 2 })
    expect(turns).toHaveLength(1)
    expect(filesOf(turns[0]).map((file) => file.path)).toEqual(["two.txt"])
  })

  test("only the newest snapshots are kept and the turn numbers keep counting", async () => {
    const w = await world()
    for (let sequence = 1; sequence <= 5; sequence++) await w.snap(sequence, { kept: 3 })
    const kept = readTurnSnapshots(w.home, w.id)
    expect(kept.map((row) => row.turn)).toEqual([2, 3, 4])
    expect(TURN_SNAPSHOTS_KEPT).toBeGreaterThanOrEqual(50)
    // The oldest kept snapshot has no earlier one to compare with: nothing is shown for it.
    const turns = await turnChanges(w.home, w.id, w.fixture.repo, { limit: 10 })
    expect(turns.map((row) => row.turn)).toEqual([3, 4])
  })

  test("a folder that is not a repository, and a repository without a commit, record nothing", async () => {
    const w = await world()
    const plain = mkdtempSync(join(tmpdir(), "ql-turn-plain-"))
    cleanups.push(() => rmSync(plain, { recursive: true, force: true }))
    writeFileSync(join(plain, "a.txt"), "a\n")
    expect(await recordTurnSnapshot(w.home, w.id, plain, w.mark(1))).toBeNull()
    const unborn = mkdtempSync(join(tmpdir(), "ql-turn-unborn-"))
    cleanups.push(() => rmSync(unborn, { recursive: true, force: true }))
    await w.fixture.git(["init", "--quiet", "--initial-branch=main"], unborn)
    writeFileSync(join(unborn, "a.txt"), "a\n")
    expect(await recordTurnSnapshot(w.home, w.id, unborn, w.mark(2))).toBeNull()
    expect(readTurnSnapshots(w.home, w.id)).toEqual([])
    expect(await turnChanges(w.home, w.id, plain, {})).toEqual([])
  })

  test("a pruned object shows nothing for its turn", async () => {
    const w = await world()
    await w.snap(0)
    w.write("one.txt", "1\n")
    await w.snap(1)
    w.write("two.txt", "2\n")
    const last = await w.snap(2)
    const tree = last?.tree as string
    unlinkSync(join(runDir(w.home, w.id), "turn-objects", tree.slice(0, 2), tree.slice(2)))
    const turns = await turnChanges(w.home, w.id, w.fixture.repo, { limit: 10 })
    expect(turns.map((row) => row.turn)).toEqual([1])
  })

  test("past the time cap the turn is recorded as skipped, with its reason, and leaves no lock", async () => {
    const w = await world()
    const { fixture } = w
    w.write("one.txt", "1\n")
    const indexFile = join(fixture.repo, ".git", "index")
    const before = readFileSync(indexFile)
    const slow = await w.snap(1, { timeoutMs: 1 })
    expect(slow).toMatchObject({ tree: null, skipped: "timeout" })
    expect(readFileSync(indexFile).equals(before)).toBe(true)
    const locks = readdirSync(join(w.home, "runs", w.id)).filter((name) => name.endsWith(".lock"))
    expect(locks).toEqual([])
    const next = await w.snap(2)
    expect(next?.tree).toBeTruthy()
    const turns = await turnChanges(w.home, w.id, fixture.repo, { limit: 10 })
    expect(turns).toEqual([{ turn: 1, at: w.mark(2).at, since: w.mark(1).at, skipped: "timeout" }])
  })

  test("a worktree with too many files is skipped before any file is read", async () => {
    const w = await world()
    for (let index = 0; index < 5; index++) w.write(`many/${index}.txt`, `${index}\n`)
    const result = await w.snap(1, { maxFiles: 3 })
    expect(result).toMatchObject({ tree: null, skipped: "too-large" })
  })

  test("the changes route answers one turn or the newest turns", async () => {
    const w = await world()
    await w.snap(0)
    w.write("a.txt", "a\n")
    await w.snap(1)
    w.write("b.txt", "b\n")
    await w.snap(2)
    const ctx = realCtx({ env: w.fixture.env, cwd: w.fixture.repo })
    expect(turnChangesRunId(`/api/agent-runs/${w.id}/changes`)).toBe(w.id)
    expect(turnChangesRunId(`/api/agent-runs/${w.id}/conversation`)).toBeUndefined()
    const all = await turnChangesResponse(
      ctx,
      new Request(`http://x/api/agent-runs/${w.id}/changes`),
      w.id,
    )
    const body = (await all.json()) as { turns: { turn: number }[] }
    expect(body.turns.map((row) => row.turn)).toEqual([1, 2])
    const one = await turnChangesResponse(
      ctx,
      new Request(`http://x/api/agent-runs/${w.id}/changes?turn=2`),
      w.id,
    )
    const single = (await one.json()) as { turns: { turn: number; files: { path: string }[] }[] }
    expect(single.turns.map((row) => row.files.map((file) => file.path))).toEqual([["b.txt"]])
    const missing = await turnChangesResponse(ctx, new Request("http://x/changes"), "0".repeat(32))
    expect(missing.status).toBe(404)
  })
})

describe("the diff between two trees", () => {
  test("added, removed, binary and renamed files are read from one raw and numstat listing", () => {
    const raw = [
      ":100644 100644 aaa bbb M\0b.bin\0",
      ":100644 000000 ccc 000 D\0gone.txt\0",
      ":100644 100644 ddd eee R070\0a.txt\0moved.txt\0",
      ":000000 100644 000 fff A\0new file.txt\0",
    ].join("")
    const numstat = [
      "-\t-\tb.bin\0",
      "0\t1\tgone.txt\0",
      "1\t0\t\0a.txt\0moved.txt\0",
      "2\t0\tnew file.txt\0",
    ].join("")
    expect(parseDiffTree(raw + numstat)).toEqual([
      { path: "b.bin", status: "modified", added: null, removed: null },
      { path: "gone.txt", status: "deleted", added: 0, removed: 1 },
      { path: "moved.txt", oldPath: "a.txt", status: "renamed", added: 1, removed: 0 },
      { path: "new file.txt", status: "added", added: 2, removed: 0 },
    ])
  })
})

describe("the watcher records the worktree where a run's turn end is recorded", () => {
  test("a baseline at start, then one snapshot per accepted or interrupted lead Stop", async () => {
    const w = await world()
    const watching = watchTurnSnapshots({
      home: w.home,
      id: w.id,
      generation: 1,
      debounceMs: 20,
    })
    cleanups.push(() => watching.dispose())
    await until(() => readTurnSnapshots(w.home, w.id).length === 1)
    expect(readTurnSnapshots(w.home, w.id)[0]).toMatchObject({ turn: 0, sequence: 0 })

    // A hook's Stop is written pending, and only the decision turns it into a turn end.
    w.write("one.txt", "1\n")
    w.addEvent(w.event("UserPromptSubmit", 1))
    w.addEvent(w.event("Stop", 2, { accepted: false }))
    await Bun.sleep(300)
    expect(readTurnSnapshots(w.home, w.id)).toHaveLength(1)
    w.settleEvent(2, { accepted: true })
    await until(() => readTurnSnapshots(w.home, w.id).length === 2)
    const second = readTurnSnapshots(w.home, w.id)[1]
    expect(second).toMatchObject({ turn: 1, sequence: 2, generation: 1 })
    expect(second?.at).toBe(w.run().runEvents?.[1]?.at as string)

    // The record fallback writes the Stop already accepted.
    w.write("two.txt", "2\n")
    w.addEvent(w.event("UserPromptSubmit", 3))
    w.addEvent(w.event("Stop", 4, { accepted: true }))
    await until(() => readTurnSnapshots(w.home, w.id).length === 3)

    // A turn the person interrupted ended too; a Stop that QualityLayer blocked did not.
    w.write("three.txt", "3\n")
    w.addEvent(w.event("Stop", 5, { accepted: false }))
    await Bun.sleep(300)
    expect(readTurnSnapshots(w.home, w.id)).toHaveLength(3)
    w.settleEvent(5, { interrupted: true })
    await until(() => readTurnSnapshots(w.home, w.id).length === 4)

    const turns = await turnChanges(w.home, w.id, w.fixture.repo, { limit: 10 })
    expect(turns.map((row) => filesOf(row).map((file) => file.path))).toEqual([
      ["one.txt"],
      ["two.txt"],
      ["three.txt"],
    ])
  })

  test("an existing snapshot list is not given a second baseline, and a disposed watcher stays silent", async () => {
    const w = await world()
    await w.snap(0)
    const watching = watchTurnSnapshots({ home: w.home, id: w.id, generation: 1, debounceMs: 20 })
    await Bun.sleep(200)
    expect(readTurnSnapshots(w.home, w.id)).toHaveLength(1)
    watching.dispose()
    w.addEvent(w.event("Stop", 1, { accepted: true }))
    await Bun.sleep(300)
    expect(readTurnSnapshots(w.home, w.id)).toHaveLength(1)
  })
})

describe("the index it works in", () => {
  test("a person's split index is copied and read like any other", async () => {
    const w = await world()
    await w.fixture.git(["config", "core.splitIndex", "true"])
    await w.fixture.git(["update-index", "--split-index"])
    w.write("one.txt", "1\n")
    const taken = await w.snap(1)
    expect(taken?.tree).toMatch(/^[0-9a-f]{40,64}$/)
    const listed = await w.treeFiles(taken?.tree)
    expect(listed).toContain("one.txt")
  })

  test("an index that git cannot read is replaced by one seeded from HEAD", async () => {
    const w = await world()
    await w.snap(1)
    const index = join(w.home, "runs", w.id, "turn-index")
    writeFileSync(index, "not an index")
    w.write("after.txt", "x\n")
    const taken = await w.snap(2)
    const listed = await w.treeFiles(taken?.tree)
    expect(listed).toContain("after.txt")
  })

  test("the second snapshot reuses its own index and sees a later edit and a later delete", async () => {
    const w = await world()
    const first = await w.snap(1)
    const index = join(w.home, "runs", w.id, "turn-index")
    expect(existsSync(index)).toBe(true)
    w.write("late.txt", "x\n")
    unlinkSync(join(w.fixture.repo, "README.md"))
    const second = await w.snap(2)
    expect(second?.tree).not.toBe(first?.tree as string)
    const listed = await w.treeFiles(second?.tree)
    expect(listed).toContain("late.txt")
    expect(listed).not.toContain("README.md")
  })
})

/** Every entry under `root` with its type, size, modification time and content, so any write shows. */
function fingerprint(root: string): string[] {
  return readdirSync(root, { recursive: true })
    .map(String)
    .sort()
    .map((name) => {
      const stat = lstatSync(join(root, name))
      const body = stat.isFile()
        ? createHash("sha256")
            .update(readFileSync(join(root, name)))
            .digest("hex")
        : ""
      return `${name} ${stat.isDirectory() ? "dir" : "file"} ${stat.size} ${stat.mtimeMs} ${body}`
    })
}

const bytesIn = (root: string) =>
  readdirSync(root, { recursive: true }).reduce<number>(
    (sum, name) => sum + lstatSync(join(root, String(name))).size,
    0,
  )

const largeFile = (fill: string) => Buffer.alloc(TURN_SNAPSHOT_FILE_MAX_BYTES + 1, fill)

/** Later than any earlier write, so a file whose size did not change still shows a new time. */
const later = (path: string, seconds: number) => {
  const time = new Date(Date.now() + seconds * 1000)
  utimesSync(path, time, time)
}

describe("the person's repository and the run's own object store", () => {
  test("snapshots and their diffs write nothing into the person's .git, not even a modification time", async () => {
    const w = await world()
    const { fixture } = w
    const gitDir = join(fixture.repo, ".git")
    const readme = readFileSync(join(fixture.repo, "README.md"), "utf8")
    const before = fingerprint(gitDir)
    expect(before.filter((row) => row.startsWith("objects/")).length).toBeGreaterThan(3)
    await w.snap(0)
    w.write("src/main.ts", "console.log('edited')\n")
    w.write("notes.md", "one\ntwo\n")
    // A file whose content is already an object of the repository: git would only refresh that object.
    w.write("copy-of-readme.md", readme)
    await w.snap(1)
    unlinkSync(join(fixture.repo, "scripts", "build.ts"))
    w.write("notes.md", "one\ntwo\nthree\n")
    await w.snap(2)
    const turns = await turnChanges(w.home, w.id, fixture.repo, { limit: 10 })
    expect(turns.map((row) => filesOf(row).length)).toEqual([3, 2])
    expect(fingerprint(gitDir)).toEqual(before)
    const own = join(runDir(w.home, w.id), "turn-objects")
    expect(readdirSync(own, { recursive: true }).length).toBeGreaterThan(3)
  })

  test("a linked worktree reads its repository's objects and still writes nothing there", async () => {
    const w = await world()
    const linked = join(mkdtempSync(join(tmpdir(), "ql-turn-linked-")), "wt")
    cleanups.push(() => rmSync(join(linked, ".."), { recursive: true, force: true }))
    await w.fixture.git(["worktree", "add", "--quiet", "-b", "linked", linked])
    const gitDir = join(w.fixture.repo, ".git")
    const before = fingerprint(gitDir)
    const snap = (sequence: number) =>
      recordTurnSnapshot(w.home, w.id, linked, w.mark(sequence), {})
    await snap(0)
    writeFileSync(join(linked, "linked.txt"), "from the worktree\n")
    writeFileSync(join(linked, "README.md"), "changed in the worktree\n")
    await snap(1)
    const turns = await turnChanges(w.home, w.id, linked, { limit: 5 })
    expect(filesOf(turns[0]).map((file) => file.path)).toEqual(["README.md", "linked.txt"])
    expect(fingerprint(gitDir)).toEqual(before)
  })

  test("a file over the size cap is not copied: it shows as changed with no line counts", async () => {
    const w = await world()
    const { fixture } = w
    const model = join(fixture.repo, "data", "model.bin")
    mkdirSync(join(fixture.repo, "data"), { recursive: true })
    writeFileSync(model, largeFile("a"))
    await fixture.git(["add", "-A"])
    await fixture.git(["commit", "--quiet", "-m", "model"])
    const before = fingerprint(join(fixture.repo, ".git"))
    await w.snap(0)

    // Turn 1: the tracked large file changes (its size does not), a large one appears, a small one changes.
    writeFileSync(model, largeFile("b"))
    later(model, 10)
    writeFileSync(join(fixture.repo, "data", "fresh.bin"), largeFile("c"))
    w.write("small.txt", "one\ntwo\n")
    await w.snap(1)
    // Turn 2: the new one goes, the other only gets a new time.
    unlinkSync(join(fixture.repo, "data", "fresh.bin"))
    later(model, 20)
    await w.snap(2)
    // Turn 3: nothing changes at all.
    await w.snap(3)
    // Turn 4: the large file shrinks under the cap and becomes an ordinary tracked file.
    w.write("data/model.bin", "small now\n")
    await w.snap(4)

    const turns = await turnChanges(w.home, w.id, fixture.repo, { limit: 10 })
    const byTurn = (turn: number) => filesOf(turns.find((row) => row.turn === turn))
    expect(byTurn(1)).toEqual([
      { path: "small.txt", status: "added", added: 2, removed: 0 },
      { path: "data/fresh.bin", status: "added", added: null, removed: null, large: true },
      { path: "data/model.bin", status: "modified", added: null, removed: null, large: true },
    ])
    expect(turns.find((row) => row.turn === 1)).toMatchObject({ added: 2, removed: 0, more: 0 })
    expect(byTurn(2)).toEqual([
      { path: "data/fresh.bin", status: "deleted", added: null, removed: null, large: true },
      { path: "data/model.bin", status: "modified", added: null, removed: null, large: true },
    ])
    expect(byTurn(3)).toEqual([])
    expect(byTurn(4)).toEqual([
      { path: "data/model.bin", status: "modified", added: null, removed: null, large: true },
    ])

    // Neither version of a large file is an object anywhere, and the person's .git is as it was.
    const own = join(runDir(w.home, w.id), "turn-objects")
    for (const fill of ["a", "b", "c"]) {
      const probe = join(fixture.root, `probe-${fill}`)
      writeFileSync(probe, largeFile(fill))
      const id = (await fixture.git(["hash-object", probe])).trim()
      expect(existsSync(join(own, id.slice(0, 2), id.slice(2)))).toBe(false)
      if (fill !== "a") {
        expect(existsSync(join(fixture.repo, ".git", "objects", id.slice(0, 2), id.slice(2)))).toBe(
          false,
        )
      }
    }
    expect(bytesIn(own)).toBeLessThan(TURN_SNAPSHOT_FILE_MAX_BYTES)
    expect(fingerprint(join(fixture.repo, ".git"))).toEqual(before)
    const kept = readTurnSnapshots(w.home, w.id)
    expect(kept[1]?.large?.map((file) => file.path)).toEqual(["data/fresh.bin", "data/model.bin"])
    expect(kept[1]?.large?.[0]).toMatchObject({ size: TURN_SNAPSHOT_FILE_MAX_BYTES + 1 })
  })

  test("a run whose object store is past its byte cap stops taking snapshots and says why", async () => {
    const w = await world()
    const own = join(runDir(w.home, w.id), "turn-objects")
    w.write("one.txt", "1\n")
    const first = await w.snap(1, { storeMaxBytes: 1 })
    expect(first?.tree).toBeTruthy()
    const stored = fingerprint(own)
    expect(stored.length).toBeGreaterThan(0)
    w.write("two.txt", "2\n")
    expect(await w.snap(2, { storeMaxBytes: 1 })).toMatchObject({
      tree: null,
      skipped: "too-large",
    })
    expect(await w.snap(3, { storeMaxBytes: 1 })).toMatchObject({
      tree: null,
      skipped: "too-large",
    })
    expect(fingerprint(own)).toEqual(stored)
    const turns = await turnChanges(w.home, w.id, w.fixture.repo, { limit: 10 })
    expect(turns).toEqual([
      { turn: 1, at: w.mark(2).at, since: w.mark(1).at, skipped: "too-large" },
      { turn: 2, at: w.mark(3).at, since: w.mark(2).at, skipped: "too-large" },
    ])
  })

  test("the object store goes with the run folder", async () => {
    const w = await world()
    const made = createRun(w.home, {
      agent: "claude-code",
      cwd: w.fixture.repo,
      purpose: { kind: "terminal" },
      idempotencyKey: "turn-store-removal",
    })
    updateRun(w.home, made.id, made.generation, { status: "stopped" })
    await recordTurnSnapshot(w.home, made.id, w.fixture.repo, w.mark(1))
    const own = join(runDir(w.home, made.id), "turn-objects")
    expect(existsSync(own)).toBe(true)
    expect(removeCompletedRun(w.home, made.id, made.generation)).toBe(true)
    expect(existsSync(own)).toBe(false)
    expect(existsSync(runDir(w.home, made.id))).toBe(false)
  })
})

describe("the run host", () => {
  test.skipIf(process.platform === "win32")(
    "starts the watch with the session and ends it with the session",
    async () => {
      const w = await world()
      const agent = fakeExecutable(
        w.fixture.root,
        "snapshot-native",
        `process.stdin.setRawMode(true);process.stdin.resume();
process.stdin.on("data",b=>{if(b.includes(3))process.exit(0)});
process.stdout.write("Ready\\r\\n");
`,
      )
      const run = createRun(w.home, {
        agent: "codex",
        cwd: w.fixture.repo,
        purpose: { kind: "terminal" },
        idempotencyKey: "snapshot-host",
      })
      writeLaunch(w.home, run.id, {
        argv: [agent],
        cwd: w.fixture.repo,
        env: w.fixture.env,
        cols: 40,
        rows: 10,
        colors: { fg: 0, bg: 0xffffff, cursor: 0 },
      })
      const running = runAgentHost(w.home, run.id)
      try {
        await until(() => readRun(w.home, run.id)?.status === "running")
        await until(() => readTurnSnapshots(w.home, run.id).length === 1)
        const lead = readHost(w.home, run.id)?.lead
        if (!lead) throw new Error("No owned lead")
        w.write("agent-work.txt", "work\n")
        updateRun(w.home, run.id, run.generation, {
          nativeSession: "host-native",
          runEvents: [
            {
              generation: run.generation,
              sequence: 1,
              at: new Date().toISOString(),
              nativeSession: "host-native",
              event: "Stop",
              caller: lead,
              lead: true,
              accepted: true,
            },
          ],
          eventSequence: 1,
        })
        await until(() => readTurnSnapshots(w.home, run.id).length === 2)
        const turns = await turnChanges(w.home, run.id, w.fixture.repo, { limit: 5 })
        expect(turns.map((row) => filesOf(row).map((file) => file.path))).toEqual([
          ["agent-work.txt"],
        ])
      } finally {
        const stop = await connectHost(w.home, run.id)
        stop.send({ type: "control", action: "stop", generation: run.generation })
        await running
        stop.close()
      }
    },
  )
})

describe("a file over the size cap that git ignores, and a file that vanishes while it is read", () => {
  test("a tracked large file under an ignored folder is recorded by size, and the snapshot is taken", async () => {
    const w = await world()
    const { fixture } = w
    writeFileSync(join(fixture.repo, ".gitignore"), "docs/video/public/\n")
    mkdirSync(join(fixture.repo, "docs/video/public/audio"), { recursive: true })
    const music = join(fixture.repo, "docs/video/public/audio/overview-music.mp3")
    writeFileSync(music, largeFile("m"))
    await fixture.git(["add", ".gitignore"])
    await fixture.git(["add", "-f", "docs/video/public/audio/overview-music.mp3"])
    await fixture.git(["commit", "--quiet", "-m", "music"])
    const first = await w.snap(0)
    expect(first?.skipped).toBeUndefined()
    expect(first?.tree).toMatch(/^[0-9a-f]{40,64}$/)
    expect(first?.large?.map((file) => file.path)).toEqual([
      "docs/video/public/audio/overview-music.mp3",
    ])
    // Later turns keep working with it in place, and its change is seen by size and time.
    w.write("src/main.ts", "console.log('next')\n")
    const second = await w.snap(1)
    expect(second?.skipped).toBeUndefined()
    expect(await w.treeFiles(second?.tree)).not.toContain(
      "docs/video/public/audio/overview-music.mp3",
    )
    expect(await w.treeFiles(second?.tree)).toContain("src/main.ts")
  })

  test("an `add -A` that stops on a file that vanished is asked once more, and no more than once", async () => {
    const calls: string[][] = []
    const answers = [
      { code: 128, stdout: "" },
      { code: 0, stdout: "" },
    ]
    const call: Call = async (args) => {
      calls.push(args)
      return answers.shift() ?? { code: 128, stdout: "" }
    }
    await stage(call, "/index", [])
    expect(calls).toEqual([
      ["add", "-A"],
      ["add", "-A"],
    ])
    calls.length = 0
    answers.push({ code: 128, stdout: "" }, { code: 128, stdout: "" })
    await expect(stage(call, "/index", [])).rejects.toThrow()
    expect(calls).toHaveLength(2)
  })

  test("a path git ignores is left out of the excludes, one it does not is named", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ql-stage-"))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const calls: string[][] = []
    const call: Call = async (args, use) => {
      calls.push(args)
      if (args[0] === "check-ignore") {
        expect(use?.input).toBe("a.bin\0b.bin")
        return { code: 0, stdout: "a.bin\0" }
      }
      return { code: 0, stdout: "" }
    }
    const index = join(dir, "index")
    await stage(call, index, ["a.bin", "b.bin"])
    expect(readFileSync(`${index}.paths`, "utf8")).toBe(":(exclude,literal)b.bin\0")
    calls.length = 0
    const allIgnored: Call = async (args) => {
      calls.push(args)
      return args[0] === "check-ignore"
        ? { code: 0, stdout: "a.bin\0b.bin\0" }
        : { code: 0, stdout: "" }
    }
    await stage(allIgnored, index, ["a.bin", "b.bin"])
    expect(calls.at(-1)).toEqual(["add", "-A"])
  })
})
