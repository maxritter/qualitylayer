// Which files each session edited, as its hook saw them: a slice commit asks which of its files a
// session building another task changed after their latest commit.

import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  editedPaths,
  foreignEdits,
  foreignLooseEdits,
  matchingForeignEdits,
  otherTasksOnly,
  ownEdits,
  recordEdits,
  shellPatchedPaths,
} from "../../src/core/git/session-edits.ts"
import { codeDiff } from "../../src/core/verification.ts"
import { memCtx } from "../helpers/memCtx.ts"

const REPO = { id: "repo-1", root: "/repo" }

test.each(["future", "numeric-string", "nonfinite", "empty-owner", "blank-owner"])(
  "invalid digestless foreign claim cannot hide an unfinished own edit: %s",
  async (kind) => {
    const mem = memCtx({ gitRun: () => ({ code: 0, stdout: "0", stderr: "" }) })
    const path = "src/own.ts"
    await mem.fs.writeFile(`/repo/${path}`, "unfinished own work")
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "ours",
      task: "own-task",
      cwd: "/repo",
      paths: [path],
    })
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "foreign",
      task: "other-task",
      cwd: "/repo",
      paths: [path],
    })
    const now = mem.ctx.clock.now()
    const timestamp =
      kind === "future"
        ? now + 86_400_000
        : kind === "numeric-string"
          ? String(now)
          : kind === "nonfinite"
            ? null
            : now
    const task = kind === "empty-owner" ? "" : kind === "blank-owner" ? "   " : "other-task"
    await mem.fs.writeFile(
      foreignReceipt(mem),
      // 1e400 is valid JSON whose numeric value is nonfinite after parsing.
      JSON.stringify({ task, files: { [path]: timestamp } }).replace(":null", ":1e400"),
    )
    expect(await ownEdits(mem.ctx, REPO, "own-task")).toContain(path)
    expect(await foreignEdits(mem.ctx, REPO, "own-task", [path])).toEqual({})
    expect(await foreignLooseEdits(mem.ctx, REPO, "own-task", [path])).toEqual([])
    expect(await foreignLooseEdits(mem.ctx, REPO, "own-task", [path], { lasting: true })).toEqual(
      [],
    )
  },
)

test.each(["future", "numeric-string", "nonfinite"])(
  "a valid foreign claim cannot override invalid own observation: %s",
  async (kind) => {
    const mem = memCtx({ gitRun: () => ({ code: 0, stdout: "0", stderr: "" }) })
    const path = "src/own.ts"
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "ours",
      task: "own-task",
      cwd: "/repo",
      paths: [path],
    })
    await mem.clock.sleep(1000)
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "foreign",
      task: "other-task",
      cwd: "/repo",
      paths: [path],
    })
    const own = [...mem.fs.files.keys()].find((file) => file.endsWith("/ours.json")) as string
    const now = mem.ctx.clock.now()
    const timestamp =
      kind === "future" ? now + 86_400_000 : kind === "numeric-string" ? String(now) : null
    await mem.fs.writeFile(
      own,
      JSON.stringify({ task: "own-task", files: { [path]: timestamp } }).replace(":null", ":1e400"),
    )
    expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", [path])).toEqual({})
    expect(await foreignLooseEdits(mem.ctx, REPO, "own-task", [path])).toEqual([])
  },
)

test("valid digestless deletion and oversized claims retain expiry and standing ownAt protection", async () => {
  const mem = memCtx({ gitRun: () => ({ code: 0, stdout: "0", stderr: "" }) })
  const paths = ["src/deleted.ts", "src/oversized.ts"]
  await mem.fs.writeFile("/repo/src/oversized.ts", "x".repeat(1024 * 1024 + 1))
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "foreign",
    task: "other-task",
    cwd: "/repo",
    paths: paths,
  })
  const at = mem.ctx.clock.now()
  expect(await foreignLooseEdits(mem.ctx, REPO, "own-task", paths)).toEqual(paths)
  expect(
    await foreignLooseEdits(mem.ctx, REPO, "own-task", paths, {
      ownAt: new Map(paths.map((path) => [path, at])),
    }),
  ).toEqual([])
  await mem.clock.sleep(3 * 24 * 3_600_000)
  expect(await foreignLooseEdits(mem.ctx, REPO, "own-task", paths)).toEqual([])
  expect(await foreignLooseEdits(mem.ctx, REPO, "own-task", paths, { lasting: true })).toEqual(
    paths,
  )
})

