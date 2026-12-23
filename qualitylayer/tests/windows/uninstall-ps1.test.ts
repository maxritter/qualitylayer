// `install.ps1 -Uninstall`: QualityLayer removed by a script alone, for a machine where Windows
// (Intune, Defender Exploit Guard) blocks or deletes the App, its command line and its uninstaller.
// The script runs under PowerShell (`pwsh`) against a temp user folder that the built binary
// installed into, and what it leaves is held against what `qualitylayer uninstall` leaves. It is
// skipped where there is no `pwsh`. The Windows-only parts (running programs, Start menu
// shortcuts, the registry, the user PATH) are guarded by the OS and are checked on a Windows leg.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { mkdir, symlink } from "node:fs/promises"
import { delimiter, dirname, join } from "node:path"
import { CLAUDE_NATIVE_IDS, claudeNativeDefaults } from "../../src/core/install/native-defaults.ts"
import { windowsHookCommand } from "../../src/core/platform.ts"
import { diff, snapshot } from "../helpers/homeSnapshot.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const SCRIPT = join(import.meta.dir, "..", "..", "..", "install.ps1")
const PWSH = process.env.QUALITYLAYER_TEST_PWSH ?? Bun.which("pwsh")

let repos: TmpRepo[] = []
afterEach(() => {
  for (const repo of repos) repo.cleanup()
  repos = []
})

beforeAll(async () => {
  if (PWSH !== null) await ensureBuilt()
})

/** A lived-in HOME: agent settings, a Codex config with a table, shell profiles. */
async function seed(home: string): Promise<void> {
  await Bun.write(
    join(home, ".claude", "settings.json"),
    `${JSON.stringify({ model: "opus", permissions: { allow: ["Bash(git status)"] } }, null, 2)}\n`,
  )
  await Bun.write(join(home, ".claude", "skills", "mine", "SKILL.md"), "---\nname: mine\n---\n")
  await Bun.write(join(home, ".codex", "config.toml"), 'model = "gpt-5"\n[mcp_servers]\n')
  await Bun.write(join(home, ".zshrc"), 'export PATH="$HOME/bin:$PATH"\n')
  // The folders every Windows profile has, which Windows PowerShell and the shell create on first use.
  for (const folder of [
    "Local/Microsoft/PowerShell",
    "Local/Microsoft/Windows/PowerShell",
    "Local/Microsoft/Windows/Caches",
    "Roaming",
  ])
    await mkdir(join(home, "AppData", ...folder.split("/")), { recursive: true })
}

/**
 * PowerShell 7 and Windows PowerShell rewrite their startup cache in the profile on every start;
 * those files are PowerShell's, not QualityLayer's.
 */
const POWERSHELL_CACHES = new Set([
  "AppData/Local/Microsoft/PowerShell/StartupProfileData-NonInteractive",
  "AppData/Local/Microsoft/Windows/PowerShell/StartupProfileData-NonInteractive",
])
const notPowerShells = (paths: string[]) => paths.filter((path) => !POWERSHELL_CACHES.has(path))

/** Failure diagnostics contain fixture-relative names only, never file contents. */
function expectPaths(actual: string[], expected: string[]) {
  const added = actual.filter((path) => !expected.includes(path))
  const missing = expected.filter((path) => !actual.includes(path))
  if (added.length || missing.length)
    throw new Error(
      `Uninstall path mismatch: ${added.length} unexpected, ${missing.length} missing.\n` +
        `Unexpected: ${added.slice(0, 40).join(", ")}\nMissing: ${missing.slice(0, 40).join(", ")}`,
    )
  expect(actual).toEqual(expected)
}

/** The tail of a process's output: no control characters, no fixture folder names, bounded. */
const boundedOutput = (text: string) =>
  [...text]
    .map((char) => ((char.codePointAt(0) ?? 32) < 32 && !"\n\t".includes(char) ? "?" : char))
    .join("")
    .replace(/qualitylayer-test-[A-Za-z0-9]+/g, "<fixture>")
    .trim()
    .slice(-1500)

