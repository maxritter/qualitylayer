import { afterEach, beforeEach, expect, test } from "bun:test"
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { preflightTimeoutMs } from "../../scripts/preflight.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"

let root: string
let env: Record<string, string>
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ql-preflight-"))
  for (const path of ["qualitylayer", ".github/workflows", ".github/scripts", "bin", "home"])
    mkdirSync(join(root, path), { recursive: true })
  copyFileSync(
    join(import.meta.dir, "../../../.github/scripts/release-notes.sh"),
    join(root, ".github/scripts/release-notes.sh"),
  )
  fakeExecutable(join(root, "bin"), "gh", "process.exit(1)")
  env = { PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}`, HOME: join(root, "home") }
  writeFileSync(join(root, "qualitylayer/package.json"), '{"version":"12.0.0-beta.27"}')
  writeFileSync(join(root, ".github/workflows/qualitylayer-ci.yml"), 'bun-version: "1.4.2"\n')
  for (const args of [
    ["init", "-q"],
    ["config", "user.name", "Preflight"],
    ["config", "user.email", "preflight@qualitylayer.dev"],
    ["add", "."],
    ["commit", "-qm", "base"],
    ["tag", "v12.0.0-beta.26"],
  ]) {
    expect(Bun.spawnSync(["git", ...args], { cwd: root, env }).exitCode).toBe(0)
  }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function run() {
  const child = Bun.spawnSync(
    [process.execPath, join(import.meta.dir, "../../scripts/preflight.ts")],
    { cwd: join(root, "qualitylayer"), env, timeout: 10_000 },
  )
  return { code: child.exitCode, output: child.stdout.toString() + child.stderr.toString() }
}
function docker(body: string) {
  fakeExecutable(join(root, "bin"), "docker", body)
}
function notes() {
  fakeExecutable(
    join(root, "bin"),
    "gh",
    'console.log(JSON.stringify({tagName:"v12.0.0-beta.27",body:"### Fixed\\n- Release check."}))',
  )
}

test("preflight deadlines keep the default and require an explicit bounded decimal integer", () => {
  expect(preflightTimeoutMs({})).toBe(1_800_000)
  for (const value of ["1", "1800000", "7200000"])
    expect(preflightTimeoutMs({ QUALITYLAYER_PREFLIGHT_TIMEOUT_MS: value })).toBe(Number(value))
  for (const value of [
    "",
    "0",
    "-1",
    "1.5",
    " 1",
    "1 ",
    "Infinity",
    "word",
    "7200001",
    "9007199254740992",
  ])
    expect(() => preflightTimeoutMs({ QUALITYLAYER_PREFLIGHT_TIMEOUT_MS: value })).toThrow(
      "invalid QUALITYLAYER_PREFLIGHT_TIMEOUT_MS",
    )
})

test("invalid deadlines fail before mandatory tools execute", () => {
  notes()
  docker('console.error("unexpected docker execution"); process.exit(0)')
  env.QUALITYLAYER_PREFLIGHT_TIMEOUT_MS = "7200001"
  const failed = run()
  expect(failed.code).toBe(1)
  expect(failed.output).toContain("invalid QUALITYLAYER_PREFLIGHT_TIMEOUT_MS")
  expect(failed.output).not.toContain("unexpected docker execution")
})

test("Linux preflight provisions the real launcher toolchain in its isolated HOME and refuses a failed setup", () => {
  notes()
  const trace = join(root, "docker-setup.json")
  env.QL_DOCKER_SETUP = trace
  docker(`if(process.argv[2] === "info") process.exit(0);
    require("node:fs").writeFileSync(process.env.QL_DOCKER_SETUP, JSON.stringify(process.argv.slice(2)));
    process.exit(41);`)
  expect(run().code).toBe(1)
  const command = (JSON.parse(readFileSync(trace, "utf8")) as string[]).at(-1) ?? ""
  expect(command).toContain("build-essential")
  const packages =
    command.split("apt-get install -y -qq ")[1]?.split(" >/dev/null;")[0]?.split(/\s+/) ?? []
  // jq: the release workflow's CI-reuse decision reads the check runs with it (tests/private/build/ci-reuse.test.ts).
  for (const name of ["lsof", "procps", "jq"]) expect(packages).toContain(name)
  const start = command.indexOf("curl -fsSL --retry 3 https://sh.rustup.rs")
  const end = command.indexOf("bash /work/.github/workflows/scripts/setup-claude-code.sh")
  expect(start).toBeGreaterThan(0)
  expect(end).toBeGreaterThan(start)
  const setup = command
    .slice(start, end)
    .replaceAll("/tmp/ql-rustup-init.sh", join(root, "rustup.sh"))
  const setupLog = join(root, "rustup-args")
  const installer = '#!/bin/sh\nprintf "%s\\n" "$HOME" "$*" > "$QL_RUSTUP_ARGS"\nexit 37\n'
  fakeExecutable(
    join(root, "bin"),
    "curl",
    `require("node:fs").writeFileSync(process.argv[process.argv.indexOf("-o") + 1], ${JSON.stringify(installer)});`,
  )
  const failed = Bun.spawnSync(["sh", "-ec", setup], {
    env: { ...env, QL_RUSTUP_ARGS: setupLog },
  })
  expect(failed.exitCode).toBe(37)
  expect(readFileSync(setupLog, "utf8").split("\n")).toEqual([
    join(root, "home"),
    "-y --profile minimal --default-toolchain 1.99.0 --no-modify-path",
    "",
  ])
})

test("a live deadline fails even if termination returns zero; an adequate budget still runs hooks", () => {
  notes()
  docker(`if(process.argv[2]==="info") process.exit(0);
    process.on("SIGTERM",()=>process.exit(0));
    await Bun.sleep(1500);`)
  env.QUALITYLAYER_PREFLIGHT_TIMEOUT_MS = "1000"
  const expired = run()
  expect(expired.code).toBe(1)
  expect(expired.output).toContain("timed out after 1000ms")
  expect(expired.output).not.toContain("preflight passed")
  const hook = join(root, ".git/hooks/pre-commit")
  writeFileSync(hook, "#!/bin/sh\necho required-hook-refused\nexit 1\n")
  chmodSync(hook, 0o755)
  env.QUALITYLAYER_PREFLIGHT_TIMEOUT_MS = "3000"
  const refused = run()
  expect(refused.code).toBe(1)
  expect(refused.output).toContain("required-hook-refused")
  writeFileSync(hook, "#!/bin/sh\nexit 0\n")
  expect(run().output).toContain("preflight passed")
})

test.skipIf(process.platform === "win32")(
  "HEAD preflight runs the real hook across unchanged source, borrows sidecars, and rejects a type error",
  () => {
    notes()
    docker("process.exit(0)")
    const put = (path: string, text: string) => {
      const file = join(root, path)
      mkdirSync(join(file, ".."), { recursive: true })
      writeFileSync(file, text)
    }
    const compiler = join(import.meta.dir, "../../node_modules/.bin/tsc")
    put(".gitignore", "node_modules\nqualitylayer/node_modules\nqualitylayer/dist/\n")
    put(
      "qualitylayer/package.json",
      JSON.stringify({
        version: "12.0.0-beta.27",
        scripts: {
          typecheck: `${JSON.stringify(process.execPath)} ${JSON.stringify(compiler)} --noEmit --skipLibCheck --types bun src/ui/probe.ts`,
          lint: "bun -e 'process.exit(0)'",
          "test:budget": "bun -e 'process.exit(0)'",
          "check:cockpit": "bun -e 'process.exit(0)'",
          "check:overflow": "bun -e 'process.exit(0)'",
        },
      }),
    )
    put("qualitylayer/src/ui/probe.ts", 'const value: number = "wrong";\n')
    put("qualitylayer/app/src-tauri/Cargo.toml", '[package]\nname="probe"\nversion="1.0.0"\n')
    put(
      "qualitylayer/app/launcher/Cargo.toml",
      '[package]\nname="probe-launcher"\nversion="1.0.0"\n',
    )
    put(".github/workflows/probe.yml", "name: probe\n")
    put("probe.sh", "#!/bin/sh\nexit 0\n")
    put(
      ".github/hooks/pre-commit",
      readFileSync(join(import.meta.dir, "../../../.github/hooks/pre-commit"), "utf8"),
    )
    chmodSync(join(root, ".github/hooks/pre-commit"), 0o755)
    put(".github/scripts/check_source_policy.py", "import sys\nsys.exit(0)\n")
    for (const name of ["trivy", "shellcheck", "actionlint"])
      fakeExecutable(join(root, "bin"), name, "process.exit(0)")
    fakeExecutable(join(root, "bin"), "git-crypt", "process.exit(0)")
    fakeExecutable(
      join(root, "bin"),
      "cargo",
      `import {existsSync} from "node:fs"; import {resolve} from "node:path"; if(process.argv.includes("clippy")&&!existsSync(resolve(process.cwd(),"../../dist/app/binaries/qualitylayer-cli-aarch64-apple-darwin"))) { console.error("sidecar missing in HEAD snapshot");process.exit(1) }`,
    )
    symlinkSync(
      join(import.meta.dir, "../../node_modules"),
      join(root, "qualitylayer/node_modules"),
      "dir",
    )
    for (const args of [
      ["add", "."],
      ["commit", "-qm", "indexed source"],
    ])
      expect(Bun.spawnSync(["git", ...args], { cwd: root, env }).exitCode).toBe(0)
    expect(
      Bun.spawnSync(["git", "config", "core.hooksPath", ".github/hooks"], { cwd: root, env })
        .exitCode,
    ).toBe(0)
    // A normal unchanged commit scope skips the bad source. The explicit HEAD mode must not.
    const normal = Bun.spawnSync(["git", "hook", "run", "pre-commit"], {
      cwd: root,
      env,
      timeout: 10_000,
    })
    expect(normal.exitCode).toBe(0)
    env.SKIP_PRECOMMIT = "1"
    env.SKIP_TRIVY = "1"
    env.SKIP_IDENTITY_CHECK = "1"
    const failed = run()
    expect(failed.code).not.toBe(0)
    expect(failed.output).toContain("Type 'string' is not assignable to type 'number'")
    expect(failed.output).toContain("sidecar missing in HEAD snapshot")
    // The test's dependency fixture stays ignored; native release checks must use built sidecars.
    put(
      "qualitylayer/dist/app/binaries/qualitylayer-cli-aarch64-apple-darwin",
      "fixture dependency\n",
    )
    put("qualitylayer/src/ui/probe.ts", "const value: number = 1;\n")
    env.SKIP_PRECOMMIT = "0"
    env.SKIP_TRIVY = "0"
    env.SKIP_IDENTITY_CHECK = "0"
    for (const args of [
      ["add", "."],
      ["commit", "-qm", "valid indexed source"],
    ])
      expect(Bun.spawnSync(["git", ...args], { cwd: root, env }).exitCode).toBe(0)
    const passed = run()
    expect(passed.code).toBe(0)
    for (const category of [
      "qualitylayer (typecheck+lint)",
      "qualitylayer (release Cockpit and controls)",
      "app/launcher (fmt+clippy)",
      "app/src-tauri (fmt+clippy)",
      "shell scripts (shellcheck)",
      "workflows (actionlint)",
    ])
      expect(passed.output).toContain(category)
    expect(passed.output).toContain("preflight passed")
  },
)

test("a release version without GitHub draft notes fails before qualification", () => {
  const result = run()
  expect(result.code).not.toBe(0)
  expect(result.output).toContain("GitHub release v12.0.0-beta.27 has no usable notes")
})

test("Docker unavailable ends incomplete and never reports success", () => {
  notes()
  docker("process.exit(1)")
  const result = run()
  expect(result.code).not.toBe(0)
  expect(result.output.trim()).toEndWith("incomplete: the Linux suite could not run")
  expect(result.output).not.toContain("preflight passed")
})

test("a version not newer than the latest tag fails before Linux", () => {
  notes()
  expect(Bun.spawnSync(["git", "tag", "v12.0.0-beta.27"], { cwd: root, env }).exitCode).toBe(0)
  expect(run().output).toContain("must be newer than v12.0.0-beta.27")
})

test("Linux failure fails preflight, and successful Linux still runs hooks", () => {
  notes()
  docker('process.exit(process.argv[2] === "info" ? 0 : 4)')
  expect(run().code).not.toBe(0)
  docker("process.exit(0)")
  const hook = join(root, ".git/hooks/pre-commit")
  writeFileSync(hook, "#!/bin/sh\necho hook-refused\nexit 1\n")
  chmodSync(hook, 0o755)
  expect(run().output).toContain("hook-refused")
  writeFileSync(hook, "#!/bin/sh\nexit 0\n")
  const done = run()
  expect(done.code).toBe(0)
  expect(done.output).toContain("preflight passed")
})

test("preflight rejects invalid resource controls before invoking Linux or hooks", () => {
  notes()
  docker('console.error("unexpected docker execution"); process.exit(0)')
  for (const workers of ["", "0", "-1", "1.5", " 1", "9007199254740992"]) {
    env.QUALITYLAYER_TEST_WORKERS = workers
    const failed = run()
    expect(failed.code).toBe(1)
    expect(failed.output).toContain("invalid QUALITYLAYER_TEST_WORKERS")
    expect(failed.output).not.toContain("unexpected docker execution")
  }
  delete env.QUALITYLAYER_TEST_WORKERS
  env.QUALITYLAYER_PRECOMMIT_SERIAL = "yes"
  expect(run().output).toContain("invalid QUALITYLAYER_PRECOMMIT_SERIAL")
})

function schedulerFixture() {
  const put = (path: string, text: string) => {
    const file = join(root, path)
    mkdirSync(join(file, ".."), { recursive: true })
    writeFileSync(file, text)
  }
  put(".gitignore", "node_modules\nqualitylayer/node_modules\nqualitylayer/dist/\n*.trace\n")
  put("qualitylayer/src/ui/probe.ts", "export const fixture = true\n")
  put("qualitylayer/app/launcher/Cargo.toml", "[package]\n")
  put("qualitylayer/app/src-tauri/Cargo.toml", "[package]\n")
  put(".github/workflows/probe.yml", "name: probe\n")
  put("probe.sh", "#!/bin/sh\nexit 0\n")
  put(".github/scripts/check_source_policy.py", 'import os\nos.execvp("guard", ["guard"])\n')
  put(
    ".github/hooks/pre-commit",
    readFileSync(join(import.meta.dir, "../../../.github/hooks/pre-commit"), "utf8"),
  )
  chmodSync(join(root, ".github/hooks/pre-commit"), 0o755)
  mkdirSync(join(root, "qualitylayer/node_modules"))
  const trace = join(root, "scheduler.trace")
  env.QL_CHECK_TRACE = trace
  for (const name of ["bun", "cargo", "guard", "trivy", "shellcheck", "actionlint", "git-crypt"]) {
    fakeExecutable(
      join(root, "bin"),
      name,
      `
      import { appendFileSync } from "node:fs";
      const name = ${JSON.stringify(name)};
      const args = process.argv.slice(2);
      const event = kind => appendFileSync(process.env.QL_CHECK_TRACE, JSON.stringify({kind, name, args, pid: process.pid, workers: process.env.QUALITYLAYER_TEST_WORKERS, serial: process.env.QUALITYLAYER_PRECOMMIT_SERIAL}) + "\\n");
      event("start");
      await Bun.sleep(150);
      event("end");
      if (process.env.QL_FAIL_TOOL === name + ":" + args.slice(0, 2).join(" ")) {
        console.error("fixture mandatory check failed"); process.exit(23);
      }
    `,
    )
  }
  expect(Bun.spawnSync(["git", "add", "."], { cwd: root, env }).exitCode).toBe(0)
  expect(
    Bun.spawnSync(["git", "commit", "-qm", "fixture checks"], { cwd: root, env }).exitCode,
  ).toBe(0)
  expect(
    Bun.spawnSync(["git", "config", "core.hooksPath", ".github/hooks"], { cwd: root, env })
      .exitCode,
  ).toBe(0)
  env.QUALITYLAYER_PREFLIGHT_HEAD = "1"
  return trace
}

type CheckEvent = {
  kind: string
  name: string
  args: string[]
  pid: number
  workers?: string
  serial?: string
}
function checkEvents(trace: string): CheckEvent[] {
  return readFileSync(trace, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as CheckEvent)
}
function peakChecks(events: CheckEvent[]): number {
  const active = new Set<number>()
  let maximum = 0
  for (const event of events) {
    if (event.kind === "start") active.add(event.pid)
    else expect(active.delete(event.pid)).toBe(true)
    maximum = Math.max(maximum, active.size)
  }
  expect(active.size).toBe(0)
  return maximum
}

test.skipIf(process.platform === "win32")(
  "the real hook serializes every mandatory fixture check and still runs later checks after failure",
  () => {
    const trace = schedulerFixture()
    const hook = (extra: Record<string, string>) =>
      Bun.spawnSync(["git", "hook", "run", "pre-commit"], {
        cwd: root,
        env: { ...env, ...extra },
        timeout: 15_000,
      })
    const parallel = hook({})
    expect(parallel.exitCode).toBe(0)
    const parallelEvents = checkEvents(trace)
    expect(peakChecks(parallelEvents)).toBeGreaterThan(1)
    writeFileSync(trace, "")
    const serial = hook({ QUALITYLAYER_PRECOMMIT_SERIAL: "1", QUALITYLAYER_TEST_WORKERS: "1" })
    expect(serial.exitCode).toBe(0)
    const serialEvents = checkEvents(trace)
    expect(peakChecks(serialEvents)).toBe(1)
    const calls = (events: CheckEvent[]) =>
      events
        .filter((event) => event.kind === "start")
        .map((event) => `${event.name}:${event.args.join(" ")}`)
        .sort()
    expect(calls(serialEvents)).toEqual(calls(parallelEvents))
    expect(
      serialEvents
        .filter((event) => event.kind === "start")
        .map((event) =>
          ["shellcheck", "actionlint"].includes(event.name)
            ? event.name
            : `${event.name}:${event.args.slice(0, 2).join(" ")}`,
        ),
    ).toEqual([
      "bun:run typecheck",
      "bun:run lint",
      "bun:run check:cockpit",
      "bun:run check:overflow",
      "guard:",
      "cargo:fmt --check",
      "cargo:clippy --all-targets",
      "cargo:fmt --check",
      "cargo:clippy --all-targets",
      "shellcheck",
      "actionlint",
      "trivy:fs .",
    ])
    expect(serialEvents.every((event) => event.workers === "1" && event.serial === "1")).toBe(true)
    writeFileSync(trace, "")
    const failed = hook({ QUALITYLAYER_PRECOMMIT_SERIAL: "1", QL_FAIL_TOOL: "bun:run typecheck" })
    expect(failed.exitCode).toBe(1)
    const failedOutput = failed.stdout.toString() + failed.stderr.toString()
    expect(failedOutput).toContain("fixture mandatory check failed")
    expect(failedOutput).toContain("exit 1")
    expect(failedOutput).toContain("Fix the failed checks above, then retry the commit normally.")
    expect(failedOutput).not.toContain("--no-verify")
    expect(failedOutput).not.toContain("SKIP_PRECOMMIT")
    const afterFailure = checkEvents(trace)
    expect(peakChecks(afterFailure)).toBe(1)
    expect(calls(afterFailure)).toEqual(
      calls(serialEvents).filter((call) => !call.startsWith("bun:run lint")),
    )
  },
)

test.skipIf(process.platform === "win32")(
  "actual preflight forwards resource controls to Linux and serial HEAD hooks despite ambient skip defaults",
  () => {
    notes()
    const trace = schedulerFixture()
    const dockerTrace = join(root, "docker.trace")
    env.QL_DOCKER_TRACE = dockerTrace
    docker(
      'import {appendFileSync} from "node:fs"; appendFileSync(process.env.QL_DOCKER_TRACE, JSON.stringify(process.argv.slice(2)) + "\\n")',
    )
    Object.assign(env, {
      QUALITYLAYER_TEST_WORKERS: "1",
      QUALITYLAYER_PRECOMMIT_SERIAL: "1",
      QUALITYLAYER_PREFLIGHT_TIMEOUT_MS: "7200000",
      SKIP_PRECOMMIT: "1",
      SKIP_IDENTITY_CHECK: "1",
      SKIP_TRIVY: "1",
    })
    const passed = run()
    expect(passed.code).toBe(0)
    expect(passed.output).toContain("preflight passed")
    const dockerCalls = readFileSync(dockerTrace, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as string[])
    expect(dockerCalls[1]).toContain("QUALITYLAYER_TEST_WORKERS=1")
    expect(dockerCalls[1]).toContain("QUALITYLAYER_PRECOMMIT_SERIAL=1")
    const events = checkEvents(trace)
    expect(peakChecks(events)).toBe(1)
    expect(events.filter((event) => event.kind === "start")).toHaveLength(12)
    expect(events.every((event) => event.workers === "1" && event.serial === "1")).toBe(true)
  },
)

test.skipIf(process.platform === "win32")(
  "native mod setup pins the isolated executable and rejects an empty installer",
  () => {
    const installer =
      '#!/bin/sh\n[ "$1" = 2.1.357 ] || exit 1\nmkdir -p "$HOME/.local/share/claude/versions"\nprintf "#!/bin/sh\\nprintf \'2.1.357 (Claude Code)\\\\n\'\\n" > "$HOME/.local/share/claude/versions/2.1.357"\nchmod +x "$HOME/.local/share/claude/versions/2.1.357"\n'
    fakeExecutable(
      join(root, "bin"),
      "curl",
      `import { writeFileSync } from "node:fs"; writeFileSync(process.argv[process.argv.indexOf("-o") + 1], process.env.QL_EMPTY_INSTALLER === "1" ? "" : ${JSON.stringify(installer)});`,
    )
    const home = join(root, "native-home")
    const githubEnv = join(root, "github-env")
    const command = [
      "bash",
      join(import.meta.dir, "../../../.github/workflows/scripts/setup-claude-code.sh"),
      home,
    ]
    const setup = Bun.spawnSync(command, { env: { ...env, GITHUB_ENV: githubEnv } })
    expect(setup.exitCode).toBe(0)
    expect(setup.stdout.toString()).toContain("2.1.357 (Claude Code)")
    expect(Bun.file(githubEnv).size).toBeGreaterThan(0)
    const empty = Bun.spawnSync(command, { env: { ...env, QL_EMPTY_INSTALLER: "1" } })
    expect(empty.exitCode).not.toBe(0)
    expect(empty.stderr.toString()).toContain("installer was empty")
  },
)