test("same-time foreign owners are ambiguous until a later observation establishes an owner", async () => {
  const mem = memCtx({ gitRun: () => ({ code: 0, stdout: "0", stderr: "" }) })
  const path = "src/deleted.ts"
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "foreign",
    task: "other-task",
    cwd: "/repo",
    paths: [path],
  })
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "another",
    task: "another-task",
    cwd: "/repo",
    paths: [path],
  })
  expect(await foreignLooseEdits(mem.ctx, REPO, "own-task", [path])).toEqual([])
  await mem.clock.sleep(1000)
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "foreign",
    task: "other-task",
    cwd: "/repo",
    paths: [path],
  })
  expect(await foreignLooseEdits(mem.ctx, REPO, "own-task", [path])).toEqual([path])
})

test.each([
  ["tee 'src/a;b.ts'; tee src/next.ts", ["src/a;b.ts", "src/next.ts"]],
  ['tee "src/a|b.ts" && tee src/next.ts', ["src/a|b.ts", "src/next.ts"]],
  ["tee src/a\\;b.ts", ["src/a;b.ts"]],
  ['tee src/"a b".ts', ["src/a b.ts"]],
  ["tee '' src/app.ts", ["src/app.ts"]],
  ["tee src/continued\\\n.ts", ["src/continued.ts"]],
  ["tee src/double.ts >> src/redirect.ts", ["src/redirect.ts", "src/double.ts"]],
  ["cd src; sh -c 'tee nested.ts'; tee after.ts", ["src/nested.ts", "src/after.ts"]],
])("shell write paths retain quoted boundaries: %s", (command, paths) => {
  expect(shellPatchedPaths("Bash", { command })).toEqual(paths as string[])
})

function foreignReceipt(mem: ReturnType<typeof memCtx>): string {
  const path = [...mem.fs.files.keys()].find((key) => key.endsWith("/foreign.json"))
  if (path === undefined) throw new Error("Missing foreign-session fixture receipt")
  return path
}

describe("content-witness byte accounting", () => {
  const limit = 1024 * 1024
  const payload = new Uint8Array(limit)
  const digest = createHash("sha256").update(payload).digest("hex")
  const paths = Array.from({ length: 8 }, (_, index) => `src/growing-${index}.ts`)

  function growingReads(mem: ReturnType<typeof memCtx>, fail: boolean) {
    const read = mem.ctx.fs.readRegularFile
    const stat = mem.ctx.fs.stat
    if (!read || !stat) throw new Error("Missing bounded-read fixture adapters")
    let charged = 0
    let attempts = 0
    mem.ctx.fs.stat = (path) =>
      path.startsWith("/repo/src/growing-") ? Promise.resolve({ size: 0, mtimeMs: 0 }) : stat(path)
    mem.ctx.fs.readRegularFile = async (path, cap) => {
      if (!path.startsWith("/repo/src/growing-")) return read(path, cap)
      attempts++
      if (fail || payload.length > cap) {
        charged += cap
        throw new Error("synthetic bounded read refusal")
      }
      charged += payload.length
      return payload
    }
    return { charged: () => charged, attempts: () => attempts }
  }

  test.each([false, true])(
    "recording charges actual growth or failed attempt capacity (failure=%s)",
    async (fail) => {
      const mem = memCtx()
      const reads = growingReads(mem, fail)
      expect(
        await recordEdits(mem.ctx, {
          repo: REPO,
          key: "foreign",
          task: "other-task",
          cwd: "/repo",
          paths: paths,
        }),
      ).toEqual(paths)
      expect(reads.attempts()).toBeGreaterThan(0)
      expect(reads.charged()).toBeLessThanOrEqual(4 * limit)
      const receipt = foreignReceipt(mem)
      const saved = JSON.parse(await mem.fs.readFile(receipt))
      expect(Object.keys(saved.files)).toEqual(paths)
      expect(Object.keys(saved.contents ?? {})).toHaveLength(fail ? 0 : 4)
    },
  )

  test.each([false, true])(
    "foreign matching charges actual growth or failed attempt capacity (failure=%s)",
    async (fail) => {
      const mem = memCtx({ gitRun: () => ({ code: 0, stdout: "0", stderr: "" }) })
      await recordEdits(mem.ctx, {
        repo: REPO,
        key: "foreign",
        task: "other-task",
        cwd: "/repo",
        paths: ["src/seed.ts"],
      })
      const receipt = foreignReceipt(mem)
      await mem.fs.writeFile(
        receipt,
        JSON.stringify({
          task: "other-task",
          files: Object.fromEntries(paths.map((path) => [path, mem.ctx.clock.now()])),
          contents: Object.fromEntries(paths.map((path) => [path, digest])),
        }),
      )
      const metadataBytes = Buffer.byteLength(await mem.fs.readFile(receipt))
      const reads = growingReads(mem, fail)
      const found = await matchingForeignEdits(mem.ctx, REPO, "own-task", paths)
      expect(reads.attempts()).toBeGreaterThan(0)
      expect(reads.charged() + metadataBytes).toBeLessThanOrEqual(4 * limit)
      expect(Object.keys(found)).toHaveLength(fail ? 0 : 3)
    },
  )
})