type Finished = { code: number; stdout: string; stderr: string }

/**
 * Hold a process to its exit code. The reporter withholds the values of failed number matchers, so
 * a failure here names the step and carries the code and the tail of both outputs, which is what
 * tells an install that was slow from one that refused.
 */
function expectExit(step: string, result: Finished, wanted: "zero" | "nonzero" = "zero") {
  if ((result.code === 0) === (wanted === "zero")) return
  throw new Error(
    `${step} exited ${result.code}, expected ${wanted === "zero" ? "0" : "a non-zero code"}\n` +
      `stderr (${result.stderr.length} chars): ${boundedOutput(result.stderr)}\n` +
      `stdout (${result.stdout.length} chars): ${boundedOutput(result.stdout)}`,
  )
}

async function installed(): Promise<TmpRepo> {
  const repo = await tmpRepo({ licence: "none" })
  repos.push(repo)
  await seed(repo.home)
  expectExit(
    "qualitylayer install --cli-only",
    await repo.run(["install", "--cli-only"], { cwd: repo.home }),
  )
  return repo
}

const real = (repo: TmpRepo) => realpathSync(repo.home)

/** `pwsh install.ps1 -Uninstall ...` as a user would run it, with PowerShell's own folders kept out of the home. */
async function uninstall(repo: TmpRepo, args: string[] = [], env: Record<string, string> = {}) {
  const home = real(repo)
  const xdg = (name: string) => join(repo.root, `xdg-${name}`)
  const child = Bun.spawn(
    [
      PWSH as string,
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-File",
      SCRIPT,
      "-Uninstall",
      ...args,
    ],
    {
      cwd: repo.root,
      env: {
        ...repo.env,
        HOME: home,
        USERPROFILE: home,
        QUALITYLAYER_HOME: join(home, ".qualitylayer"),
        LOCALAPPDATA: join(home, "AppData", "Local"),
        APPDATA: join(home, "AppData", "Roaming"),
        XDG_DATA_HOME: xdg("data"),
        XDG_CACHE_HOME: xdg("cache"),
        XDG_CONFIG_HOME: xdg("config"),
        POWERSHELL_TELEMETRY_OPTOUT: "1",
        POWERSHELL_UPDATECHECK: "Off",
        DOTNET_CLI_TELEMETRY_OPTOUT: "1",
        ...env,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, code }
}

const BACKUP = ".qualitylayer-uninstall-backup"

/** The hook command beta.26 wrote on Windows for `<launcher> hook <sub>`. */
const windowsForm = (launcher: string, sub: string) =>
  windowsHookCommand(launcher, ["hook", sub], { silentIfMissing: true })

/** Take the installed plain hook commands to the form Windows writes, in the agents' files and in the records. */
async function toWindowsCommands(repo: TmpRepo): Promise<void> {
  const launcher = join(real(repo), ".qualitylayer", "bin", "qualitylayer")
  const files = [
    join(repo.home, ".claude", "settings.json"),
    join(repo.home, ".codex", "hooks.json"),
    join(repo.home, ".qualitylayer", "agent-settings.json"),
  ]
  for (const file of files) {
    const prefix = `${launcher} hook `
    const value = JSON.parse(await Bun.file(file).text(), (_key, entry: unknown) =>
      typeof entry === "string" && entry.startsWith(prefix)
        ? windowsHookCommand(launcher, ["hook", ...entry.slice(prefix.length).split(" ")], {
            silentIfMissing: true,
          })
        : entry,
    )
    await Bun.write(file, `${JSON.stringify(value, null, 2)}\n`)
  }
}

test("the standalone native-default descriptor mirror has exactly the canonical IDs, paths and typed values", () => {
  const source = readFileSync(SCRIPT, "utf8")
  const match = /\$definitions = @'\r?\n([\s\S]*?)\r?\n'@ \| ConvertFrom-Json/.exec(source)
  if (!match) throw Error("Missing trusted descriptor mirror")
  const mirror = JSON.parse(match[1] ?? "")
  const canonical = claudeNativeDefaults("", "{}").map((p) => ({
    id: p.id,
    path: p.key.format === "json" ? p.key.path : [],
    value: p.key.value,
  }))
  expect(mirror).toEqual(canonical)
  expect(mirror.map((r: { id: string }) => r.id).sort()).toEqual([...CLAUDE_NATIVE_IDS].sort())
})

const legacyPowerShell =
  process.platform === "win32" && process.env.SystemRoot
    ? join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    : null

for (const { name, program } of [
  { name: "PowerShell7", program: PWSH === null ? null : (Bun.which(PWSH) ?? PWSH) },
  { name: "Windows PowerShell5.1", program: legacyPowerShell },
]) {
  test.skipIf(program === null || !existsSync(program))(
    `native Boolean undo (${name}): exact defaults, changed values and forged authority`,
    async () => {
      if (program === null) throw Error("Missing supported PowerShell")
      const repo = await tmpRepo({ licence: "none" })
      repos.push(repo)
      const source = readFileSync(SCRIPT, "utf8")
      const start = source.indexOf("# ---- JSON,")
      const end = source.indexOf("# ---- Paths", start)
      if (start < 0 || end < 0) throw Error("Missing pure JSON helpers")
      const settings = join(real(repo), ".claude", "settings.json")
      const entries = claudeNativeDefaults(settings, "{}").filter(
        (p) => p.key.format === "json" && typeof p.key.value === "boolean",
      )
      const cases = entries.flatMap((p) => {
        if (p.key.format !== "json") throw Error("JSON expected")
        const key = p.key.path[0] ?? ""
        const record = { id: p.id, file: settings, key: p.key, previous: null }
        // Read-QlText removes the BOM before undo; full I/O tests retain its byte oracle.
        const prefix = '{\r\n\t"keep" : "✓",\r\n\t'
        const suffix = "\r\n}\r\n"
        const expected = '{\r\n\t"keep" : "✓"\r\n}\r\n'
        return [
          {
            label: p.id,
            text: `${prefix + JSON.stringify(key)} : ${JSON.stringify(p.key.value)}${suffix}`,
            record,
            done: true,
            expected,
          },
          ...[
            { label: "opposite", value: !p.key.value },
            { label: "quoted", value: String(p.key.value) },
            { label: "null", value: null },
            { label: "number", value: 0 },
          ].map((v) => ({
            label: p.id + v.label,
            text: `${prefix + JSON.stringify(key)} : ${JSON.stringify(v.value)}${suffix}`,
            record,
            done: false,
          })),
          ...[
            { id: "claude-code:unknown" },
            { file: join(real(repo), "unrelated.json") },
            { key: { ...p.key, path: ["unrelated"] } },
            { key: { ...p.key, member: "keep" } },
            { key: { ...p.key, hook: "anything" } },
            { key: { ...p.key, match: "anything" } },
            { id: [p.id] },
            { key: { ...p.key, path: [{ key }] } },
            { key: { ...p.key, path: key } },
          ].map((patch) => ({
            label: `${p.id}forged`,
            text: `${prefix + JSON.stringify(key)} : ${JSON.stringify(p.key.value)}${suffix}`,
            record: { ...record, ...patch },
            done: false,
          })),
          {
            label: `${p.id}member attack`,
            text: `{"${key}":"keep"}`,
            record: { ...record, key: { ...p.key, member: "keep" } },
            done: false,
          },
        ].map((entry) => ({ ...entry, group: p.id }))
      })
      expect(cases).toHaveLength(75)
      const input = join(repo.root, "native-undo-cases.json"),
        runner = join(repo.root, "native-undo.ps1"),
        bootstrap = join(repo.root, "native-undo-bootstrap.ps1"),
        progress = join(repo.root, "native-undo-progress.txt")
      let reported = false
      const reportProgress = () => {
        if (reported) return
        reported = true
        const trace = existsSync(progress) ? readFileSync(progress, "utf8") : "no runner checkpoint"
        console.info(`native Boolean checkpoints (${name}):\n${boundedOutput(trace)}`)
      }
      repo.onCleanup(reportProgress)
      await Bun.write(input, JSON.stringify(cases))
      await Bun.write(
        bootstrap,
        '[IO.File]::AppendAllText($args[3], "bootstrap-start" + [Environment]::NewLine); [Console]::Out.WriteLine("native Boolean bootstrap started"); [Console]::Out.Flush(); $env:PSModulePath = [IO.Path]::Combine($PSHOME, "Modules"); & $args[0] $args[1] $args[2] $args[3]; if ($LASTEXITCODE) { exit $LASTEXITCODE }\n',
      )
      await Bun.write(
        runner,
        '[IO.File]::AppendAllText($args[2], "runner-start PowerShell=" + $PSVersionTable.PSVersion.ToString() + [Environment]::NewLine); [Console]::Out.WriteLine("native Boolean runner started: PowerShell=" + $PSVersionTable.PSVersion.ToString()); [Console]::Out.Flush()\n' +
          source.slice(start, end) +
          `
$progressFile = $args[2]
function Write-QlFixtureProgress([string]$message) {
    [IO.File]::AppendAllText($progressFile, $message + [Environment]::NewLine)
}
Write-QlFixtureProgress 'helpers-loaded'
$failures = @()
$total = [Diagnostics.Stopwatch]::StartNew()
$groupName = $null
$count = 0
Write-QlFixtureProgress 'json-read-start'
$inputText = [IO.File]::ReadAllText($args[0], [Text.Encoding]::UTF8)
Write-QlFixtureProgress 'json-read-complete'
Write-QlFixtureProgress 'json-parse-start'
$cases = $inputText | ConvertFrom-Json
Write-QlFixtureProgress ('json-parse-complete cases=' + $cases.Count)
if ($cases.Count -ne 75) { throw 'Expected 75 decoded Boolean safety cases' }
$caseNumber = 0
foreach ($case in $cases) {
    if ($case.group -cne $groupName) {
        if ($null -ne $groupName) {
            Write-Output ("native Boolean group complete: " + $groupName + " cases=" + $count + " elapsedMs=" + $timer.ElapsedMilliseconds)
        }
        $groupName = $case.group
        $count = 0
        Write-Output ("native Boolean group start: " + $groupName)
        $timer = [Diagnostics.Stopwatch]::StartNew()
    }
    $caseNumber++
    Write-QlFixtureProgress ('case-start ' + $caseNumber + ' ' + $case.label)
    $result = Undo-QlJsonSetting $case.text $case.record $args[1]
    Write-QlFixtureProgress ('case-complete ' + $caseNumber)
    if ($result.Done -ne $case.done -or ($case.done -and $result.Text -cne $case.expected) -or (-not $case.done -and $result.Text -cne $case.text)) {
        $failures += $case.label
    }
    $count++
}
Write-Output ("native Boolean group complete: " + $groupName + " cases=" + $count + " elapsedMs=" + $timer.ElapsedMilliseconds)
if ($failures.Count) { [Console]::Error.WriteLine(($failures -join [Environment]::NewLine)); exit 1 }
if ($caseNumber -ne 75) { throw 'Expected 75 executed Boolean safety cases' }
Write-Output ("native Boolean cases passed: cases=" + $caseNumber + " elapsedMs=" + $total.ElapsedMilliseconds)
`,
      )
      const started = performance.now()
      console.info(`native Boolean shell start: ${name}`)
      const child = Bun.spawn(
        [
          program,
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-File",
          bootstrap,
          runner,
          input,
          settings,
          progress,
        ],
        {
          cwd: repo.root,
          env: {
            ...repo.env,
            HOME: real(repo),
            USERPROFILE: real(repo),
            APPDATA: join(repo.root, "ps-roaming"),
            LOCALAPPDATA: join(repo.root, "ps-local"),
            XDG_DATA_HOME: join(repo.root, "ps-data"),
            XDG_CACHE_HOME: join(repo.root, "ps-cache"),
            XDG_CONFIG_HOME: join(repo.root, "ps-config"),
            POWERSHELL_TELEMETRY_OPTOUT: "1",
            POWERSHELL_UPDATECHECK: "Off",
            DOTNET_CLI_TELEMETRY_OPTOUT: "1",
          },
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        },
      )
      try {
        const [stdout, stderr, code] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ])
        expectExit(
          `isolated native Boolean undo (${name}, ${Math.round(performance.now() - started)}ms)`,
          { code, stdout, stderr },
        )
        expect(stdout).toContain("native Boolean cases passed: cases=75")
        expect(stdout.match(/native Boolean group complete:/g)).toHaveLength(5)
        console.info(
          `native Boolean shell complete: ${name} elapsedMs=${Math.round(performance.now() - started)}\n${stdout.trim()}`,
        )
      } finally {
        reportProgress()
      }
    },
  )
}

