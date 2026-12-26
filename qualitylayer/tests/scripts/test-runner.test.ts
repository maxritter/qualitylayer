import { afterAll, beforeAll, expect, test } from "bun:test"
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { cpus, tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { endProcesses, processesInAsync } from "../../scripts/test-reaper.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"

let fixtureRoot: string
let root: string

test.skipIf(process.platform === "win32")(
  "owned inventory leaves completion notifications responsive while an external listing is pending",
  async () => {
    const release = join(root, "inventory-release")
    const executable = fakeExecutable(
      root,
      "controlled-ps",
      `import {existsSync} from "node:fs";
const deadline=Date.now()+1000;
while(!existsSync(${JSON.stringify(release)})&&Date.now()<deadline)await Bun.sleep(5);
`,
    )
    let completed = false
    const inventory = processesInAsync(root, executable).then((rows) => {
      completed = true
      return rows
    })
    try {
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(completed).toBe(false)
    } finally {
      writeFileSync(release, "release")
      await inventory
      rmSync(release, { force: true })
    }
  },
)

test.skipIf(process.platform === "win32")(
  "fresh inventory finds late owned children and cleanup leaves a sibling root alive",
  async () => {
    const owned = join(root, "inventory-owned")
    const foreign = `${owned}-foreign`
    const launch = async (home: string) => {
      mkdirSync(home, { recursive: true })
      const child = Bun.spawn(
        [process.execPath, "-e", 'process.stdout.write("ready");process.stdin.resume()'],
        {
          env: { ...process.env, HOME: home, QUALITYLAYER_HOME: home, TMPDIR: home },
          stdin: "pipe",
          stdout: "pipe",
          stderr: "pipe",
        },
      )
      const reader = child.stdout.getReader()
      await reader.read()
      reader.releaseLock()
      return child
    }
    const first = await launch(owned)
    const other = await launch(foreign)
    let late: Awaited<ReturnType<typeof launch>> | undefined
    try {
      const initial = await processesInAsync(owned)
      expect(initial.map((row) => row.pid)).toContain(first.pid)
      expect(initial.map((row) => row.pid)).not.toContain(other.pid)
      expect(initial.map((row) => row.pid)).not.toContain(process.pid)
      late = await launch(owned)
      const fresh = await processesInAsync(owned)
      expect(fresh.map((row) => row.pid)).toContain(late.pid)
      endProcesses(fresh, 0)
      await Promise.all([first.exited, late.exited])
      expect(await processesInAsync(owned)).toEqual([])
      expect(process.kill(other.pid, 0)).toBe(true)
    } finally {
      for (const child of [first, other, late]) {
        if (!child) continue
        if (child.exitCode === null) child.kill()
        await child.exited
      }
    }
  },
)

test.skipIf(process.platform === "win32")(
  "an inventory failure preserves test evidence and fails despite leak allowances",
  async () => {
    const helper = join(root, "scripts/test-reaper.ts")
    const original = readFileSync(helper, "utf8")
    const failedPs = fakeExecutable(root, "failed-ps", "process.exit(9)")
    writeFileSync(
      helper,
      original.replace(
        'return ["/bin/ps", "/usr/bin/ps"].find((path) => existsSync(path)) ?? "ps"',
        `return ${JSON.stringify(failedPs)}`,
      ),
    )
    try {
      const result = await run(["tests/shards/alpha.test.ts"], {
        QL_FAIL_ALPHA: "1",
        QL_PROCESS_TRACE: join(root, "inventory-failure.trace"),
        QUALITYLAYER_TEST_ALLOW_LEAKS: "1",
      })
      expect(result.code).toBe(1)
      expect(result.output).toContain("fixture assertion failed: expected actual work")
      expect(result.output).toContain("Process inventory failed: 9")
      const passed = await run(["tests/core"], {
        QUALITYLAYER_TEST_ALLOW_LEAKS: "1",
        QL_PROCESS_TRACE: join(root, "inventory-pass.trace"),
      })
      expect(passed.code).toBe(1)
      expect(passed.output).toContain("1 pass, 0 fail")
      expect(passed.output).toContain("Process inventory failed: 9")
    } finally {
      writeFileSync(helper, original)
    }
  },
)

beforeAll(() => {
  fixtureRoot = mkdtempSync(join(tmpdir(), "ql-test-selection-"))
  root = join(fixtureRoot, "qualitylayer")
  mkdirSync(root)
  for (const folder of [
    "scripts",
    "tests/core",
    "tests/shards",
    "tests/release/reference-task",
    "tests/slow",
    "src/core/licence",
    "bin",
    "tmp",
  ])
    mkdirSync(join(root, folder), { recursive: true })
  for (const file of [
    "test.ts",
    "test-args.ts",
    "test-env.ts",
    "test-lifecycle.ts",
    "test-locked.ts",
    "unlocked.ts",
    "test-output.ts",
    "test-reaper.ts",
    "test-run-record.ts",
    "test-runtime.ts",
    "test-source-snapshot.ts",
    "test-summary.ts",
    "test-sweep.ts",
    "test-ui-assets.ts",
    "test-ui-preload.ts",
    "test-ui-receipt.ts",
    "test-worker.ts",
  ])
    copyFileSync(
      file === "test.ts" && process.env.QUALITYLAYER_TEST_RUNNER_UNDER_TEST
        ? process.env.QUALITYLAYER_TEST_RUNNER_UNDER_TEST
        : join(import.meta.dir, "../../scripts", file),
      join(root, "scripts", file),
    )
  cpSync(
    join(import.meta.dir, "../../scripts/test-source-snapshot"),
    join(root, "scripts/test-source-snapshot"),
    { recursive: true },
  )
  writeFileSync(join(root, "src/core/licence/index.ts"), "// unlocked\n")
  writeFileSync(
    join(root, "scripts/smoke-files.ts"),
    `export const SMOKE_FILES = ["tests/core/one.test.ts", ...["alpha","beta","delta","epsilon","gamma"].map(name=>"tests/shards/"+name+".test.ts")]`,
  )
  // The fixture's own tiers: one slow file, left out of a run that names nothing.
  writeFileSync(
    join(root, "scripts", "test-tiers.ts"),
    `export const FAST_FILE_SECONDS = 3
export const SLOW_FILE_SECONDS = 10
export const BUDGET_MINUTES = { fast: 1, full: 1 }
export const SLOW: Record<string, string> = {}
`,
  )
  writeFileSync(join(root, "tests/slow/zeta.test.ts"), "")
  for (const file of ["tests/core/one.test.ts", "tests/release/reference-task/fixture.test.ts"])
    writeFileSync(join(root, file), "")
  for (const name of ["alpha", "beta", "delta", "epsilon", "gamma"])
    writeFileSync(join(root, "tests/shards", `${name}.test.ts`), "")
  // Discovery and the runner are real; building and executing the fixture suites are stubbed.
  fakeExecutable(
    join(root, "bin"),
    "bun",
    `
    import { appendFileSync } from "node:fs";
    const args = process.argv.slice(2);
    const env = process.env;
    if (env.QL_RUNNER_TRACE) appendFileSync(env.QL_RUNNER_TRACE, args.join(" ") + "\\n");
    if (args[0] === "test" && env.QL_OPTIONS_TRACE) appendFileSync(env.QL_OPTIONS_TRACE, (env.BUN_OPTIONS ?? "none") + "\\n");
    if (args[0] === "test" && env.QL_BINARY_TRACE) appendFileSync(env.QL_BINARY_TRACE, (env.QUALITYLAYER_TEST_BINARY ?? "") + "\\n");
    if (env.QL_GIT_TRACE) appendFileSync(env.QL_GIT_TRACE, [args.slice(0, 2).join(" "), env.GIT_DIR ?? "", env.GIT_WORK_TREE ?? "", env.GIT_INDEX_FILE ?? ""].join("|") + "\\n");
    if (args[0] === "test" && env.QL_TEMP_TRACE) appendFileSync(env.QL_TEMP_TRACE, [env.TMPDIR, env.TMP, env.TEMP].join("|") + "\\n");
    if (args[0] === "test" && env.QL_STRAY === "1") {
      // A helper the file starts and never ends, as a forgotten fixture server would be.
      const { spawn } = await import("node:child_process");
      spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { detached: true, stdio: "ignore", env }).unref();
    }
    if (args[0] === "test" && env.QL_LEAK === "1") {
      const { mkdirSync, writeFileSync } = await import("node:fs");
      mkdirSync(env.TMPDIR + "/qualitylayer-leaked-" + process.pid);
      writeFileSync(env.TMPDIR + "/qualitylayer-leaked-" + process.pid + "/big", "x");
    }
    if (args[0] === "run" && args[1] === "build" && env.QL_REJECT_BUILD === "1") {
      console.error("forbidden-rebuild"); process.exit(9);
    }
    if (args[0] === "run" && args[1] === "build") {
      const {mkdirSync, writeFileSync} = await import("node:fs");
      const {dirname} = await import("node:path");
      if (env.QL_BUILD_COPY_TRACE) {
        const {readFileSync} = await import("node:fs");
        appendFileSync(env.QL_BUILD_COPY_TRACE, JSON.stringify({cwd:process.cwd(), input:readFileSync("src/snapshot-input.ts","utf8")}) + "\\n");
        writeFileSync(env.QL_ORIGINAL_BUILD_INPUT, "a different live edit\\n");
        mkdirSync("src/server/ui",{recursive:true});
        writeFileSync("src/server/ui/app.css.bundle","private generated CSS");
      }
      const out = args[args.indexOf("--out") + 1];
      if (args.includes("--out")) {mkdirSync(dirname(out), {recursive:true}); writeFileSync(out,"fixture runtime");}
    }
    if (args[0] === "test" && env.QL_PROCESS_TRACE) {
      const file = args.at(-1);
      const event = kind => appendFileSync(env.QL_PROCESS_TRACE, JSON.stringify({ kind, file, pid: process.pid }) + "\\n");
      event("start");
      const skipped = (env.QL_SKIP_FILES ?? "").split(",").includes(file);
      const fails = !skipped && ((file.includes("alpha") && env.QL_FAIL_ALPHA === "1") || (file.includes("serve-stream-close") && env.QL_FAIL_SPEED === "1"));
      await Bun.sleep(fails ? 20 : Number(env.QL_TEST_DELAY ?? "120"));
      if (fails) console.error("fixture assertion failed: expected actual work");
      event("end");
      console.error(skipped ? " 0 pass\\n 1 skip\\n 0 fail" : fails ? " 0 pass\\n 1 fail" : " 1 pass\\n 0 fail");
      process.exit(fails ? 7 : 0);
    }
  `,
  )
})

afterAll(() => {
  if (fixtureRoot) rmSync(fixtureRoot, { recursive: true, force: true })
})

function spawnRun(paths: string[], extra: Record<string, string> = {}) {
  return Bun.spawn([process.execPath, join(root, "scripts/test.ts"), ...paths], {
    cwd: root,
    env: {
      PATH: join(root, "bin"),
      HOME: root,
      QUALITYLAYER_HOME: join(root, ".qualitylayer"),
      TMPDIR: join(root, "tmp"),
      ...extra,
    },
    stdout: "pipe",
    stderr: "pipe",
  })
}

async function run(paths: string[], extra: Record<string, string> = {}) {
  const child = spawnRun(paths, extra)
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { code, output: out + err }
}

test.each(["SIGINT", "cancel"] as const)(
  "%s drains the active worker, preserves its runtime and leaves queued files unrun",
  async (signal) => {
    if (signal === "SIGINT" && process.platform === "win32") return
    const trace = join(root, `interrupt-${signal}.trace`)
    const child = spawnRun(["tests/shards"], {
      QL_PROCESS_TRACE: trace,
      QL_TEST_DELAY: "60000",
      QUALITYLAYER_TEST_WORKERS: "1",
      QUALITYLAYER_TEST_RETRIES: "1",
    })
    const output = new Response(child.stdout).text()
    const errors = new Response(child.stderr).text()
    try {
      const deadline = Date.now() + 20_000
      while (!existsSync(trace) && Date.now() < deadline) await Bun.sleep(10)
      expect(existsSync(trace)).toBe(true)
      if (signal === "SIGINT") child.kill(signal)
      else {
        const dir = join(root, "dist", "test-runs")
        const record = readdirSync(dir).find((name) =>
          name.endsWith(`-${child.pid}.json`),
        ) as string
        const requested = await run(["--cancel", join(dir, record)])
        expect(requested.code).toBe(0)
        expect(requested.output).toContain("Cancellation requested")
      }
      expect(await child.exited).toBe(130)
      const text = (await output) + (await errors)
      expect(text).toContain("Draining owned workers")
      expect(text).not.toContain("RETRY")
      const file = text.match(/^Run record: (.+)$/m)?.[1] as string
      const receipt = JSON.parse(readFileSync(file, "utf8"))
      expect(receipt.state).toBe("interrupted")
      expect(receipt.signal).toBe(signal)
      expect(receipt.active).toEqual([])
      expect(receipt.results).toHaveLength(1)
      expect(receipt.results[0].code).not.toBe(0)
      expect(receipt.unrun).toHaveLength(4)
      expect(readFileSync(receipt.runtime.retained, "utf8")).toBe("fixture runtime")
      const events = readFileSync(trace, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      expect(events.filter((event) => event.kind === "start")).toHaveLength(1)
      expect(readdirSync(join(root, "tmp"))).toEqual([])
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL")
      await child.exited
    }
  },
)

test.each([
  ["false", undefined, 1],
  ["FALSE", undefined, 1],
  ["true", undefined, 2],
  ["1", undefined, 2],
  ["yes", undefined, 2],
  ["false", "1", 2],
  ["true", "0", 1],
] as const)(
  "CI policy %s with retry override %s executes a failed file %s times",
  async (ci, override, expected) => {
    const trace = join(
      root,
      `ci-retries-${Buffer.from(ci).toString("hex")}-${override ?? "default"}.trace`,
    )
    const result = await run(["tests/shards/alpha.test.ts"], {
      CI: ci,
      QL_PROCESS_TRACE: trace,
      QL_FAIL_ALPHA: "1",
      ...(override === undefined ? {} : { QUALITYLAYER_TEST_RETRIES: override }),
    })
    expect(result.code).toBe(1)
    const events = (await Bun.file(trace).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
    expect(events.filter((event) => event.kind === "start")).toHaveLength(expected)
    expect(result.output.includes("RETRY")).toBe(expected === 2)
  },
)

test.each([
  ["false", undefined, false],
  ["FALSE", undefined, false],
  ["true", undefined, true],
  ["1", undefined, true],
  ["yes", undefined, true],
  ["false", "1", true],
  ["true", "0", false],
] as const)(
  "CI policy %s with leak override %s allows leaked fixture files: %s",
  async (ci, override, allowed) => {
    const result = await run(["tests/core"], {
      CI: ci,
      QL_LEAK: "1",
      ...(override === undefined ? {} : { QUALITYLAYER_TEST_ALLOW_LEAKS: override }),
    })
    expect(result.code).toBe(allowed ? 0 : 1)
    expect(result.output).toContain(`${allowed ? "WARNING" : "FAIL"}: 1 temp entries`)
  },
)

test("a misspelled test fails even alongside a valid requested file", async () => {
  const result = await run(["tests/core/one.test.ts", "tests/core/missing.test.ts"])
  expect(result.code).toBe(1)
  expect(result.output).toContain("no test files match: tests/core/missing.test.ts")
  expect(result.output).not.toContain("ok  ")
})

test("the wrapper reuses an explicit existing snapshot and rejects a missing one without building", async () => {
  const snapshot = join(root, "snapshot")
  writeFileSync(snapshot, "immutable snapshot")
  const existing = await run(["tests/core"], {
    QUALITYLAYER_TEST_BINARY: snapshot,
    QL_REJECT_BUILD: "1",
  })
  expect(existing.code).toBe(0)
  expect(existing.output).not.toContain("forbidden-rebuild")
  expect(selected(existing.output)).toEqual(["tests/core/one.test.ts"])
  const missing = await run(["tests/core"], {
    QUALITYLAYER_TEST_BINARY: join(root, "missing"),
    QL_REJECT_BUILD: "1",
  })
  expect(missing.code).not.toBe(0)
  expect(missing.output).toContain("QUALITYLAYER_TEST_BINARY does not exist")
  expect(missing.output).not.toContain("forbidden-rebuild")
})

test("the default wrapper still builds exactly once", async () => {
  const trace = join(root, "default-build.trace")
  const result = await run(["tests/core"], { QL_RUNNER_TRACE: trace })
  expect(result.code).toBe(0)
  const calls = (await Bun.file(trace).text()).trim().split("\n")
  expect(calls.filter((call) => call.startsWith("run build "))).toHaveLength(1)
  expect(calls.filter((call) => call.startsWith("test "))).toHaveLength(1)
})

test("a copy without the encrypted folders builds nothing, runs what needs no binary and says what it left out", async () => {
  const trace = join(root, "locked.trace")
  const licence = join(root, "src/core/licence/index.ts")
  mkdirSync(join(root, "tests/private"), { recursive: true })
  mkdirSync(join(root, "tests/helpers"), { recursive: true })
  writeFileSync(join(root, "tests/private/gate.test.ts"), "")
  writeFileSync(
    join(root, "tests/helpers/binary.ts"),
    "export const at = process.env.QUALITYLAYER_TEST_BINARY\n",
  )
  writeFileSync(
    join(root, "tests/slow/driven.test.ts"),
    'import { at } from "../helpers/binary.ts"\n',
  )
  writeFileSync(join(root, "tests/slow/moves.test.ts"), "await createTask(ctx, repo, words)\n")
  const bundles = join(root, "scripts/ui-bundles.ts")
  writeFileSync(
    bundles,
    'export const buildUi = async () => console.log("the App\'s bundles are made here")\n',
  )
  writeFileSync(licence, "\0GITCRYPT\0ciphertext")
  try {
    const options = join(root, "locked-options.trace")
    const traces = { QL_RUNNER_TRACE: trace, QL_OPTIONS_TRACE: options }
    const locked = await run(["tests/slow", "tests/private"], traces)
    expect(locked.code).toBe(0)
    expect(locked.output).toContain(
      "1 selected files that drive a binary, 1 that create or move a task and 1 private files are left out",
    )
    expect(locked.output).toContain("the App's bundles are made here")
    const started = readFileSync(trace, "utf8")
    expect(started).not.toContain("run build")
    expect(started).toContain("tests/slow/zeta.test.ts")
    expect(started).not.toMatch(/driven|gate|moves/)
    expect(readFileSync(options, "utf8").trim()).toBe("none")
    // Unlocked, the private file asks the real licence part, every file the real workflow engine,
    // and nothing is left out.
    writeFileSync(licence, "// unlocked\n")
    rmSync(trace)
    rmSync(options)
    expect((await run(["tests/slow", "tests/private"], traces)).code).toBe(0)
    expect(new Set(readFileSync(options, "utf8").trim().split("\n"))).toEqual(
      new Set(["--conditions=engine"]),
    )
    const all = readFileSync(trace, "utf8").split("\n")
    expect(all.find((line) => line.includes("gate.test.ts"))).toContain("--conditions=licensed")
    expect(all.find((line) => line.includes("driven.test.ts"))).not.toContain("--conditions")
  } finally {
    writeFileSync(licence, "// unlocked\n")
    rmSync(bundles)
    for (const path of [
      "tests/private",
      "tests/helpers",
      "tests/slow/driven.test.ts",
      "tests/slow/moves.test.ts",
    ])
      rmSync(join(root, path), { recursive: true, force: true })
  }
})

test("the wrapper builds into a private folder, hands it to every test process and removes it", async () => {
  const buildTrace = join(root, "private-build.trace")
  const binaryTrace = join(root, "private-binary.trace")
  const result = await run(["tests/shards"], {
    QL_RUNNER_TRACE: buildTrace,
    QL_BINARY_TRACE: binaryTrace,
  })
  expect(result.code).toBe(0)
  const build = (await Bun.file(buildTrace).text())
    .trim()
    .split("\n")
    .find((call) => call.startsWith("run build "))
  const out = build?.split(" --out ")[1]
  // Never the shared dist/qualitylayer: the run owns this path alone.
  expect(out).toContain(`${join(root, "tmp")}`)
  expect(out).toContain("qlrun-")
  expect(out).not.toContain(`${join(root, "dist")}`)
  const handed = (await Bun.file(binaryTrace).text()).trim().split("\n")
  expect(handed).toHaveLength(5)
  expect([...new Set(handed)]).toEqual([String(out)])
  // The folder holding it is gone with the run.
  expect(existsSync(dirname(String(out)))).toBe(false)
  expect(readdirSync(join(root, "tmp"))).toEqual([])
})

test("every test process gets its own temp folder inside the run folder, gone with the run", async () => {
  const trace = join(root, "temp.trace")
  const result = await run(["tests/shards"], { QL_TEMP_TRACE: trace })
  expect(result.code).toBe(0)
  const lines = (await Bun.file(trace).text()).trim().split("\n")
  expect(lines).toHaveLength(5)
  const folders = lines.map((line) => line.split("|"))
  for (const [tmpdirValue, tmp, temp] of folders) {
    expect(tmp).toBe(tmpdirValue as string)
    expect(temp).toBe(tmpdirValue as string)
    expect(tmpdirValue).toContain(join(root, "tmp", "qlrun-"))
  }
  expect(new Set(folders.map((f) => f[0])).size).toBe(5)
  expect(readdirSync(join(root, "tmp"))).toEqual([])
})

test("a file that leaves a folder in its temp directory fails the run, is named, and is cleaned up", async () => {
  const result = await run(["tests/core"], { QL_LEAK: "1" })
  expect(result.code).toBe(1)
  expect(result.output).toContain("LEAK  tests/core/one.test.ts")
  expect(result.output).toContain("FAIL: 1 temp entries and processes left behind by 1 test files")
  expect(readdirSync(join(root, "tmp"))).toEqual([])
  const allowed = await run(["tests/core"], { QL_LEAK: "1", QUALITYLAYER_TEST_ALLOW_LEAKS: "1" })
  expect(allowed.code).toBe(0)
  expect(allowed.output).toContain("WARNING: 1 temp entries and processes left behind")
  expect(readdirSync(join(root, "tmp"))).toEqual([])
  // A CI runner is thrown away after the job: there a leak warns.
  const ci = await run(["tests/core"], { QL_LEAK: "1", CI: "true" })
  expect(ci.code).toBe(0)
  expect(ci.output).toContain("WARNING: 1 temp entries and processes left behind")
})

test.skipIf(process.platform === "win32")(
  "a process a file leaves running in its temp folder is ended, named and fails the run",
  async () => {
    const result = await run(["tests/core"], { QL_STRAY: "1" })
    expect(result.code).toBe(1)
    expect(result.output).toMatch(/LEAK {2}tests\/core\/one\.test\.ts {2}left 1 running, now ended/)
    expect(result.output).toContain(
      "FAIL: 1 temp entries and processes left behind by 1 test files",
    )
  },
)

test("a run that names nothing selects the smoke catalog; --all and a named folder retain regression coverage", async () => {
  const timings = join(root, "scripts", "test-timings.json")
  writeFileSync(
    timings,
    JSON.stringify({ "tests/slow/zeta.test.ts": 30, "tests/core/one.test.ts": 2 }),
  )
  try {
    const fast = await run([])
    expect(fast.code).toBe(0)
    expect(fast.output).toContain("smoke gate; --all adds 1 regression files")
    expect(selected(fast.output)).toContain("tests/core/one.test.ts")
    expect(selected(fast.output)).not.toContain("tests/slow/zeta.test.ts")
    const everything = await run(["--all"])
    expect(selected(everything.output)).toEqual(
      [...selected(fast.output), "tests/slow/zeta.test.ts"].sort(),
    )
    const named = await run(["tests/slow"])
    expect(selected(named.output)).toEqual(["tests/slow/zeta.test.ts"])
  } finally {
    rmSync(timings, { force: true })
  }
})

test("a stale run folder whose owner is gone is swept, a live or recent one is kept", async () => {
  const tmp = join(root, "tmp")
  const old = new Date(Date.now() - 60 * 60 * 1000)
  const make = (name: string, pid: number, age: Date | null) => {
    mkdirSync(join(tmp, name))
    writeFileSync(join(tmp, name, "owner.pid"), `${pid}\n`)
    if (age !== null) utimesSync(join(tmp, name), age, age)
  }
  make("qlrun-dead", 2_000_000_000, old)
  make("qlrun-live", process.pid, old)
  make("qlrun-recent", 2_000_000_000, null)
  try {
    const result = await run(["tests/core"])
    expect(result.code).toBe(0)
    expect(readdirSync(tmp).sort()).toEqual(["qlrun-live", "qlrun-recent"])
  } finally {
    for (const name of ["qlrun-live", "qlrun-recent"]) rmSync(join(tmp, name), { recursive: true })
  }
})

test("timing writes update executed passes and preserve skipped, failed and unselected records", async () => {
  const timings = join(root, "scripts", "test-timings.json")
  const original = existsSync(timings) ? readFileSync(timings, "utf8") : null
  const trace = join(root, "timing-eligibility.trace")
  const knownSkipped = "tests/core/one.test.ts"
  const unknownSkipped = "tests/slow/zeta.test.ts"
  const passed = "tests/shards/beta.test.ts"
  const failed = "tests/shards/alpha.test.ts"
  const unselected = "tests/shards/gamma.test.ts"
  writeFileSync(
    timings,
    JSON.stringify({ [knownSkipped]: 18.7, [passed]: 999, [failed]: 77, [unselected]: 12.3 }),
  )
  try {
    const result = await run([knownSkipped, unknownSkipped, passed, failed, "--write-timings"], {
      QL_PROCESS_TRACE: trace,
      QL_SKIP_FILES: `./${knownSkipped},./${unknownSkipped}`,
      QL_FAIL_ALPHA: "1",
      QUALITYLAYER_TEST_RETRIES: "0",
    })
    expect(result.code).toBe(1)
    expect(result.output).toContain("1 pass, 1 fail across 4 files")
    const recorded = JSON.parse(readFileSync(timings, "utf8")) as Record<string, number>
    expect(recorded[knownSkipped]).toBe(18.7)
    expect(recorded[unknownSkipped]).toBeUndefined()
    expect(typeof recorded[passed]).toBe("number")
    expect(recorded[passed]).toBeGreaterThanOrEqual(0)
    expect(recorded[passed]).not.toBe(999)
    expect(recorded[failed]).toBe(77)
    expect(recorded[unselected]).toBe(12.3)
    expect(Object.keys(recorded).sort()).toEqual([knownSkipped, passed, failed, unselected].sort())
    expect(readdirSync(join(root, "tmp"))).toEqual([])
  } finally {
    if (original === null) rmSync(timings, { force: true })
    else writeFileSync(timings, original)
    rmSync(trace, { force: true })
  }
})

test("files start slowest first from the recorded timings, and unknown files count as ten seconds", async () => {
  const trace = join(root, "timings.trace")
  const timings = join(root, "scripts", "test-timings.json")
  writeFileSync(
    timings,
    JSON.stringify({
      "tests/shards/alpha.test.ts": 1,
      "tests/shards/beta.test.ts": 50,
      "tests/shards/gamma.test.ts": 30,
      "tests/shards/delta.test.ts": "not a number",
    }),
  )
  try {
    const result = await run(["tests/shards"], {
      QL_PROCESS_TRACE: trace,
      QUALITYLAYER_TEST_WORKERS: "1",
    })
    expect(result.code).toBe(0)
    const started = (await Bun.file(trace).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { kind: string; file: string })
      .filter((event) => event.kind === "start")
      .map((event) => event.file.replace("./tests/shards/", "").replace(".test.ts", ""))
    // beta 50, gamma 30, then delta and epsilon unknown (10 each, by name), then alpha 1.
    expect(started).toEqual(["beta", "gamma", "delta", "epsilon", "alpha"])
  } finally {
    rmSync(timings, { force: true })
  }
})

test.each([false, true])("budgets run alone once (%s)", async (fails) => {
  const quietFiles = ["tests/e2e/resource-budget.test.ts", "tests/e2e/serve-stream-close.test.ts"]
  for (const file of quietFiles) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), "")
  }
  const trace = join(root, `budget-${fails}.trace`)
  try {
    const result = await run(["tests/shards", ...quietFiles], {
      QL_PROCESS_TRACE: trace,
      QL_FAIL_SPEED: fails ? "1" : "0",
      QUALITYLAYER_TEST_WORKERS: "2",
      QUALITYLAYER_TEST_RETRIES: "1",
    })
    const events = (await Bun.file(trace).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
    const active = new Set<string>()
    const started: string[] = []
    const quiet = (file: string) => quietFiles.some((path) => file.endsWith(path))
    let parallel = 0
    for (const event of events) {
      if (event.kind === "start") {
        if (quiet(event.file)) expect([...active]).toEqual([])
        else expect([...active].some(quiet)).toBe(false)
        active.add(event.file)
        started.push(event.file)
        parallel = Math.max(parallel, active.size)
      } else active.delete(event.file)
    }
    expect(active.size).toBe(0)
    expect(started).toHaveLength(7)
    expect(new Set(started).size).toBe(7)
    expect(started.slice(-2).map((file) => quietFiles.find((path) => file.endsWith(path)))).toEqual(
      quietFiles,
    )
    expect(parallel).toBe(2)
    expect(result.code).toBe(fails ? 1 : 0)
    expect(result.output).not.toContain("RETRY")
    expect(readdirSync(join(root, "tmp"))).toEqual([])
  } finally {
    for (const file of quietFiles) rmSync(join(root, file), { force: true })
  }
})

test("test processes drop inherited Git routing while the tree build retains its namespace", async () => {
  const trace = join(root, "git-routing.trace")
  const result = await run(["tests/core"], {
    QL_GIT_TRACE: trace,
    GIT_DIR: "/ambient/git",
    GIT_WORK_TREE: "/ambient/work",
    GIT_INDEX_FILE: "/ambient/index",
  })
  expect(result.code).toBe(0)
  const calls = (await Bun.file(trace).text()).trim().split("\n")
  expect(calls).toContain("run build|/ambient/git|/ambient/work|/ambient/index")
  expect(calls).toContain("test --timeout|||")
})

test("directories and absolute paths select the requested suites", async () => {
  const result = await run(["./tests/core/", join(root, "tests/core/one.test.ts")])
  expect(result.code).toBe(0)
  expect(result.output.indexOf("Selected 1 test files")).toBeLessThan(result.output.indexOf("ok  "))
  expect(result.output).toContain("tests/core/one.test.ts")
  expect(result.output).toContain("across 1 files")
})

test("reference-task fixture suites are not a valid requested selection", async () => {
  const result = await run(["tests/core", "tests/release/reference-task"])
  expect(result.code).toBe(1)
  expect(result.output).toContain("no test files match: tests/release/reference-task")
})

const selected = (output: string) =>
  [...output.matchAll(/^ok\s+(\S+\.test\.ts)/gm)].map((match) => match[1] as string).sort()

test("four stable shards cover every selected test exactly once", async () => {
  const groups: string[][] = []
  for (let shard = 1; shard <= 4; shard++) {
    const args = ["--shard", `${shard}/4`, "tests/shards"]
    const first = await run(args)
    const again = await run(args)
    expect(first.code).toBe(0)
    expect(again.code).toBe(0)
    const own = selected(first.output)
    expect(own).toEqual(selected(again.output))
    groups.push(own)
  }
  const all = groups.flat()
  expect(new Set(all).size).toBe(all.length)
  expect(all.sort()).toEqual(
    ["alpha", "beta", "delta", "epsilon", "gamma"].map((name) => `tests/shards/${name}.test.ts`),
  )
})

test("splitting one shard covers exactly its parent files and leaves the other shards alone", async () => {
  async function group(shard: string): Promise<string[]> {
    const result = await run(["--shard", shard, "tests/shards"])
    expect(result.code).toBe(0)
    return selected(result.output)
  }
  const parent = await group("1/2")
  const other = await group("2/2")
  const first = await group("1/2:1/2")
  const second = await group("1/2:2/2")
  expect(await group("2/2")).toEqual(other)
  expect(first.length).toBeGreaterThan(0)
  expect(second.length).toBeGreaterThan(0)
  expect([...first, ...second].sort()).toEqual(parent)
  const split = [...first, ...second, ...other]
  expect(new Set(split).size).toBe(split.length)
  const all = await run(["tests/shards"])
  expect(all.code).toBe(0)
  expect(split.sort()).toEqual(selected(all.output))
})

test("empty valid shards succeed without broadening the requested test selection", async () => {
  const result = await run(["tests/core", "--shard", "4/4"])
  expect(result.code).toBe(0)
  expect(result.output).toContain("Selected 0 test files")
  expect(selected(result.output)).toEqual([])
})

test("invalid shard coordinates fail before building", async () => {
  for (const value of [
    "0/4",
    "5/4",
    "1/0",
    "1",
    "1/2.5",
    "4/12:",
    "4/12:3/2",
    "4/12:0/2",
    "4/12:1/2:1/2",
  ]) {
    const result = await run(["--shard", value, "tests/core"])
    expect(result.code).not.toBe(0)
    expect(result.output).toContain("invalid --shard")
    expect(result.output).not.toContain("ok  ")
  }
})

test("invalid worker limits fail before any build or test process", async () => {
  for (const value of ["", "0", "-1", "1.5", " 1", "1 ", "1e2", "NaN", "9007199254740992"]) {
    const trace = join(root, `invalid-workers-${encodeURIComponent(value)}.trace`)
    const result = await run(["tests/shards"], {
      QUALITYLAYER_TEST_WORKERS: value,
      QL_RUNNER_TRACE: trace,
    })
    expect(result.code).toBe(1)
    expect(result.output).toContain("invalid QUALITYLAYER_TEST_WORKERS")
    expect(await Bun.file(trace).exists()).toBe(false)
  }
})

test("explicit worker limits bound real fixture processes while completing every selected file once", async () => {
  for (const limit of [1, 2]) {
    const trace = join(root, `workers-${limit}.trace`)
    const argvTrace = join(root, `workers-${limit}-argv.trace`)
    const result = await run(["tests/shards"], {
      QUALITYLAYER_TEST_WORKERS: String(limit),
      QL_PROCESS_TRACE: trace,
      QL_RUNNER_TRACE: argvTrace,
    })
    expect(result.code).toBe(0)
    const testCalls = (await Bun.file(argvTrace).text())
      .trim()
      .split("\n")
      .filter((line) => line.startsWith("test "))
      .map((line) => line.split(" "))
    expect(testCalls).toHaveLength(5)
    for (const args of testCalls)
      expect(args[args.indexOf("--max-concurrency") + 1]).toBe(String(limit))
    const events = (await Bun.file(trace).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { kind: string; file: string; pid: number })
    const active = new Set<number>()
    let maximum = 0
    for (const event of events) {
      if (event.kind === "start") active.add(event.pid)
      else expect(active.delete(event.pid)).toBe(true)
      maximum = Math.max(maximum, active.size)
    }
    expect(maximum).toBe(limit)
    expect(active.size).toBe(0)
    expect(
      events
        .filter((event) => event.kind === "start")
        .map((event) => event.file)
        .sort(),
    ).toEqual(
      ["alpha", "beta", "delta", "epsilon", "gamma"].map(
        (name) => `./tests/shards/${name}.test.ts`,
      ),
    )
    expect(result.output).toContain("5 pass, 0 fail across 5 files")
  }
})

test("a failed file's diagnostics reach the live log before remaining files finish, without a second dump", async () => {
  const trace = join(root, "streaming.trace")
  const child = Bun.spawn([process.execPath, join(root, "scripts/test.ts"), "tests/shards"], {
    cwd: root,
    env: {
      PATH: join(root, "bin"),
      HOME: root,
      TMPDIR: join(root, "tmp"),
      QUALITYLAYER_TEST_WORKERS: "1",
      QL_PROCESS_TRACE: trace,
      QL_FAIL_ALPHA: "1",
      QL_TEST_DELAY: "300",
    },
    stdout: "pipe",
    stderr: "pipe",
  })
  let output = ""
  const reading = (async () => {
    const decoder = new TextDecoder()
    for await (const chunk of child.stdout) output += decoder.decode(chunk, { stream: true })
  })()
  const errors = new Response(child.stderr).text()
  const deadline = Date.now() + 20_000
  while (!output.includes("fixture assertion failed") && Date.now() < deadline) await Bun.sleep(10)
  const streamed = output.includes("fixture assertion failed")
  const finishedAtDiagnosis = (await Bun.file(trace).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { kind: string })
    .filter((event) => event.kind === "end").length
  const code = await child.exited
  await reading
  expect(await errors).toBe("")
  expect(streamed).toBe(true)
  expect(finishedAtDiagnosis).toBeLessThan(5)
  expect(code).toBe(1)
  expect(output.match(/fixture assertion failed/g)).toHaveLength(1)
  expect(output).toContain("4 pass, 1 fail across 5 files")
})

test("-t and --test-name-pattern select tests by name and reach every bun test process", async () => {
  for (const flags of [
    ["-t", "Scenario 1"],
    ["--test-name-pattern", "Scenario 1"],
    ["--test-name-pattern=Scenario 1"],
  ]) {
    const trace = join(root, `pattern-${flags.length}-${flags[0]?.length}.trace`)
    const result = await run(["tests/core/one.test.ts", ...flags], { QL_RUNNER_TRACE: trace })
    expect(result.code).toBe(0)
    expect(result.output).toContain("Selected 1 test files")
    const calls = (await Bun.file(trace).text()).trim().split("\n")
    const timeout = "180000"
    const concurrency = Math.max(2, Math.min(8, Math.floor(cpus().length / 2)))
    expect(calls).toContain(
      `test --timeout ${timeout} --max-concurrency ${concurrency} --test-name-pattern Scenario 1 --preload ${join(realpathSync(root), "scripts/test-ui-preload.ts")} ./tests/core/one.test.ts`,
    )
  }
})

test("a name pattern with no value is refused before anything runs", async () => {
  const result = await run(["tests/core/one.test.ts", "-t"], { QL_REJECT_BUILD: "1" })
  expect(result.code).toBe(1)
  expect(result.output).toContain("-t needs a test name")
  expect(result.output).not.toContain("forbidden-rebuild")
})

test("failed filenames and diagnostics survive a truncated stream and temp cleanup", async () => {
  const result = await run(["tests/shards"], {
    QL_PROCESS_TRACE: join(root, "durable-report.trace"),
    QL_FAIL_ALPHA: "1",
    QUALITYLAYER_TEST_WORKERS: "1",
  })
  expect(result.code).toBe(1)
  const summary = result.output.slice(result.output.lastIndexOf("Failed files ("))
  expect(summary).toContain("tests/shards/alpha.test.ts (1 fail)")
  expect(summary).toContain("4 pass, 1 fail across 5 files")
  const report = /^Report: (.+)$/m.exec(summary)?.[1]
  expect(report).toBeDefined()
  expect(report).toStartWith(realpathSync(join(root, "dist", "test-runs")))
  const saved = await Bun.file(String(report)).text()
  expect(saved).toContain("FAIL tests/shards/alpha.test.ts")
  // How the process ended leads its output, so a crash with nothing printed still says something.
  expect(saved).toMatch(/──── FAIL tests\/shards\/alpha\.test\.ts ────\nexit \d+\n/)
  expect(saved).toContain("fixture assertion failed: expected actual work")
  expect(saved).toContain("4 pass, 1 fail across 5 files")
  expect(readdirSync(join(root, "tmp"))).toEqual([])
})

test("transient cleanup locks retry, while persistent cleanup preserves the original test evidence", async () => {
  const worker = join(root, "scripts/test-worker.ts")
  const original = readFileSync(worker, "utf8")
  const trace = join(root, "cleanup-attempts.trace")
  const instrumented = original.replace(
    'import { existsSync, readdirSync, rmSync } from "node:fs"',
    `import { existsSync, readdirSync, readFileSync, rmSync as actualRmSync, writeFileSync } from "node:fs"
function rmSync(path: string, options?: Parameters<typeof actualRmSync>[1]) {
  if (String(path).match(/[\\\\/]f[\\\\/]\\d+$/)) {
    const trace = process.env.QL_CLEANUP_TRACE!
    const count = Number(existsSync(trace) ? readFileSync(trace, "utf8") : "0") + 1
    writeFileSync(trace, String(count))
    if (count <= Number(process.env.QL_CLEANUP_LOCKS)) throw Object.assign(new Error("fixture locked"), { code: "EPERM" })
  }
  return actualRmSync(path, options)
}`,
  )
  expect(instrumented).not.toBe(original)
  writeFileSync(worker, instrumented)
  try {
    const transient = await run(["tests/core/one.test.ts"], {
      QL_CLEANUP_TRACE: trace,
      QL_CLEANUP_LOCKS: "2",
    })
    expect(transient.code).toBe(0)
    expect(readFileSync(trace, "utf8")).toBe("3")
    rmSync(trace)
    const lockedPass = await run(["tests/core/one.test.ts"], {
      QL_CLEANUP_TRACE: trace,
      QL_CLEANUP_LOCKS: "100",
      CI: "1",
      QL_PROCESS_TRACE: join(root, "cleanup-pass-process.trace"),
    })
    expect(lockedPass.code).toBe(1)
    expect(lockedPass.output).toContain("1 pass, 0 fail")
    expect(lockedPass.output).toContain("temp cleanup failed: EPERM")
    expect(Number(readFileSync(trace, "utf8"))).toBeLessThanOrEqual(12)
    rmSync(trace)
    const persistent = await run(["tests/shards/alpha.test.ts"], {
      QL_CLEANUP_TRACE: trace,
      QL_CLEANUP_LOCKS: "100",
      QL_FAIL_ALPHA: "1",
      CI: "1",
      QL_PROCESS_TRACE: join(root, "cleanup-fail-process.trace"),
    })
    expect(persistent.code).toBe(1)
    expect(Number(readFileSync(trace, "utf8"))).toBeLessThanOrEqual(12)
    expect(persistent.output).toContain("fixture assertion failed: expected actual work")
    expect(persistent.output).toContain("temp cleanup failed: EPERM")
    expect(persistent.output).toContain("Failed files (1)")
    const report = /^Report: (.+)$/m.exec(persistent.output)?.[1]
    expect(report).toBeDefined()
    expect(await Bun.file(String(report)).text()).toContain("temp cleanup failed: EPERM")
  } finally {
    writeFileSync(worker, original)
    rmSync(trace, { force: true })
  }
})

test("run reports keep ten newest logs and preserve unrelated files", async () => {
  const reports = join(root, "dist", "test-runs")
  rmSync(reports, { recursive: true, force: true })
  mkdirSync(reports, { recursive: true })
  for (let i = 0; i < 12; i++)
    writeFileSync(join(reports, `2000-01-${String(i + 1).padStart(2, "0")}.log`), "old report")
  writeFileSync(join(reports, "notes.txt"), "keep me")
  const result = await run(["tests/core"], { QL_LEAK: "1" })
  expect(result.code).toBe(1)
  const report = /^Report: (.+)$/m.exec(result.output)?.[1]
  expect(report).toBeDefined()
  expect(await Bun.file(String(report)).text()).toContain("LEAK tests/core/one.test.ts")
  expect(readdirSync(reports).filter((name) => name.endsWith(".log"))).toHaveLength(10)
  expect(existsSync(join(reports, "2000-01-03.log"))).toBe(false)
  expect(existsSync(join(reports, "2000-01-04.log"))).toBe(true)
  expect(await Bun.file(join(reports, "notes.txt")).text()).toBe("keep me")
  expect(readdirSync(join(root, "tmp"))).toEqual([])
})

test("private binary source stays fixed when the original changes during build and real test failures stay failed", async () => {
  const input = join(root, "src", "snapshot-input.ts")
  const css = join(root, "src", "server", "ui", "app.css.bundle")
  const trace = join(root, "copy-source.trace")
  mkdirSync(dirname(css), { recursive: true })
  writeFileSync(input, "the captured working input\n")
  writeFileSync(css, "original shared CSS")
  try {
    const result = await run(["tests/shards/alpha.test.ts"], {
      QL_BUILD_COPY_TRACE: trace,
      QL_PROCESS_TRACE: join(root, "source-workers.trace"),
      QL_ORIGINAL_BUILD_INPUT: input,
      QL_FAIL_ALPHA: "1",
      QUALITYLAYER_TEST_RETRIES: "0",
    })
    expect(result.code, result.output).toBe(1)
    expect(result.output).toContain("fixture assertion failed: expected actual work")
    expect(result.output).toContain("original build inputs moved after-build")
    const copy = JSON.parse(readFileSync(trace, "utf8").trim())
    expect(copy.cwd).not.toBe(root)
    expect(copy.input).toBe("the captured working input\n")
    expect(readFileSync(css, "utf8")).toBe("original shared CSS")
    const receipt = /^Outcomes: (.+)$/m.exec(result.output)?.[1]
    expect(receipt).toBeDefined()
    const saved = JSON.parse(readFileSync(String(receipt), "utf8"))
    expect(saved.state).toBe("failed")
    expect(saved.buildSource).toMatchObject({
      mode: "private-binary-build-source",
      tests: "live-source",
      dependencies: "borrowed-node-modules",
    })
    expect(saved.buildSource.digest).toMatch(/^[a-f0-9]{64}$/)
    expect(saved.sourceDrift[0]).toMatchObject({
      phase: "after-build",
      observation: { paths: ["qualitylayer/src/snapshot-input.ts"], total: 1 },
    })
    expect(existsSync(copy.cwd)).toBe(false)
  } finally {
    rmSync(join(root, "src/server"), { recursive: true, force: true })
    rmSync(trace, { force: true })
    rmSync(join(root, "source-workers.trace"), { force: true })
  }
})

test("a private compile failure is an incomplete build with original output and no started tests", async () => {
  const result = await run(["tests/core"], { QL_REJECT_BUILD: "1" })
  expect(result.code).toBe(1)
  expect(result.output).toContain("INCOMPLETE BUILD")
  const receipt = /Outcomes: (.+)/.exec(result.output)?.[1]
  expect(receipt).toBeDefined()
  const saved = JSON.parse(readFileSync(String(receipt), "utf8"))
  expect(saved.state).toBe("incomplete")
  expect(saved.results).toEqual([])
  expect(saved.unrun).toEqual(["tests/core/one.test.ts"])
  expect(saved.buildIssue.code).toBe("build_failed")
  expect(readFileSync(saved.buildIssue.log, "utf8")).toContain("forbidden-rebuild")
})