test("prototype-named paths retain their own content witnesses", async () => {
  const mem = memCtx({ gitRun: () => ({ code: 0, stdout: "0", stderr: "" }) })
  const paths = ["constructor", "toString", "__proto__"]
  await mem.fs.writeFile("/repo/unrelated.ts", "another session's file")
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "unrelated",
    task: "unrelated-task",
    cwd: "/repo",
    paths: ["unrelated.ts"],
  })
  for (const path of paths) await mem.fs.writeFile(`/repo/${path}`, `foreign ${path}`)
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "foreign",
    task: "other-task",
    cwd: "/repo",
    paths: paths,
  })
  const receipt = foreignReceipt(mem)
  const saved = JSON.parse(await mem.fs.readFile(receipt))
  for (const path of paths) {
    expect(Object.hasOwn(saved.files, path)).toBe(true)
    expect(Object.hasOwn(saved.contents, path)).toBe(true)
  }
  const found = await matchingForeignEdits(mem.ctx, REPO, "own-task", paths)
  for (const path of paths) {
    expect(Object.hasOwn(found, path)).toBe(true)
    expect(found[path]?.task).toBe("other-task")
  }
})

test("foreign attribution requires exact recent bytes and a strictly newer foreign observation", async () => {
  const mem = memCtx({
    gitRun: (args) =>
      args[0] === "log"
        ? { code: 0, stdout: "0", stderr: "" }
        : args[0] === "cat-file"
          ? { code: 0, stdout: args[1] === "-s" ? "20" : "own committed source", stderr: "" }
          : undefined,
  })
  const path = "/repo/src/shared.ts"
  await mem.fs.writeFile(path, "own committed source")
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "own",
    task: "own-task",
    cwd: "/repo",
    paths: [path],
  })
  await mem.clock.sleep(1000)
  await mem.fs.writeFile(path, "foreign unfinished source")
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "foreign",
    task: "other-task",
    cwd: "/repo",
    paths: [path],
  })
  expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", ["src/shared.ts"])).toMatchObject({
    "src/shared.ts": { task: "other-task", digest: expect.stringMatching(/^[a-f0-9]{64}$/) },
  })
  await mem.fs.writeFile(path, "unobserved source")
  expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", ["src/shared.ts"])).toEqual({})
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "foreign",
    task: "other-task",
    cwd: "/repo",
    paths: [path],
  })
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "own",
    task: "own-task",
    cwd: "/repo",
    paths: [path],
  })
  expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", ["src/shared.ts"])).toEqual({})
  await mem.clock.sleep(1000)
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "foreign",
    task: "other-task",
    cwd: "/repo",
    paths: [path],
  })
  // A later peer edit cannot hide this task's unfinished earlier edit.
  expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", ["src/shared.ts"])).toEqual({})
  await mem.clock.sleep(3 * 24 * 60 * 60 * 1000)
  expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", ["src/shared.ts"])).toEqual({})
})