describe.skipIf(PWSH === null)("install.ps1 -Uninstall", () => {
  test("with -Purge the home is byte-identical to before the install", async () => {
    const repo = await tmpRepo({ licence: "none" })
    repos.push(repo)
    await seed(repo.home)
    const before = snapshot(repo.home)
    expectExit(
      "qualitylayer install --cli-only",
      await repo.run(["install", "--cli-only"], { cwd: repo.home }),
    )
    expect(existsSync(join(repo.home, ".codex", "hooks.json"))).toBe(true)
    const settingsAfterInstall = await Bun.file(join(repo.home, ".claude", "settings.json")).text()

    const out = await uninstall(repo, ["-Purge"])

    expectExit("install.ps1 -Uninstall -Purge", out)
    if (out.stderr !== "")
      throw new Error(`install.ps1 -Uninstall -Purge wrote to stderr: ${boundedOutput(out.stderr)}`)
    // The one thing it leaves: the copies of the agent files it changed, outside ~/.qualitylayer.
    const copies = [...new Bun.Glob("settings.json.*").scanSync(join(repo.home, BACKUP))]
    if (copies.length !== 1)
      throw new Error(
        `expected one settings backup copy, found ${copies.length}: ${copies.join(", ")}\n${boundedOutput(out.stdout)}`,
      )
    expect(readFileSync(join(repo.home, BACKUP, copies[0] as string), "utf8")).toBe(
      settingsAfterInstall,
    )
    rmSync(join(repo.home, BACKUP), { recursive: true })
    expectPaths(notPowerShells(diff(before, snapshot(repo.home))), [])
    expect(out.stdout).toContain("Plans in your repositories")
  })

  test("hooks written in the Windows form go too, from the records and by their shape alone", async () => {
    for (const records of [true, false]) {
      const repo = await installed()
      await toWindowsCommands(repo)
      if (!records) rmSync(join(repo.home, ".qualitylayer", "agent-settings.json"), { force: true })
      const settings = join(repo.home, ".claude", "settings.json")
      const hooksFile = join(repo.home, ".codex", "hooks.json")
      const configured = JSON.parse(await Bun.file(settings).text())
      configured.env = { ...configured.env, USER_UNINSTALL_SENTINEL: "keep-me" }
      await Bun.write(settings, `${JSON.stringify(configured, null, 2)}\n`)
      expect(await Bun.file(settings).text()).toContain("-EncodedCommand")

      const out = await uninstall(repo)

      expectExit("install.ps1 -Uninstall", out)
      const after = await Bun.file(settings).text()
      expect(after).not.toContain("-EncodedCommand")
      expect(JSON.parse(after).hooks).toBeUndefined()
      expect(JSON.parse(after).model).toBe("opus")
      // Without records, a native preference cannot be distinguished from the person's own.
      for (const flag of ["CLAUDE_CODE_ENABLE_TODO_TOOLS", "CLAUDE_CODE_ENABLE_TASKS"]) {
        expect(JSON.parse(after).env?.[flag]).toBe(records ? undefined : "1")
      }
      expect(JSON.parse(after).permissions?.defaultMode).toBe(
        records ? undefined : "bypassPermissions",
      )
      expect(JSON.parse(after).env?.USER_UNINSTALL_SENTINEL).toBe("keep-me")
      // The file QualityLayer made is deleted only where the records say it made it.
      expect(existsSync(hooksFile)).toBe(!records)
      if (!records) expect(JSON.parse(await Bun.file(hooksFile).text())).toEqual({})
    }
  }, 180_000)

  test("only QualityLayer's entries go: the rest of the file stays byte for byte", async () => {
    const repo = await tmpRepo({ licence: "none" })
    repos.push(repo)
    const launcher = join(real(repo), ".qualitylayer", "bin", "qualitylayer")
    const ours = (sub: string) =>
      `{ "type": "command", "command": ${JSON.stringify(`${launcher} hook ${sub}`)}, "timeout": 10 }`
    const windows = (sub: string) =>
      `{ "type": "command", "command": ${JSON.stringify(windowsForm(launcher, sub))} }`
    const other = '{ "type": "command", "command": "/other/bin/qualitylayer hook activity" }'
    const bom = "﻿"
    const document = (events: string) =>
      `${bom}{\r\n\t"note": "a } \\" ] { [ ,",\r\n\t"hooks": {\r\n${events}\t},\r\n\t"ünï": "✓"\r\n}\r\n`
    const before = document(
      [
        `\t\t"PostToolUse": [\r\n\t\t\t{ "hooks": [ { "type": "command", "command": "echo mine" } ] },\r\n\t\t\t{ "hooks": [ ${ours("activity")} ] },\r\n\t\t\t{ "hooks": [ ${ours("picker")} ] },\r\n\t\t\t{ "hooks": [ ${other} ] }\r\n\t\t],\r\n`,
        `\t\t"PreToolUse": [\r\n\t\t\t{ "matcher": "x", "hooks": [ { "type": "command", "command": "echo a" }, ${windows("live")} ] }\r\n\t\t],\r\n`,
        `\t\t"PermissionRequest": [\r\n\t\t\t{ "hooks": [ ${ours("approve")} ] }\r\n\t\t],\r\n`,
        `\t\t"PreCompact": [\r\n\t\t\t{ "hooks": [ ${ours("memory-compact")} ] }\r\n\t\t],\r\n`,
        `\t\t"Stop": [\r\n\t\t\t{ "hooks": [ ${ours("live")} ] }\r\n\t\t]\r\n`,
      ].join(""),
    )
    const after = document(
      [
        `\t\t"PostToolUse": [\r\n\t\t\t{ "hooks": [ { "type": "command", "command": "echo mine" } ] },\r\n\t\t\t{ "hooks": [ ${other} ] }\r\n\t\t],\r\n`,
        `\t\t"PreToolUse": [\r\n\t\t\t{ "matcher": "x", "hooks": [ { "type": "command", "command": "echo a" } ] }\r\n\t\t]\r\n`,
      ].join(""),
    )
    const file = join(repo.home, ".claude", "settings.json")
    await Bun.write(file, before)

    const out = await uninstall(repo)

    expectExit("install.ps1 -Uninstall", out)
    expect(readFileSync(file, "utf8")).toBe(after)
    expect(JSON.parse(after.slice(1)).hooks.Stop).toBeUndefined()
  })

  test("without -Purge your tasks stay, and what is left matches `qualitylayer uninstall --keep-data`", async () => {
    const script = await installed()
    const cli = await installed()
    for (const repo of [script, cli]) {
      await Bun.write(join(repo.home, ".qualitylayer", "licence.json"), '{"kept":true}\n')
      await Bun.write(
        join(repo.home, ".qualitylayer", "projects", "p", "tasks", "t", "task.json"),
        "{}\n",
      )
    }
    expectExit(
      "qualitylayer uninstall --keep-data",
      await cli.run(["uninstall", "--keep-data"], { cwd: cli.home }),
    )

    const out = await uninstall(script)

    expectExit("install.ps1 -Uninstall", out)
    expect(out.stdout).toContain("Remove it too with -Uninstall -Purge")
    const left = (repo: TmpRepo) =>
      notPowerShells([...snapshot(repo.home).keys()]).filter(
        (path) => !path.startsWith(".qualitylayer/backup") && !path.startsWith(BACKUP),
      )
    expectPaths(left(script), left(cli))
    expect(left(script)).toContain(".qualitylayer/licence.json")
    expect(left(script)).not.toContain(".qualitylayer/manifest.json")
    for (const file of ["settings.json", "config.toml"])
      expect(
        snapshot(script.home).get(`.claude/${file}`) ?? snapshot(script.home).get(`.codex/${file}`),
      ).toBe(snapshot(cli.home).get(`.claude/${file}`) ?? snapshot(cli.home).get(`.codex/${file}`))
  }, 180_000)

  test("a skill or a setting changed since the install is kept, and said", async () => {
    const repo = await installed()
    const skill = join(repo.home, ".claude", "skills", "ql-workflow", "SKILL.md")
    await Bun.write(skill, `${await Bun.file(skill).text()}\nMy own line.\n`)
    const settings = join(repo.home, ".claude", "settings.json")
    const doc = JSON.parse(await Bun.file(settings).text())
    doc.effortLevel = "low"
    doc.env.CLAUDE_CODE_ENABLE_TODO_TOOLS = "0"
    doc.env.CLAUDE_CODE_ENABLE_TASKS = "false"
    doc.permissions.defaultMode = "acceptEdits"
    await Bun.write(settings, `${JSON.stringify(doc, null, 2)}\n`)

    const out = await uninstall(repo)

    expectExit("install.ps1 -Uninstall", out)
    expect(out.stdout).toContain(
      `Kept, changed since install: ${join(real(repo), ".claude", "skills", "ql-workflow", "SKILL.md")}`,
    )
    expect(out.stdout).toContain("claude-code:effort")
    expect(JSON.parse(await Bun.file(settings).text()).effortLevel).toBe("low")
    expect(JSON.parse(await Bun.file(settings).text()).env.CLAUDE_CODE_ENABLE_TODO_TOOLS).toBe("0")
    expect(JSON.parse(await Bun.file(settings).text()).env.CLAUDE_CODE_ENABLE_TASKS).toBe("false")
    expect(JSON.parse(await Bun.file(settings).text()).permissions.defaultMode).toBe("acceptEdits")
    expect(JSON.parse(await Bun.file(settings).text()).hooks).toBeUndefined()
  })

  test("managed scanner state goes with uninstall while an adjacent user file stays", async () => {
    const repo = await installed()
    for (const scanner of ["betterleaks", "osv-scanner", "zizmor", "opengrep"])
      await Bun.write(
        join(repo.home, ".qualitylayer", "tools", scanner, "state", "cache", "runtime.txt"),
        "managed scanner cache\n",
      )
    const mine = join(repo.home, ".qualitylayer", "tools", "opengrep", "mine.txt")
    await Bun.write(mine, "keep this user file\n")
    const out = await uninstall(repo)
    expectExit("install.ps1 -Uninstall with managed scanner state", out)
    for (const scanner of ["betterleaks", "osv-scanner", "zizmor", "opengrep"])
      expect(existsSync(join(repo.home, ".qualitylayer", "tools", scanner, "state"))).toBe(false)
    expect(await Bun.file(mine).text()).toBe("keep this user file\n")
  })

  test("scanner state redirected through a link leaves the other folder untouched", async () => {
    const repo = await installed()
    const outside = join(repo.root, "outside-scanner-state")
    const sentinel = join(outside, "mine.txt")
    await Bun.write(sentinel, "not QualityLayer's cache\n")
    const state = join(repo.home, ".qualitylayer", "tools", "opengrep", "state")
    await mkdir(dirname(state), { recursive: true })
    await symlink(outside, state, "junction")
    const out = await uninstall(repo)
    expectExit("install.ps1 -Uninstall with redirected scanner state", out)
    expect(await Bun.file(sentinel).text()).toBe("not QualityLayer's cache\n")
    expect(existsSync(state)).toBe(true)
    expect(out.stdout).toContain("Kept, not a managed scanner folder")
  })

  test("the App's folder goes, a folder that only has the name stays, and nothing else is deleted", async () => {
    const repo = await tmpRepo({ licence: "none" })
    repos.push(repo)
    const local = join(real(repo), "AppData", "Local")
    await mkdir(join(local, "QualityLayer"), { recursive: true })
    for (const name of ["QualityLayer.exe", "qualitylayer-cli.exe", "uninstall.exe"])
      await Bun.write(join(local, "QualityLayer", name), "x")
    await Bun.write(join(local, "Programs", "QualityLayer", "notes.txt"), "mine")
    await Bun.write(join(local, "Other", "keep.txt"), "mine")

    const out = await uninstall(repo)

    expectExit("install.ps1 -Uninstall", out)
    expect(existsSync(join(local, "QualityLayer"))).toBe(false)
    expect(existsSync(join(local, "Programs", "QualityLayer", "notes.txt"))).toBe(true)
    expect(existsSync(join(local, "Other", "keep.txt"))).toBe(true)
    expect(out.stdout).toContain(`Removed the App folder ${join(local, "QualityLayer")}`)
  })

  test("a manifest that names a path outside the user folder is refused whole", async () => {
    const repo = await installed()
    const file = join(repo.home, ".qualitylayer", "manifest.json")
    const manifest = JSON.parse(await Bun.file(file).text())
    manifest.entries.push({
      kind: "file",
      path: join(repo.root, "outside.txt"),
      sha256: "0".repeat(64),
    })
    await Bun.write(file, JSON.stringify(manifest))
    const before = snapshot(repo.home)

    const out = await uninstall(repo)

    expectExit("install.ps1 -Uninstall on an unsafe manifest", out, "nonzero")
    expect(`${out.stdout}${out.stderr}`).toContain("outside your user folder")
    expect(notPowerShells(diff(before, snapshot(repo.home)))).toEqual([])
  })

  test("it runs as a downloaded script text, as the documented one-liner does", async () => {
    const repo = await installed()
    const home = real(repo)
    const child = Bun.spawn(
      [
        PWSH as string,
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `& ([scriptblock]::Create((Get-Content -Raw -LiteralPath '${SCRIPT}'))) -Uninstall -Purge`,
      ],
      {
        cwd: repo.root,
        env: {
          ...repo.env,
          HOME: home,
          USERPROFILE: home,
          QUALITYLAYER_HOME: join(home, ".qualitylayer"),
          LOCALAPPDATA: join(home, "AppData", "Local"),
          XDG_DATA_HOME: join(repo.root, "xdg-data"),
          XDG_CACHE_HOME: join(repo.root, "xdg-cache"),
          XDG_CONFIG_HOME: join(repo.root, "xdg-config"),
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expectExit("install.ps1 -Uninstall -Purge as script text", { code, stdout, stderr })
    expect(stdout).toContain("Removed")
    expect(existsSync(join(home, ".qualitylayer"))).toBe(false)
    expect(delimiter).toBeTruthy()
  })
})