test("legacy, oversized and malformed edit evidence cannot authorize a recorded export", async () => {
  const mem = memCtx({
    gitRun: (args) => (args[0] === "log" ? { code: 0, stdout: "0", stderr: "" } : undefined),
  })
  const path = "/repo/src/shared.ts"
  await mem.fs.writeFile(path, "foreign source")
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "foreign",
    task: "other-task",
    cwd: "/repo",
    paths: [path],
  })
  const receipt = [...mem.fs.files.keys()].find((key) => key.endsWith("/foreign.json")) as string
  const legacy = JSON.parse(await mem.fs.readFile(receipt))
  delete legacy.contents
  await mem.fs.writeFile(receipt, JSON.stringify(legacy))
  expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", ["src/shared.ts"])).toEqual({})
  await mem.fs.writeFile(path, "x".repeat(1024 * 1024 + 1))
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "foreign",
    task: "other-task",
    cwd: "/repo",
    paths: [path],
  })
  expect(JSON.parse(await mem.fs.readFile(receipt)).contents).toBeUndefined()
  expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", ["src/shared.ts"])).toEqual({})
  await mem.fs.writeFile(receipt, "malformed")
  expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", ["src/shared.ts"])).toEqual({})
  mem.ctx.fs.readdir = async () => {
    throw new Error("empty inventory must not read metadata")
  }
  expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", [])).toEqual({})
})

test("one clean own-session receipt cannot override another own session's unfinished edit", async () => {
  const mem = memCtx({
    gitRun: (args) =>
      args[0] === "log"
        ? { code: 0, stdout: "0", stderr: "" }
        : args[0] === "cat-file"
          ? { code: 0, stdout: args[1] === "-s" ? "4" : "HEAD", stderr: "" }
          : undefined,
  })
  const path = "/repo/src/shared.ts"
  await mem.fs.writeFile(path, "unfinished own work")
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "own-a",
    task: "own-task",
    cwd: "/repo",
    paths: [path],
  })
  await mem.clock.sleep(1000)
  await mem.fs.writeFile(path, "HEAD")
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "own-b",
    task: "own-task",
    cwd: "/repo",
    paths: [path],
  })
  await mem.clock.sleep(1000)
  await mem.fs.writeFile(path, "foreign work")
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "foreign",
    task: "other-task",
    cwd: "/repo",
    paths: [path],
  })
  expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", ["src/shared.ts"])).toEqual({})
})

test("lossy Git text cannot establish byte equality for an own edit", async () => {
  const mem = memCtx({
    gitRun: (args) =>
      args[0] === "log"
        ? { code: 0, stdout: "0", stderr: "" }
        : args[0] === "cat-file"
          ? { code: 0, stdout: args[1] === "-s" ? "1" : "\uFFFD", stderr: "" }
          : undefined,
  })
  const path = "/repo/src/shared.ts"
  // The decoded HEAD text could originate from raw FF, while this own edit is EF BF BD.
  await mem.fs.writeFile(path, "\uFFFD")
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "own",
    task: "own-task",
    cwd: "/repo",
    paths: [path],
  })
  await mem.clock.sleep(1000)
  await mem.fs.writeFile(path, "foreign work")
  await recordEdits(mem.ctx, {
    repo: REPO,
    key: "foreign",
    task: "other-task",
    cwd: "/repo",
    paths: [path],
  })
  expect(await matchingForeignEdits(mem.ctx, REPO, "own-task", ["src/shared.ts"])).toEqual({})
})

describe("the files a tool call changed", () => {
  test("Claude Code's edit tools name the file, Codex's patch names each file, other tools none", () => {
    expect(editedPaths("Edit", { file_path: "/repo/src/a.ts" })).toEqual(["/repo/src/a.ts"])
    expect(editedPaths("NotebookEdit", { notebook_path: "n.ipynb" })).toEqual(["n.ipynb"])
    const patch =
      "*** Begin Patch\n*** Update File: src/a.ts\n@@\n*** Add File: src/b.ts\n*** End Patch"
    expect(editedPaths("apply_patch", { input: patch })).toEqual(["src/a.ts", "src/b.ts"])
    expect(editedPaths("apply_patch", { patchText: patch })).toEqual(["src/a.ts", "src/b.ts"])
    expect(editedPaths("edit", { path: "src/pi.ts" })).toEqual(["src/pi.ts"])
    expect(editedPaths("write", { filePath: "src/opencode.ts" })).toEqual(["src/opencode.ts"])
    expect(shellPatchedPaths("bash", { command: "sed -i '' src/native.ts" })).toEqual([
      "src/native.ts",
    ])
    expect(editedPaths("Bash", { command: "ls" })).toEqual([])
    expect(editedPaths("Read", { file_path: "/repo/src/a.ts" })).toEqual([])
  })
})

describe("edits of another task's session", () => {
  test("a file another task's session changed after its latest commit is named with that task", async () => {
    const committedAt = { "src/a.ts": 0, "src/b.ts": 0 } as Record<string, number>
    const mem = memCtx({
      gitRun: (args) =>
        args[0] === "log"
          ? { code: 0, stdout: `${committedAt[args.at(-1) ?? ""] ?? 0}\n`, stderr: "" }
          : undefined,
    })
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "other-key",
      task: "other-task",
      cwd: "/repo",
      paths: ["src/a.ts", "/elsewhere/x.ts"],
    })
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "own-key",
      task: "own-task",
      cwd: "/repo",
      paths: ["/repo/src/b.ts"],
    })

    expect(await foreignEdits(mem.ctx, REPO, "own-task", ["src/a.ts", "src/b.ts"])).toEqual({
      "src/a.ts": "other-task",
    })
    // Once that session committed the file, its edits are in HEAD, not in the checkout.
    committedAt["src/a.ts"] = Math.ceil(mem.ctx.clock.now() / 1000) + 1
    expect(await foreignEdits(mem.ctx, REPO, "own-task", ["src/a.ts"])).toEqual({})
  })
})

describe("this task's own edits since a time", () => {
  test("only files the task's sessions edited at or after it, from every one of its sessions", async () => {
    const mem = memCtx()
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "own-key",
      task: "own-task",
      cwd: "/repo",
      paths: ["src/before.ts"],
    })
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "other-key",
      task: "other-task",
      cwd: "/repo",
      paths: ["src/theirs.ts"],
    })
    await mem.clock.sleep(1000)
    const since = mem.ctx.clock.now()
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "own-key",
      task: "own-task",
      cwd: "/repo",
      paths: ["src/fixed.ts"],
    })
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "second-key",
      task: "own-task",
      cwd: "/repo",
      paths: ["src/also.ts"],
    })

    expect(await ownEdits(mem.ctx, REPO, "own-task", since)).toEqual([
      "src/also.ts",
      "src/fixed.ts",
    ])
    expect(await ownEdits(mem.ctx, REPO, "own-task")).toEqual([
      "src/also.ts",
      "src/before.ts",
      "src/fixed.ts",
    ])
  })
})

describe("another build's files on the same branch", () => {
  test("files only another task's sessions edited are left out; a file both touched stays in", async () => {
    const mem = memCtx()
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "other-key",
      task: "other-task",
      cwd: "/repo",
      paths: ["src/theirs.ts", "src/shared.ts"],
    })
    await recordEdits(mem.ctx, {
      repo: REPO,
      key: "own-key",
      task: "own-task",
      cwd: "/repo",
      paths: ["src/mine.ts", "src/shared.ts"],
    })
    expect(await otherTasksOnly(mem.ctx, REPO, "own-task")).toEqual(["src/theirs.ts"])
  })

  test("the review diff leaves those files out and keeps the plan folder out as before", () => {
    const diff = codeDiff("base..HEAD", ["src/theirs.ts"])
    expect(diff).toContain("':(exclude)docs/plans/**'")
    expect(diff).toContain("':(exclude,literal)src/theirs.ts'")
    expect(codeDiff("base..HEAD")).toBe("git diff base..HEAD -- . ':(exclude)docs/plans/**'")
  })
})

describe("source files patched through the shell", () => {
  const bash = (command: string) => shellPatchedPaths("Bash", { command })

  test("quoted diagnostic text is data, while redirects and script writes still count", () => {
    const diagnostic = `bun -e 'const c={input:{command:"diagnostic"}}; console.log(c.input.command.includes("cat >> window.mjs"));'`
    expect(bash(diagnostic)).toEqual([])
    expect(bash(`${diagnostic} >> "src/actual file.mjs"`)).toEqual(["src/actual file.mjs"])
    expect(bash(`${diagnostic}; cat >> 'src/actual.mjs'`)).toEqual(["src/actual.mjs"])
    expect(bash(`${diagnostic} | tee -a "src/tee file.mjs"`)).toEqual(["src/tee file.mjs"])
    expect(
      bash(`bun -e 'const seen="cat >> window.mjs"; await Bun.write("evidence.json", seen)'`),
    ).toEqual(["evidence.json"])
    expect(bash(`printf '%s' 'tee src/mentioned.ts; cat >> src/mentioned.ts'`)).toEqual([])
    expect(bash(`printf '%s' "cat >> src/mentioned.ts"`)).toEqual([])
    expect(bash(`sh -c 'cat >> "src/shell file.ts"'`)).toEqual(["src/shell file.ts"])
    expect(bash(`cd src && /bin/bash -lc 'cat >> nested.ts'`)).toEqual(["src/nested.ts"])
    expect(bash(`printf '%s' cat \\> src/mentioned.ts`)).toEqual([])
    expect(bash(String.raw`cat >> "C:\work\window.mjs"`)).toEqual([String.raw`C:\work\window.mjs`])
    expect(bash(String.raw`echo x | tee -a 'C:\work\source file.ts'`)).toEqual([
      String.raw`C:\work\source file.ts`,
    ])
    expect(bash(String.raw`cat >> C:\work\window.mjs`)).toEqual([String.raw`C:\work\window.mjs`])
  })

  test("sed -i, perl -pi, a redirect, tee and a Python script writing a file are seen", () => {
    expect(bash("sed -i '' 's/a/b/' src/app.ts")).toEqual(["src/app.ts"])
    expect(bash("perl -pi -e 's/x/y/' src/a.py src/b.py")).toEqual(["src/a.py", "src/b.py"])
    expect(bash("cat > src/new.ts <<'EOF'\nexport {}\nEOF")).toEqual(["src/new.ts"])
    expect(bash("echo x | tee -a docs/notes.md")).toEqual(["docs/notes.md"])
    expect(
      bash("python3 - <<'PY'\np='src/ledger.ts'\ns=open(p).read()\nopen(p,'w').write(s)\nPY"),
    ).toEqual(["src/ledger.ts"])
  })

  test("a write into a home-folder or variable path is no repository file, wherever the command ran", async () => {
    const mem = memCtx()
    const inbox = bash("echo note >> ~/QualityLayer-feedback/inbox.md")
    const viaVariable = bash('echo note >> "$HOME/QualityLayer-feedback/inbox.md"')
    const named = bash("sed -i '' 's/a/b/' $PLAN_DIR/04-outline.md")
    expect([inbox, viaVariable, named]).toEqual([[], [], []])
    // Run from a folder inside the repository, nothing lands in the session's recorded edits.
    for (const paths of [inbox, viaVariable, named])
      expect(
        await recordEdits(mem.ctx, {
          repo: REPO,
          key: "key",
          task: "task",
          cwd: "/repo/docs/plans/t",
          paths: paths,
        }),
      ).toEqual([])
    // A relative path after a cd into a home or variable folder is unknown too.
    expect(bash("cd ~/notes && echo x >> inbox.md")).toEqual([])
    expect(bash("cd $WORK && echo x >> inbox.md")).toEqual([])
  })

  test("a Path held in a name and written later, and a file opened for update, are writes", () => {
    expect(bash("python3 -c \"p = Path('src/x.ts'); p.write_text('x')\"")).toEqual(["src/x.ts"])
    expect(
      bash("python3 -c \"import pathlib; p = pathlib.Path('src/b.ts'); p.write_text('x')\""),
    ).toEqual(["src/b.ts"])
    expect(bash("python3 -c \"f = open('src/c.ts', 'r+'); f.write('x')\"")).toEqual(["src/c.ts"])
    expect(bash("python3 -c \"open('src/d.ts', 'rb+').write(b'x')\"")).toEqual(["src/d.ts"])
    // Opened to read only, it is still no write.
    expect(bash("python3 -c \"print(open('src/e.ts', 'r').read())\"")).toEqual([])
  })

  test("a relative path follows the cd before it, not the folder the command ended in", () => {
    expect(bash("cd src/core && sed -i '' 's/a/b/' ledger.ts; cd ../ui")).toEqual([
      "src/core/ledger.ts",
    ])
    // Before any cd, a path stays as written; an absolute cd makes the path absolute.
    expect(bash("sed -i '' 's/a/b/' docs/04-outline.md; cd src")).toEqual(["docs/04-outline.md"])
    expect(bash("cd /repo/src && echo x >> new.ts")).toEqual(["/repo/src/new.ts"])
    expect(bash("cd src && cd .. && echo x >> top.ts")).toEqual(["top.ts"])
  })

  test("reading, logs, temp files and other tools are not counted", () => {
    expect(bash("sed -n '1,20p' src/app.ts")).toEqual([])
    expect(bash("bun test > /tmp/out.log 2>/dev/null")).toEqual([])
    expect(bash("python3 -c 'print(open(\"src/app.ts\").read())'")).toEqual([])
    expect(shellPatchedPaths("Edit", { file_path: "src/app.ts" })).toEqual([])
  })

  test("a print-only command never counts, and a script counts only the path its write call takes", () => {
    const outline = "docs/plans/t/04-outline.md"
    expect(bash(`sed -n '1,40p' ${outline}`)).toEqual([])
    expect(bash(`sed -n -e '/Slice 3/,/Slice 4/p' "${outline}"`)).toEqual([])
    expect(bash(`perl -Mstrict -ne 'print if /T80/' ${outline}`)).toEqual([])
    // A read piped into grep: the pipe ends sed's own words, so grep's -i or -in is no in-place edit.
    expect(bash("sed -n 1,40p src/core/cost/prices.ts | grep -n fable")).toEqual([])
    expect(bash("sed -n '1,40p' src/core/cost/prices.ts | grep -in 'fable'")).toEqual([])
    expect(bash("sed -n 1,40p src/core/cost/prices.ts | grep -i fable | head -3")).toEqual([])
    // sed -i still counts before a pipe.
    expect(bash("sed -i '' 's/a/b/' src/app.ts | cat")).toEqual(["src/app.ts"])
    // One command that prints the document and writes a JSON file records the JSON file only.
    expect(
      bash(
        `sed -n '1,40p' "${outline}" && python3 - <<'PY'\nimport json\ndoc = "${outline}"\ntext = open(doc).read()\njson.dump({"n": len(text)}, open("notes/size.json", "w"))\nPY`,
      ),
    ).toEqual(["notes/size.json"])
    expect(
      bash(
        `python3 -c "from pathlib import Path; Path('out.json').write_text(Path('${outline}').read_text())"`,
      ),
    ).toEqual(["out.json"])
    expect(
      bash(
        `node -e "const fs = require('fs'); const t = fs.readFileSync('${outline}', 'utf8'); fs.writeFileSync('tmp/copy.json', t)"`,
      ),
    ).toEqual(["tmp/copy.json"])
    expect(
      bash(`bun -e "const t = await Bun.file('${outline}').text(); await Bun.write('x.json', t)"`),
    ).toEqual(["x.json"])
  })
})

test("long shell flags and script identifiers do not manufacture file writes", () => {
  expect(shellPatchedPaths("Bash", { command: `sh -${"a".repeat(100_000)} 'echo safe'` })).toEqual(
    [],
  )
  expect(
    shellPatchedPaths("Bash", {
      command: `python -c '${"identifier".repeat(20_000)}.read_text()'`,
    }),
  ).toEqual([])
  expect(
    shellPatchedPaths("Bash", {
      command: `python -c 'open("src/actual.ts", "w"); Path("src/other.ts").write_text("saved")'`,
    }),
  ).toEqual(["src/actual.ts", "src/other.ts"])
})
