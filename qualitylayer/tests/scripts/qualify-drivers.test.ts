import { expect, test } from "bun:test"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join, resolve } from "node:path"
import { runInNewContext } from "node:vm"
import { sandboxRequest } from "../../scripts/qualify-codex-sandbox.ts"
import { qualificationDeadline } from "../../scripts/qualify-deadline.ts"
import { iosProject, iosScheme } from "../../scripts/qualify-ios.ts"
import {
  linuxDriverCommand,
  linuxPrerequisiteCommand,
  linuxWorkspaceMetadata,
} from "../../scripts/qualify-linux.ts"
import {
  NATIVE_OBSERVER,
  type NativeObservation,
  nativeInputChecks,
  nativeResizeBaseline,
  nativeResizeReceipt,
  observationFrames,
  type ResizeEvent,
  type ResizeGeometry,
  type ResizeTrace,
} from "../../scripts/qualify-native-observer.ts"
import {
  qualificationFakeSource,
  qualificationGlyphFixture,
  qualificationRequest,
  qualificationRun,
  qualificationViewUrl,
} from "../../scripts/qualify-start-response.ts"
import {
  nativeDriverOutputMetadata,
  qualificationCookies,
  qualificationInputVerdict,
  qualificationServerLock,
  qualificationSourceStatus,
  qualificationSourceStatusMetadata,
} from "../../scripts/qualify-terminal.ts"
import { stopOwnedSubprocess } from "../../src/core/platform.ts"
import { encodeFrame } from "../../src/core/run/protocol.ts"
import { realCtx } from "../../src/ctx.ts"
import { sessionAuthority } from "../../src/server/guard.ts"
import type { Lock } from "../../src/server/lock.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Sessions } from "../../src/server/sessions.ts"
import { Hub } from "../../src/server/watch.ts"
import { TERMINAL_FONTS } from "../../src/ui/agent-window/fonts.ts"
import { admitted } from "../helpers/admission.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { removeOwnedFixtureDirectory } from "../helpers/tmpRepo.ts"

type OwnedChild = Pick<Bun.Subprocess, "kill" | "exited">

test("source status distinguishes clean, changed, exit, signal and timeout outcomes", () => {
  const clean = { exitCode: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }
  expect(qualificationSourceStatusMetadata(clean)).toMatchObject({
    dirtySource: false,
    state: "clean",
    exitCode: 0,
    signal: null,
    timedOut: null,
    timeoutMs: 5000,
    changedPaths: [],
  })
  expect(
    qualificationSourceStatusMetadata({ ...clean, stdout: Buffer.from(" M src/main.ts\0") }),
  ).toMatchObject({
    dirtySource: true,
    state: "changed",
    observedChanges: 1,
    changedPaths: [{ status: " M", path: "src/main.ts" }],
  })
  expect(qualificationSourceStatusMetadata({ ...clean, exitCode: 128 })).toMatchObject({
    dirtySource: true,
    state: "error",
    exitCode: 128,
    observedChanges: 0,
  })
  expect(
    qualificationSourceStatusMetadata({
      ...clean,
      exitCode: -1,
      signalCode: "SIGTERM",
      exitedDueToTimeout: true,
    }),
  ).toMatchObject({
    dirtySource: true,
    state: "error",
    signal: "SIGTERM",
    timedOut: true,
    timeoutMs: 5000,
  })
})

test("source status keeps literal quoted and renamed paths but excludes unsafe or malformed records", () => {
  const result = qualificationSourceStatusMetadata({
    exitCode: 0,
    stdout: Buffer.from(
      ' M src/a "quoted" 日本語.ts\0R  src/new name.ts\0src/old name.ts\0?? ../outside\0?? /absolute\0?? C:\\private\0?? line\nbreak\0not-a-status secret\0 M partial',
    ),
    stderr: Buffer.from("private-error-body"),
  })
  expect(result.changedPaths).toEqual([
    { status: " M", path: 'src/a "quoted" 日本語.ts' },
    { status: "R ", path: "src/new name.ts", from: "src/old name.ts" },
  ])
  expect(result.observedChanges).toBe(2)
  expect(result.invalidRecords).toBe(6)
  expect(JSON.stringify(result)).not.toContain("private-error-body")
  expect(JSON.stringify(result)).not.toContain("outside")
  expect(JSON.stringify(result)).not.toContain("secret")
})

test("source status caps path count, individual paths and captured output without retaining bodies", () => {
  const many = qualificationSourceStatusMetadata({
    exitCode: 0,
    stdout: Buffer.from(Array.from({ length: 200 }, (_, n) => `?? src/file-${n}.ts\0`).join("")),
    stderr: Buffer.alloc(0),
  })
  expect(many.changedPaths).toHaveLength(64)
  expect(many.omittedChanges).toBe(136)
  const capped = qualificationSourceStatusMetadata({
    exitCode: 1,
    exitedDueToMaxBuffer: true,
    stdout: Buffer.from(`?? ${"x".repeat(513)}\0?? source/${"y".repeat(100)}\0`.repeat(1000)),
    stderr: Buffer.from("private-error-body".repeat(5000)),
  })
  expect(capped.captureTruncated).toBe(true)
  expect(capped.outputLimitExceeded).toBe(true)
  expect(capped.state).toBe("error")
  expect(capped.capturedStdoutBytes).toBeLessThanOrEqual(65536)
  expect(capped.capturedStderrBytes).toBeLessThanOrEqual(65536)
  expect(capped.changedPaths.every((entry) => Buffer.byteLength(entry.path) <= 512)).toBe(true)
  expect(Buffer.byteLength(JSON.stringify(capped))).toBeLessThan(20000)
  expect(JSON.stringify(capped)).not.toContain("private-error-body")
})

test("source status reads real Git NUL paths without display quoting or file contents", async () => {
  await withOwnedFixture("ql-source-real-git-", async (root) => {
    const env = { ...process.env, HOME: root, USERPROFILE: root, GIT_CONFIG_NOSYSTEM: "1" }
    expect(Bun.spawnSync(["git", "init", "-q", root], { env }).exitCode).toBe(0)
    expect(qualificationSourceStatus(root, env)).toMatchObject({
      dirtySource: false,
      state: "clean",
    })
    writeFileSync(join(root, "space 日本語.txt"), "private-file-content")
    const result = qualificationSourceStatus(root, env)
    expect(result).toMatchObject({
      dirtySource: true,
      state: "changed",
      exitCode: 0,
      changedPaths: [{ status: "??", path: "space 日本語.txt" }],
    })
    expect(JSON.stringify(result)).not.toContain("private-file-content")
  })
})

test("native qualification retains a failed Git status outcome without exposing stderr", async () => {
  await withOwnedFixture("ql-source-provenance-", async (root, own) => {
    const secret = "private-git-error-content"
    fakeExecutable(
      root,
      "git",
      `if(process.argv[2]==='rev-parse'){console.log('a'.repeat(40))}else{process.stderr.write(${JSON.stringify(secret)});process.exit(7)}`,
    )
    const binary = join(root, "candidate")
    const agent = join(root, "fixture.ts")
    const out = join(root, "evidence")
    writeFileSync(binary, "not executed: native runner is absent")
    writeFileSync(agent, "#!bun\n// synthetic-input QL_FAKE_EVENTS\nthrow 'must not start'\n")
    const child = own(
      Bun.spawn(
        [
          process.execPath,
          join(import.meta.dir, "../../scripts/qualify-terminal.ts"),
          "--binary",
          binary,
          "--agent",
          "codex",
          "--fake-agent",
          agent,
          "--request-template",
          join(root, "unused.json"),
          "--target",
          "ios",
          "--native-driver",
          join(root, "absent-driver"),
          "--out",
          out,
        ],
        {
          env: {
            ...process.env,
            HOME: root,
            USERPROFILE: root,
            TMPDIR: root,
            PATH: `${root}${delimiter}${process.env.PATH ?? ""}`,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      ),
    )
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(code, stderr).toBe(2)
    expect(stdout).toContain("unverified")
    const report = JSON.parse(readFileSync(join(out, "qualification.json"), "utf8"))
    expect(report.dirtySource).toBe(true)
    expect(report.sourceStatus?.exitCode).toBe(7)
    expect(report.sourceStatus?.state).toBe("error")
    expect(JSON.stringify(report)).not.toContain(secret)
  })
})

const pwsh = process.env.QUALITYLAYER_TEST_PWSH ?? Bun.which("pwsh")
// PowerShell is .NET: on macOS its runtime keeps shared-memory and lock folders in `$TMPDIR/.dotnet`.
// Each run gets its fixture folder as TMPDIR, which the test removes, so none stays in the file's own.

test("native terminal view selection waits for the unique actionable view control", () => {
  const driver = readFileSync(
    join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
    "utf8",
  )
  const selection = driver.match(/function Select-TerminalView \{[\s\S]*?\n}/)?.[0]
  expect(selection).toBeDefined()
  const expression = selection?.match(/\$controlExpression='([^\n]+)'/)?.[1]
  expect(expression).toBeDefined()
  const radio = (
    options: { hidden?: boolean; disabled?: boolean; name?: string; selected?: boolean } = {},
  ) => ({
    disabled: options.disabled ?? false,
    textContent: options.name ?? "Terminal",
    getAttribute: (name: string) =>
      name === "aria-checked" ? String(options.selected ?? false) : null,
    getBoundingClientRect: () => ({ width: options.hidden ? 0 : 80, height: 28 }),
  })
  const evaluate = (controls: ReturnType<typeof radio>[]) =>
    runInNewContext(expression as string, {
      document: {
        querySelectorAll: (selector: string) => {
          expect(selector).toContain('[role=radiogroup][aria-label="Show the agent as"]')
          return controls
        },
      },
      getComputedStyle: () => ({ visibility: "visible", display: "inline-flex" }),
    })
  expect(evaluate([])).toBeNull()
  expect(
    evaluate([radio({ hidden: true }), radio({ disabled: true }), radio({ name: "Conversation" })]),
  ).toBeNull()
  expect(evaluate([radio(), radio()])).toBeNull()
  expect(evaluate([radio({ hidden: true }), radio()])).toMatchObject({ selected: false })
  expect(evaluate([radio({ selected: true })])).toMatchObject({ selected: true })
  expect(selection).toContain("Wait-JSValue $controlExpression")
  expect(selection).toContain("if(-not $control.selected){Click-Selector $selector}")
  expect(selection).toContain("return state?.selected===true")
  const start = driver.indexOf("  Select-TerminalView\n")
  expect(start).toBeGreaterThan(0)
  expect(driver.indexOf("  $app.Refresh();$appIdentity.window=$app.MainWindowHandle")).toBeLessThan(
    start,
  )
  expect(start).toBeLessThan(
    driver.indexOf(
      "  Wait-JS '!!window.__qlQualificationState && window.__qlQualificationState().replayEndCount",
    ),
  )
})

test("native hit targets reject hidden, disabled and ambiguous matches", () => {
  const driver = readFileSync(
    join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
    "utf8",
  )
  const click = driver.match(/function Click-Selector\([\s\S]*?\n}/)?.[0]
  const expression = click?.match(/\$expression='([^\n]+)'/)?.[1]
  expect(expression).toBeDefined()
  const js = (expression as string).replace("'+($Selector|ConvertTo-Json -Compress)+'", '"target"')
  const node = (hidden = false, disabled = false) => ({
    disabled,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ x: 10, y: 20, width: hidden ? 0 : 80, height: 28 }),
  })
  const evaluate = (targets: ReturnType<typeof node>[]) =>
    runInNewContext(js, {
      document: { querySelectorAll: () => targets, querySelector: () => targets[0] },
      getComputedStyle: () => ({ visibility: "visible", display: "block" }),
      devicePixelRatio: 2,
    })
  expect(evaluate([node(true), node(false, true)])).toBeNull()
  expect(evaluate([node(), node()])).toBeNull()
  expect(evaluate([node(true), node()])).toMatchObject({ x: 100, y: 68 })
})

test.skipIf(!pwsh)(
  "Windows resize polls capture the first complete baseline and receipt without a second read",
  async () => {
    const driver = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    const functions = ["Wait-JS", "Wait-JSValue", "Read-ResizeBaseline", "Wait-ResizeReceipt"]
      .flatMap(
        (name) => driver.match(new RegExp(`function ${name}(?:\\(|\\s*\\{)[^]*?\\n}`))?.[0] ?? [],
      )
      .join("\n")
    await withOwnedFixture("ql-native-resize-value-", async (root, own) => {
      const script = join(root, "value.ps1")
      writeFileSync(
        script,
        `$ErrorActionPreference='Stop'
$primaryRun='primary'
function Invoke-JS([string]$Expression) {
 $script:calls++
 if($script:mode -eq 'missing'){return $null}
 if($script:mode -eq 'deferred' -and $script:calls -eq 1){return $null}
 if($script:calls -eq 1 -or $script:mode -eq 'deferred'){return $script:complete}
 if($script:mode -eq 'mutating'){return @{run='foreign';socket=2;generation=2}}
 return $null
}
${functions}
foreach($operation in @('receipt','baseline')) {
 foreach($case in @('vanishing','mutating','deferred')) {
  $script:mode=$case;$script:calls=0;$deadline=[DateTime]::UtcNow.AddSeconds(120)
  $script:complete=@{run='primary';socket=1;generation=1;requestOrder=4;ackOrder=5}
  $value=if($operation -eq 'baseline'){Read-ResizeBaseline}else{Wait-ResizeReceipt @{run='primary';socket=1;generation=1} 'window'}
  if(-not [object]::ReferenceEquals($value,$complete)){throw "$operation did not return the first complete object: $case"}
  $expectedCalls=if($case -eq 'deferred'){2}else{1}
  if($calls -ne $expectedCalls){throw "$operation re-read a completed observation: $calls"}
 }
 $script:mode='missing';$script:calls=0;$deadline=[DateTime]::UtcNow.AddSeconds(-1)
 try {
  if($operation -eq 'baseline'){Read-ResizeBaseline}else{Wait-ResizeReceipt @{run='primary';socket=1;generation=1} 'window'}
  throw 'Missing observation accepted'
 } catch {if($_.Exception.Message -notlike 'Native WebView2 state timed out:*'){throw}}
 if($calls -ne 1){throw 'Missing observation escaped the original deadline'}
}
Write-Output 'first complete resize observations captured; missing observations still time out'
`,
      )
      const child = own(
        Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
          env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      const [stdout, stderr, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect(stderr).toBe("")
      expect(exit).toBe(0)
      expect(stdout).toBe(
        "first complete resize observations captured; missing observations still time out\n",
      )
    })
  },
)
test.skipIf(!pwsh)(
  "an allocated native task pane is observed before one terminal click and input",
  async () => {
    const driver = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    const initial = driver.match(
      / {2}\$primaryRun=\$env:QUALITYLAYER_PROBE_RUN[\s\S]*?(?=\n {2}if\(\$Trust\.)/,
    )?.[0]
    const bootstrap = driver.match(/^ {2}if\(\$Trust\.[\s\S]*?(?=\n {2}\$clipboard=)/m)?.[0]
    const press = driver.match(/^function Press\([^\n]+$/m)?.[0]
    expect(initial).toBeDefined()
    await withOwnedFixture("ql-native-task-focus-", async (root, own) => {
      const script = join(root, "focus.ps1")
      writeFileSync(
        script,
        `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
public static class QLNativeInput {
 public static string Focus="body";public static bool Ready;public static int Typed;
 public static void Key(ushort key,bool up=false){if(Focus!="terminal")throw new Exception("Native key missed terminal focus");if(key==13)Ready=true;}
 public static void Unicode(string text){if(Focus!="terminal" || !Ready)throw new Exception("Native nonce lost terminal focus");Typed++;}
}
'@
$env:QUALITYLAYER_PROBE_RUN='abc-123';$Trust='no-trust-fake';$Nonce='native-nonce';$script:terminalClicks=0
function Click-Selector([string]$Selector){if(-not $Selector.Contains('q-run-terminal')){throw 'Unexpected target'};$script:terminalClicks++;[QLNativeInput]::Focus='terminal'}
function Wait-JS([string]$Expression){
 if($Expression.Contains('data-attachment')){[IO.File]::WriteAllText((Join-Path $HOME 'focus-expression.txt'),$Expression)}
 elseif($Expression.Contains('closest')){if([QLNativeInput]::Focus -ne 'terminal'){throw 'Terminal focus not observed'}}
 elseif($Expression.Contains('fakeReady')){if(-not [QLNativeInput]::Ready){throw 'READY not observed'}}
}
function Focus-App {}
${press}
${initial}
${bootstrap}
if([QLNativeInput]::Typed -ne 1 -or $script:terminalClicks -ne 1 -or -not $taskOpened){throw 'Task pane was not observed before one native terminal click'}
Write-Output 'allocated task precedes native terminal input'
`,
      )
      const child = own(
        Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
          env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      const [out, error, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect(error).toBe("")
      expect(exit).toBe(0)
      expect(out).toBe("allocated task precedes native terminal input\n")
      const expression = readFileSync(join(root, "focus-expression.txt"), "utf8")
      const evaluate = (id: string) =>
        runInNewContext(expression, {
          document: { querySelector: () => ({ getAttribute: () => `${id}:1:0` }) },
        })
      expect(evaluate("abc-123")).toBe(true)
      expect(evaluate("other-run")).toBe(false)
    })
  },
)

test.skipIf(!pwsh)(
  "a delayed fake trust prompt must reach native READY before typing or clipboard",
  async () => {
    const source = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    const bootstrap = source.match(/^ {2}if\(\$Trust\.[\s\S]*?(?=\n {2}\$clipboard=)/m)?.[0]
    const press = source.match(/^function Press\([^\n]+$/m)?.[0]
    expect(bootstrap).toBeDefined()
    expect(press).toBeDefined()
    await withOwnedFixture("ql-native-fake-ready-", async (root, own) => {
      const script = join(root, "ready.ps1")
      writeFileSync(
        script,
        `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
public static class QLNativeInput {
 public static bool Ready,Waited,AcceptEnter=true;public static int Enters,Typed;
 public static void Key(ushort key,bool up=false){if(key==13 && !up){Enters++;if(AcceptEnter)Ready=true;}}
 public static void Unicode(string value){if(!Ready || !Waited)throw new Exception("Native nonce preceded observed fake READY");Typed++;}
}
'@
function Focus-App { }
${press}
function Wait-JS([string]$Expression) {
 if($Expression.Contains('fakeReady')){if(-not [QLNativeInput]::Ready){throw 'Fake READY was not observed'};[QLNativeInput]::Waited=$true}
}
function Exercise([string]$Trust) {
 $Nonce='native-test-nonce'
${bootstrap}
}
Exercise 'no-trust-fake'
if([QLNativeInput]::Enters -ne 1 -or [QLNativeInput]::Typed -ne 1 -or -not [QLNativeInput]::Waited){throw 'Delayed prompt did not receive native Enter and observed READY first'}
[QLNativeInput]::Ready=$false;[QLNativeInput]::Waited=$false;[QLNativeInput]::AcceptEnter=$false;[QLNativeInput]::Typed=0
try{Exercise 'no-trust-fake';throw 'Unready fixture accepted'}catch{if($_.Exception.Message -notlike '*Fake READY was not observed*'){throw}}
if([QLNativeInput]::Typed -ne 0){throw 'Typing escaped the READY barrier'}
[QLNativeInput]::Ready=$true;[QLNativeInput]::Waited=$true;[QLNativeInput]::Enters=0
Exercise 'no-trust'
if([QLNativeInput]::Enters -ne 0){throw 'Fake-only Enter fallback reached a real agent'}
Write-Output 'native Enter precedes observed fake readiness and input'
`,
      )
      const child = own(
        Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
          env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      const [out, error, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect(error).toBe("")
      expect(exit).toBe(0)
      expect(out).toBe("native Enter precedes observed fake readiness and input\n")
    })
  },
)
test.skipIf(!pwsh)(
  "Windows caption activation clicks only a revalidated owned title bar",
  async () => {
    const driver = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    let native = driver.match(/Add-Type -TypeDefinition @'\n([\s\S]*?)\n'@/)?.[1] ?? ""
    const imports: Record<string, string> = {
      SetForegroundWindow:
        "public static bool SetForegroundWindow(IntPtr window) { return false; }",
      GetForegroundWindow: "public static IntPtr GetForegroundWindow() { return Foreground; }",
      GetWindowThreadProcessId:
        "static uint GetWindowThreadProcessId(IntPtr window,out uint process) { process=Owner;return 7; }",
      IsWindowVisible: "static bool IsWindowVisible(IntPtr window) { return Visible; }",
      IsIconic: "static bool IsIconic(IntPtr window) { return Minimized; }",
      GetWindowRect:
        "public static bool GetWindowRect(IntPtr window,out RECT rect) { rect=new RECT{left=100,top=100,right=900,bottom=700};return true; }",
      ClientToScreen:
        "public static bool ClientToScreen(IntPtr window,ref POINT point) { point.x+=100;point.y+=140;return true; }",
      WindowFromPoint:
        'static IntPtr WindowFromPoint(POINT point) { if(point.x!=500 || point.y!=120)throw new Exception("Caption point outside measured frame");return new IntPtr(Child); }',
      GetAncestor:
        'static IntPtr GetAncestor(IntPtr window,uint flags) { if(flags!=2)throw new Exception("Wrong ancestor scope");return new IntPtr(Root); }',
      SetCursorPos:
        'public static bool SetCursorPos(int x,int y) { CursorMoves++;if(Drift=="owner")Owner=99;if(Drift=="start")Start=8;if(Drift=="path")Image="/foreign.exe";if(Drift=="root")Root=99;if(Drift=="hit")Hit=20;return CursorWorks; }',
      SendMessageTimeout:
        'public static IntPtr SendMessageTimeout(IntPtr window,uint message,UIntPtr wParam,IntPtr lParam,uint flags,uint timeout,out UIntPtr result) { if(window.ToInt64()!=42 || flags!=2 || timeout!=1000)throw new Exception("Unbounded or foreign message");result=new UIntPtr((uint)Hit);return Responsive?new IntPtr(1):IntPtr.Zero; }',
      SendInput:
        'static uint SendInput(uint count,ref INPUT input,int size) { if(input.type==1){Keys++;return 1;}if(input.type!=0 || input.mouse.flags!=(MouseEvents==0?2u:4u))throw new Exception("Unexpected mouse event");MouseEvents++;if(!MouseWorks || MouseEvents==FailMouseAt)return 0;Held=input.mouse.flags==2;if(Activate)Foreground=new IntPtr(42);return 1; }',
      mouse_event:
        'public static void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra) { if(flags!=4 || !Held)throw new Exception("Unexpected mouse cleanup");CleanupUps++;Held=false; }',
    }
    for (const [name, replacement] of Object.entries(imports))
      native = native.replace(
        new RegExp(`^  \\[DllImport\\([^\\n]+\\] [^\\n]*\\b${name}\\([^\\n]+$`, "m"),
        replacement,
      )
    native = native.replace(
      / {2}static ProcessStamp ReadProcessStamp\(uint pid\) \{[\s\S]*?\n {2}}/,
      "  static ProcessStamp ReadProcessStamp(uint pid) { return new ProcessStamp{start=Start,path=Image}; }",
    )
    native = native.replace(
      "static IntPtr ownedJob;",
      `static IntPtr ownedJob;
  public static IntPtr Foreground=new IntPtr(99);
  public static uint Owner=42;public static long Start=7,Root=42,Child=43;
  public static int Hit=2,MouseEvents,CursorMoves,Keys,FailMouseAt,CleanupUps;
  public static string Image="/owned.exe",Drift="";
  public static bool Visible=true,Minimized=false,Responsive=true,CursorWorks=true,MouseWorks=true,Activate=true,Held=false;`,
    )
    await withOwnedFixture("ql-native-caption-", async (root, own) => {
      const script = join(root, "caption.ps1")
      writeFileSync(
        script,
        `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
${native}
'@
${driver.match(/function Focus-App[\s\S]*?\n}/)?.[0]}
${driver.match(/^function Press\([^\n]+$/m)?.[0]}
${driver.match(/function Desktop-DiagnosticPath[\s\S]*?\n}/)?.[0] ?? ""}
$app=[pscustomobject]@{HasExited=$false;MainWindowHandle=[IntPtr]42}
$app | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }
$readiness=@{};$appIdentity=@{pid=[uint32]42;start=[long]7;path='/owned.exe';window=[IntPtr]42}
function Reset-Native {
  [QLNativeInput]::Foreground=[IntPtr]99;[QLNativeInput]::Owner=42;[QLNativeInput]::Start=7
  [QLNativeInput]::Root=42;[QLNativeInput]::Hit=2;[QLNativeInput]::Image='/owned.exe';[QLNativeInput]::Drift=''
  [QLNativeInput]::Visible=$true;[QLNativeInput]::Minimized=$false;[QLNativeInput]::Responsive=$true
  [QLNativeInput]::CursorWorks=$true;[QLNativeInput]::MouseWorks=$true;[QLNativeInput]::Activate=$true
  [QLNativeInput]::MouseEvents=0;[QLNativeInput]::CursorMoves=0;[QLNativeInput]::Keys=0;[QLNativeInput]::FailMouseAt=0
  [QLNativeInput]::CleanupUps=0;[QLNativeInput]::Held=$false
  $script:captionAttempted=$false
}
function Activate-Owned { return [QLNativeInput]::TryActivateCaption([IntPtr]42,42,7,'/owned.exe') }
$ok=Activate-Owned
if(-not $ok.clicked -or -not $ok.foreground -or [QLNativeInput]::MouseEvents -ne 2){throw 'Owned caption did not receive exactly one click and observed foreground'}
foreach($case in @('owner','start','path','occluded','client','close','hidden','minimized','hung','cursor','drift-owner','drift-start','drift-path','drift-root','drift-hit')) {
  Reset-Native
  switch($case) {
    owner {[QLNativeInput]::Owner=99};start {[QLNativeInput]::Start=8};path {[QLNativeInput]::Image='/foreign.exe'}
    occluded {[QLNativeInput]::Root=99};client {[QLNativeInput]::Hit=1};close {[QLNativeInput]::Hit=20}
    hidden {[QLNativeInput]::Visible=$false};minimized {[QLNativeInput]::Minimized=$true}
    hung {[QLNativeInput]::Responsive=$false};cursor {[QLNativeInput]::CursorWorks=$false}
    default {[QLNativeInput]::Drift=$case.Substring(6)}
  }
  $refused=Activate-Owned
  if($refused.clicked -or $refused.foreground -or [QLNativeInput]::MouseEvents -ne 0){throw "Unsafe caption activation accepted: $case"}
}
Reset-Native;[QLNativeInput]::Activate=$false
$foreign=Activate-Owned
if(-not $foreign.clicked -or $foreign.foreground -or [QLNativeInput]::MouseEvents -ne 2){throw 'Click without observed foreground accepted'}
Reset-Native;[QLNativeInput]::MouseWorks=$false
$failed=Activate-Owned
if($failed.foreground -or [QLNativeInput]::MouseEvents -ne 1){throw 'Failed mouse injection accepted'}
Reset-Native;[QLNativeInput]::FailMouseAt=2
$release=Activate-Owned
if(-not $release.clicked -or $release.foreground -or [QLNativeInput]::MouseEvents -ne 2 -or [QLNativeInput]::CleanupUps -ne 1 -or [QLNativeInput]::Held){throw 'Failed mouse release accepted or button remained held'}
Reset-Native;[QLNativeInput]::FailMouseAt=2
try {Press 13;throw 'Failed mouse release permitted keys'} catch {if($_.Exception.Message -notlike '*could not obtain foreground*'){throw}}
if([QLNativeInput]::Keys -ne 0 -or [QLNativeInput]::Held -or [QLNativeInput]::CleanupUps -ne 1){throw 'Mouse release cleanup did not retain refusal before keys'}
Reset-Native
Press 13
if([QLNativeInput]::Keys -ne 2 -or [QLNativeInput]::MouseEvents -ne 2){throw 'Guarded activation did not precede native keys'}
[QLNativeInput]::Foreground=[IntPtr]99;[QLNativeInput]::Keys=0
try {Press 13;throw 'Repeated activation accepted'} catch {if($_.Exception.Message -notlike '*could not obtain foreground*'){throw}}
if([QLNativeInput]::Keys -ne 0 -or [QLNativeInput]::MouseEvents -ne 2){throw 'Repeated caption click or foreign foreground keys'}
Reset-Native;[QLNativeInput]::Activate=$false
try {Press 13;throw 'Foreign foreground accepted'} catch {if($_.Exception.Message -notlike '*could not obtain foreground*'){throw}}
if([QLNativeInput]::Keys -ne 0){throw 'Native keys preceded observed foreground'}
Reset-Native;$app.MainWindowHandle=[IntPtr]44
try {Press 13;throw 'Changed HWND accepted'} catch {if($_.Exception.Message -notlike '*identity changed*'){throw}}
if([QLNativeInput]::Keys -ne 0 -or [QLNativeInput]::MouseEvents -ne 0){throw 'Changed HWND received native input'}
$env:GITHUB_ACTIONS='true';$env:RUNNER_ENVIRONMENT='github-hosted';$env:RUNNER_TEMP=$HOME;$Out=Join-Path $HOME 'evidence'
if((Desktop-DiagnosticPath) -ne (Join-Path $Out 'native-desktop-unverified.png')){throw 'Hosted disposable capture path rejected'}
foreach($case in @('local','self-hosted','outside','traversal')) {
  $env:GITHUB_ACTIONS='true';$env:RUNNER_ENVIRONMENT='github-hosted';$Out=Join-Path $HOME 'evidence'
  switch($case) {local {$env:GITHUB_ACTIONS='false'};self-hosted {$env:RUNNER_ENVIRONMENT='self-hosted'};outside {$Out=$HOME+'-outside'};traversal {$Out=Join-Path $HOME '../outside'}}
  if(Desktop-DiagnosticPath){throw "Desktop capture escaped disposable hosted fixture: $case"}
}
Write-Output 'owned caption activation and refusal guards'
`,
      )
      const child = own(
        Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
          env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      const [stdout, stderr, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect(stderr).toBe("")
      expect(exit).toBe(0)
      expect(stdout).toBe("owned caption activation and refusal guards\n")
    })
  },
)
test.skipIf(!pwsh)(
  "Windows dock resize reaches the splitter through native focus before sending its arrow",
  async () => {
    const driver = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    const resize = driver.match(
      / {2}\$readiness.stage='sidebar-splitter-focus'[\s\S]*?\$dockResized=\$true/,
    )?.[0]
    expect(resize).toBeDefined()
    const shift = driver.match(/function Press-Shift[\s\S]*?\n}/)?.[0] ?? ""
    const state = driver.match(/function Read-DockState[\s\S]*?\n}/)?.[0] ?? ""
    const focusSplitter = driver.match(/function Focus-DockSplitter[\s\S]*?\n}/)?.[0] ?? ""
    await withOwnedFixture("ql-native-dock-focus-", async (root, own) => {
      const script = join(root, "dock.ps1")
      writeFileSync(
        script,
        `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
public static class QLNativeInput {
  public static string Focus="terminal",Resize="108:11",Fail;
  public static bool Shift,MoveFocus=true;
  public static int BackTabs,StepsToSeparator=1;
  public static List<string> Events=new List<string>();
  public static void Key(ushort key,bool up=false) {
    var item=key+":"+up;Events.Add(item);
    if(item==Fail)throw new Exception("Native input rejected");
    if(key==16)Shift=!up;
    if(!up && key==9 && Shift && Focus=="tab" && MoveFocus && ++BackTabs>=StepsToSeparator)Focus="separator";
    if(!up && key==40 && Shift && Focus=="separator")Resize="108:8";
  }
}
'@
$readiness=@{};$primaryRun='primary';$script:deny=$false;$script:separatorClicks=0
function Focus-App { if($script:deny){throw 'Owned foreground denied'} }
function Press([ushort]$Key) { Focus-App;[QLNativeInput]::Key($Key);[QLNativeInput]::Key($Key,$true) }
function Tab-Selector([string]$Id) {return '[data-run-tab="'+$Id+'"]'}
function Click-Selector([string]$Selector) {
  if($Selector.Contains('separator')){$script:separatorClicks++;return}
  [QLNativeInput]::Focus='tab'
}
function Invoke-JS([string]$Expression) {
  if($Expression.Contains('document.activeElement')){return [QLNativeInput]::Focus -eq 'separator'}
  if($Expression.Contains('vertical:')){return @{vertical=$false;increase=$false}}
  if($Expression.Contains('focusRole')){return @{focusRole=[QLNativeInput]::Focus;lastResize=[QLNativeInput]::Resize}}
  if($Expression.Contains('resizeSizes.at(-1)')){return [QLNativeInput]::Resize}
  throw "Unexpected observation: $Expression"
}
function Wait-JS([string]$Expression) {
  if($Expression.Contains('document.activeElement')) {
    $expected=if($Expression.Contains('role=separator')){'separator'}else{'tab'}
    if([QLNativeInput]::Focus -ne $expected){throw 'Native focus was not observed'}
  } elseif($Expression.Contains('resizeSizes.at(-1)')) {
    if([QLNativeInput]::Resize -eq '108:11'){throw 'Dock resize did not occur: clicked separator prevents default focus'}
  } elseif(-not $Expression.Contains('aria-selected')) {throw "Unexpected wait: $Expression"}
}
${shift}
${state}
${focusSplitter}
function Read-ResizeBaseline {return @{geometry=@{splitter=340;minimum=220;vertical=$false}}}
function Read-OwnedWindowRect {return @{left=0;top=0;width=1100;height=800}}
function Wait-ResizeReceipt($Before,[string]$Kind,[string]$Arrow='') {
  if([QLNativeInput]::Resize -eq '108:11'){throw 'Dock resize did not occur'}
  return @{cols=108;rows=8}
}
function Exercise-Resize {
${resize}
}
Exercise-Resize
if([QLNativeInput]::Focus -ne 'separator' -or $script:separatorClicks -ne 0){throw 'A drag-only click was mistaken for keyboard focus'}
if(([QLNativeInput]::Events -join ',') -ne '16:False,9:False,9:True,16:True,16:False,40:False,40:True,16:True'){throw 'Native focus or resize chord changed'}
[QLNativeInput]::StepsToSeparator=4;[QLNativeInput]::BackTabs=0;[QLNativeInput]::Resize='108:11';[QLNativeInput]::Events.Clear()
Exercise-Resize
if([QLNativeInput]::BackTabs -ne 4 -or [QLNativeInput]::Resize -ne '108:8'){throw 'Intervening shared-sidebar tabs prevented native splitter focus'}
[QLNativeInput]::StepsToSeparator=1
[QLNativeInput]::MoveFocus=$false;[QLNativeInput]::Resize='108:11';[QLNativeInput]::Events.Clear()
try {Exercise-Resize;throw 'Missing splitter focus was accepted'} catch {if($_.Exception.Message -notlike '*Native focus was not observed*'){throw}}
if([QLNativeInput]::Events.Contains('40:False')){throw 'Resize arrow was sent without observed splitter focus'}
foreach($failure in @('9:False','9:True')) {
  [QLNativeInput]::Events.Clear();[QLNativeInput]::Fail=$failure
  try {Press-Shift 9;throw 'Native failure was hidden'} catch {if($_.Exception.Message -notlike '*Native input rejected*'){throw}}
  if(([QLNativeInput]::Events -join ',') -ne '16:False,9:False,9:True,16:True'){throw 'Native focus failure left Shift held'}
}
[QLNativeInput]::Events.Clear();[QLNativeInput]::Fail=$null;$script:deny=$true
try {Press-Shift 9;throw 'Foreign foreground accepted'} catch {if($_.Exception.Message -notlike '*Owned foreground denied*'){throw}}
if([QLNativeInput]::Events.Count -ne 0){throw 'Native keys sent before owned foreground'}
Write-Output 'native splitter focus, resize and modifier cleanup'
`,
      )
      const child = own(
        Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
          env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      const [stdout, stderr, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect(stderr).toBe("")
      expect(exit).toBe(0)
      expect(stdout).toBe("native splitter focus, resize and modifier cleanup\n")
    })
  },
)
test.skipIf(!pwsh)(
  "Windows geometry actions wait for their own fit acknowledgement before moving or capturing",
  async () => {
    const driver = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    const names = [
      "Press-Shift",
      "Read-ResizeBaseline",
      "Wait-ResizeReceipt",
      "Read-OwnedWindowRect",
      "Move-QualificationWindow",
    ]
    const functions = names
      .map((name) => {
        const body = driver.match(new RegExp(`function ${name}[^]*?\\n}`))?.[0]
        if (!body) throw new Error(`Missing actual driver function ${name}`)
        return body
      })
      .join("\n")
    const actions = driver.match(
      / {2}\$beforeDock=Read-ResizeBaseline[\s\S]*? {2}\$controller=Invoke-JS 'window\.__qlQualificationState\(\)'/,
    )?.[0]
    expect(actions).toBeDefined()
    await withOwnedFixture("ql-native-resize-order-", async (root, own) => {
      const script = join(root, "resize.ps1")
      writeFileSync(
        script,
        `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
public static class QLNativeInput {
 public struct RECT {public int left,top,right,bottom;}
 public static int Width=1100,Height=800,Moves,Keys;
 public static bool DockAck,WindowAck,FailMove,Unchanged,Owned=true;
 public static void Key(ushort key,bool up=false){Keys++;}
 public static bool SameOwnedWindow(IntPtr w,uint p,long t,string s){return Owned;}
 public static bool GetWindowRect(IntPtr w,out RECT r){r=new RECT{left=10,top=20,right=10+Width,bottom=20+Height};return true;}
 public static bool MoveWindow(IntPtr w,int x,int y,int width,int height,bool repaint){
  if(!DockAck)throw new Exception("Window action preceded dock acknowledgement");
  if(width!=Width)throw new Exception("Native resize crossed the task sidebar width breakpoint");
  Moves++;if(FailMove)return false;if(!Unchanged){Width=width;Height=height;}return true;
 }
}
'@
$app=@{MainWindowHandle=[IntPtr]42};$appIdentity=@{window=[IntPtr]42;pid=1;start=1;path='owned'};$primaryRun='primary'
function Focus-App {if(-not [QLNativeInput]::Owned){throw 'Owned foreground denied'}}
function Read-DockState {return @{value=340}}
function Click-Selector([string]$Selector) {if(-not [QLNativeInput]::DockAck){throw 'Next native click preceded dock acknowledgement'}}
function Reset-Probe {
 $script:mode='normal';$script:captures=0;$script:dockPolls=0;$script:windowPolls=0;$script:readiness=@{}
 [QLNativeInput]::Width=1100;[QLNativeInput]::Height=800;[QLNativeInput]::Moves=0;[QLNativeInput]::Keys=0
 [QLNativeInput]::DockAck=$false;[QLNativeInput]::WindowAck=$false;[QLNativeInput]::FailMove=$false;[QLNativeInput]::Unchanged=$false;[QLNativeInput]::Owned=$true
}
function Invoke-JS([string]$Expression) {
 if($Expression.StartsWith('!!(')){$Expression=$Expression.Substring(3,$Expression.Length-4)}
 if($Expression.StartsWith('window.__qlQualificationResizeBaseline')){
  if($script:mode -eq 'missing-baseline'){return $null}
  return @{run='primary';socket=1;generation=1;order=1;geometry=@{splitter=340;minimum=220;vertical=$false}}
 }
 if($Expression.StartsWith('window.__qlQualificationResizeReceipt')){
  $dock=$Expression.Contains(',"dock",')
  if($dock -and -not [QLNativeInput]::DockAck){return $null}
  if(-not $dock -and -not [QLNativeInput]::WindowAck){return $null}
  return @{run='primary';socket=1;generation=1;requestOrder=2;ackOrder=3}
 }
 if($Expression -eq 'window.__qlQualificationState()'){
  if(-not [QLNativeInput]::WindowAck){throw 'Controller snapshot preceded window acknowledgement'}
  $script:captures++;return @{observed=$true}
 }
 throw "Unexpected actual driver observation: $Expression"
}
function Wait-JSValue([string]$Expression) {
 if($Expression.Contains('ResizeBaseline')){
  $baseline=Invoke-JS $Expression
  if(-not $baseline){throw 'Controlled missing baseline'}
  return $baseline
 }
 if(-not $Expression.Contains('ResizeReceipt')){throw "Unexpected wait: $Expression"}
 $dock=$Expression.Contains(',"dock",')
 # First observe deferred fit, then a request without its acknowledgement; neither admits the next action.
 foreach($stage in @('deferred-fit','request-only')) {
  if(Invoke-JS $Expression){throw 'A missing acknowledgement was accepted'}
  if($script:captures -ne 0 -or ($dock -and [QLNativeInput]::Moves -ne 0)){throw 'Next action escaped a pending resize'}
  if($dock){$script:dockPolls++}else{$script:windowPolls++}
 }
 if($script:mode -eq 'no-dock-ack' -and $dock){throw 'Controlled missing dock acknowledgement'}
 if($script:mode -eq 'no-window-ack' -and -not $dock){throw 'Controlled missing window acknowledgement'}
 if($dock){[QLNativeInput]::DockAck=$true}else{[QLNativeInput]::WindowAck=$true}
 $receipt=Invoke-JS $Expression
 if(-not $receipt){throw 'Completed resize receipt was not observed'}
 return $receipt
}
${functions}
function Exercise-Actions {
${actions}
}
Reset-Probe;Exercise-Actions
if([QLNativeInput]::Moves -ne 1 -or $captures -ne 1 -or $dockPolls -ne 2 -or $windowPolls -ne 2){throw 'Action/acknowledgement order or once-only action changed'}
if($readiness.resizeActions.Count -ne 2 -or $readiness.resizeActions[1].status -ne 'acknowledged'){throw 'Bounded action receipts were not retained'}
foreach($case in @('missing-baseline','no-dock-ack','no-window-ack')) {
 Reset-Probe;$script:mode=$case
 try {Exercise-Actions;throw 'Missing readiness accepted'} catch {if($_.Exception.Message -notlike '*Controlled missing*'){throw}}
 if($captures -ne 0 -or ($case -ne 'no-window-ack' -and [QLNativeInput]::Moves -ne 0)){throw 'Missing readiness permitted next action'}
}
foreach($case in @('failed','unchanged')) {
 Reset-Probe
 if($case -eq 'failed'){[QLNativeInput]::FailMove=$true}else{[QLNativeInput]::Unchanged=$true}
 try {Exercise-Actions;throw 'Invalid native move accepted'} catch {if($_.Exception.Message -notlike '*MoveWindow*'){throw}}
 if([QLNativeInput]::Moves -ne 1 -or $captures -ne 0 -or [QLNativeInput]::WindowAck){throw 'Invalid move was retried or admitted a snapshot'}
}
Reset-Probe;[QLNativeInput]::Width=900;[QLNativeInput]::Height=650;Exercise-Actions
if([QLNativeInput]::Width -ne 900 -or [QLNativeInput]::Height -eq 650 -or [QLNativeInput]::Moves -ne 1){throw 'An already-sized window did not receive one different target'}
Reset-Probe;[QLNativeInput]::Owned=$false
try {Exercise-Actions;throw 'Foreign identity accepted'} catch {if($_.Exception.Message -notlike '*identity changed*'){throw}}
if([QLNativeInput]::Moves -ne 0 -or [QLNativeInput]::Keys -ne 0){throw 'Changed identity received a native action'}
Write-Output 'scoped resize receipts block subsequent native actions and capture'
`,
      )
      const child = own(
        Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
          env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      const [stdout, stderr, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect(stderr).toBe("")
      expect(exit).toBe(0)
      expect(stdout).toBe("scoped resize receipts block subsequent native actions and capture\n")
    })
  },
)

test.skipIf(!pwsh)(
  "Windows native paste uses the terminal chord and releases held keys",
  async () => {
    const driver = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    const paste = driver.match(/function Press-Paste[\s\S]*?\n}/)?.[0] ?? ""
    const action = driver.match(
      /Clipboard\]::SetText\("line one`nline two"\)\n([\s\S]*?)(?= {2}Wait-JS 'window\.__qlQualificationState\(\)\.trusted\.some\(e=>e\.type==="paste")/,
    )?.[1]
    expect(action).toBeDefined()
    await withOwnedFixture("ql-native-paste-test-", async (root, own) => {
      const script = join(root, "paste.ps1")
      writeFileSync(
        script,
        `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
public static class QLNativeInput {
  public static List<string> Events=new List<string>();
  public static string Fail;
  public static void Key(ushort key,bool up=false) {
    var item=key+":"+up;Events.Add(item);
    if(item==Fail)throw new Exception("Native input rejected");
  }
}
'@
$script:focuses=0;$script:deny=$false
function Focus-App { $script:focuses++;if($script:deny){throw 'Owned foreground denied'} }
${paste}
function Exercise-Paste {
${action}
}
Exercise-Paste
if($script:focuses -ne 1 -or ([QLNativeInput]::Events -join ',') -ne '17:False,16:False,86:False,86:True,16:True,17:True'){throw 'Native terminal paste requires Ctrl+Shift+V'}
foreach($failure in @('86:False','86:True','16:True')) {
  [QLNativeInput]::Events.Clear();[QLNativeInput]::Fail=$failure
  try {Exercise-Paste;throw 'Native failure was hidden'} catch {if($_.Exception.Message -notlike '*Native input rejected*'){throw}}
  if(([QLNativeInput]::Events -join ',') -ne '17:False,16:False,86:False,86:True,16:True,17:True'){throw 'Native paste failure left a held modifier'}
}
[QLNativeInput]::Events.Clear();[QLNativeInput]::Fail=$null;$script:deny=$true
try {Exercise-Paste;throw 'Foreign foreground accepted'} catch {if($_.Exception.Message -notlike '*Owned foreground denied*'){throw}}
if([QLNativeInput]::Events.Count -ne 0){throw 'Native paste sent input without owned foreground'}
Write-Output 'native paste chord and modifier cleanup'
`,
      )
      const child = own(
        Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
          env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      const [stdout, stderr, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect(stderr).toBe("")
      expect(exit).toBe(0)
      expect(stdout).toBe("native paste chord and modifier cleanup\n")
    })
  },
)
test("required Windows input proof never installs or changes user languages", () => {
  const workflow = Bun.YAML.parse(
    readFileSync(join(import.meta.dir, "../../../.github/workflows/app-proof.yml"), "utf8"),
  ) as { jobs: Record<string, { steps?: { name?: string; run?: string }[] }> }
  const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? [])
  expect(steps.some((step) => step.name?.includes("Provision Japanese"))).toBe(false)
  // The one capability a step may add is Windows' own ssh server, for the machines proof; it is no
  // language and changes no input setting.
  for (const step of steps)
    expect(step.run ?? "").not.toMatch(
      /\b(?:Install-Language|Add-WindowsCapability(?! -Online -Name OpenSSH\.Server)|Set-WinUserLanguageList)\b/,
    )
})
test.skipIf(!pwsh)("default Windows driver leaves optional IME unverified", async () => {
  const driver = readFileSync(
    join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
    "utf8",
  )
  const branch = driver.match(
    / {2}\$imeRequested=[\s\S]*?\n {2}(?=\$report=@\{status='observed')/,
  )?.[0]
  expect(branch).toBeDefined()
  await withOwnedFixture("ql-optional-ime-test-", async (root, own) => {
    const script = join(root, "optional.ps1")
    writeFileSync(
      script,
      `$ErrorActionPreference='Stop'
foreach($value in @('', '0')) {
  $env:QUALITYLAYER_WINDOWS_IME=$value
${branch}
  if($imeCoverage.requested -or $imeCoverage.status -ne 'unverified'){throw 'Optional IME absence was relabelled as pass'}
}
Write-Output 'Optional IME remains unverified without native calls'
`,
    )
    const child = own(
      Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
        env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
        stdout: "pipe",
        stderr: "pipe",
      }),
    )
    const [stdout, stderr, exit] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(stderr).toBe("")
    expect(exit).toBe(0)
    expect(stdout).toBe("Optional IME remains unverified without native calls\n")
  })
})
test("qualification uses current one-time pairing and preserves distinct key and watching authority", async () => {
  await withOwnedFixture("ql-qualification-pair-test-", async (root) => {
    const ctx = realCtx({ cwd: root, env: { HOME: root, QUALITYLAYER_HOME: root } })
    const sessions = new Sessions(ctx),
      hub = new Hub(),
      token = "qualification-fixture-key"
    let handle: ReturnType<typeof createHandler>
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => handle(request),
    })
    const port = server.port
    if (port === undefined) {
      server.stop(true)
      throw new Error("qualification pairing fixture has no TCP port")
    }
    const base = `http://127.0.0.1:${port}`
    const guard = { token, port, sessions }
    handle = createHandler(admitted(ctx), guard, hub)
    try {
      const { cookie, watchingCookie } = await qualificationCookies(base, token, Date.now() + 5000)
      const authority = (value: string) =>
        sessionAuthority(new Request(`${base}/api/config`, { headers: { cookie: value } }), guard)
      expect(authority(cookie)?.keyPaired).toBe(true)
      expect(authority(watchingCookie)?.keyPaired).toBe(false)
      expect(watchingCookie).not.toBe(cookie)
      const obsolete = await fetch(`${base}/api/session?token=${token}`, {
        method: "POST",
        headers: { origin: base },
      })
      expect(obsolete.status).toBe(401)
      expect(obsolete.headers.get("set-cookie")).toBeNull()
      await expect(qualificationCookies(base, "wrong-key", Date.now() + 5000)).rejects.toThrow(
        "key pairing refused",
      )
    } finally {
      server.stop(true)
      hub.close()
    }
  })
})
test.skipIf(!pwsh)(
  "Windows native activation waits and IME control requires observed target state",
  async () => {
    const driver = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    let native = driver.match(/Add-Type -TypeDefinition @'\n([\s\S]*?)\n'@/)?.[1]
    expect(native).toBeDefined()
    const replacements: Record<string, string> = {
      SetForegroundWindow:
        "public static bool SetForegroundWindow(IntPtr window) { Pending=window;return true; }",
      GetForegroundWindow: "public static IntPtr GetForegroundWindow() { return Foreground; }",
      GetWindowThreadProcessId:
        "static uint GetWindowThreadProcessId(IntPtr window,out uint process) { process=window.ToInt64()==43?84u:42u;return 7; }",
      IsChild: "static bool IsChild(IntPtr parent,IntPtr window) { return OwnedFocus; }",
      GetGUIThreadInfo:
        "static bool GetGUIThreadInfo(uint thread,ref GUIINFO info) { info.focus=new IntPtr(43);return true; }",
      GetKeyboardLayout:
        "static IntPtr GetKeyboardLayout(uint thread) { if(QueuedLayout!=0 && ++LayoutPolls>=3 && ActivateLayout)Layout=QueuedLayout;if(MoveFocus && LayoutPolls==2)OwnedFocus=false;return new IntPtr(Layout); }",
      GetKeyboardLayoutList:
        "static int GetKeyboardLayoutList(int count,IntPtr[] layouts) { if(count==0)return InstalledLayouts.Length;for(int i=0;i<Math.Min(count,InstalledLayouts.Length);i++)layouts[i]=new IntPtr(InstalledLayouts[i]);return Math.Min(count,InstalledLayouts.Length); }",
      PostMessage: `static bool PostMessage(IntPtr window,uint message,UIntPtr command,IntPtr value) {
        if(window.ToInt64()!=43 || message!=0x50)throw new Exception("Unexpected language request target");
        Posted++;QueuedLayout=Delivery?value.ToInt64():0;LayoutPolls=0;return Delivery;
      }`,
      GetClassName:
        'static int GetClassName(IntPtr window,System.Text.StringBuilder name,int length) { name.Append("OwnedInput");return 10; }',
      ImmGetDefaultIMEWnd:
        "static IntPtr ImmGetDefaultIMEWnd(IntPtr window) { return new IntPtr(44); }",
      ImmIsIME:
        "public static bool ImmIsIME(IntPtr layout) { return TreatAllAsIme || layout.ToInt64()==0xe0010411; }",
      SendMessageTimeout: `public static IntPtr SendMessageTimeout(IntPtr window,uint message,UIntPtr command,IntPtr value,uint flags,uint timeout,out UIntPtr result) {
      if(timeout!=1000 || flags!=2) throw new Exception("Unbounded native message");
      result=UIntPtr.Zero;
      if(!Responsive)return IntPtr.Zero;
      if(message==0 && Activate)Foreground=Pending;
      if(message==0x283) {
        if(window.ToInt64()!=44)throw new Exception("IME control sent to wrong window");
        Commands++;
        if(command.ToUInt64()==5)result=new UIntPtr(ConfirmMode?1u:0u);
        if(command.ToUInt64()==1)result=new UIntPtr(ConfirmMode?0x19u:0u);
      }
      return new IntPtr(1);
    }`,
    }
    for (const [method, replacement] of Object.entries(replacements)) {
      const declaration = new RegExp(
        `^  \\[DllImport\\([^\\n]+\\] [^\\n]*\\b${method}\\([^\\n]+$`,
        "m",
      )
      expect(native).toMatch(declaration)
      native = native?.replace(declaration, replacement)
    }
    native = native?.replace(
      "static IntPtr ownedJob;",
      `static IntPtr ownedJob;
    public static IntPtr Pending,Foreground;
    public static bool Responsive=true,Activate=true,ActivateLayout=true,ConfirmMode=true,OwnedFocus=true;
    public static long Layout=0x409;
    public static long QueuedLayout;
    public static long[] InstalledLayouts=new long[]{0x4090409};
    public static int Commands,LayoutPolls,Posted;
    public static bool Delivery=true,MoveFocus=false,TreatAllAsIme=false;`,
    )
    const focus = driver.match(/function Focus-App[\s\S]*?\n}/)?.[0]
    expect(focus).toBeDefined()
    await withOwnedFixture("ql-native-activation-test-", async (root, own) => {
      const script = join(root, "activation.ps1")
      writeFileSync(
        script,
        `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
${native}
'@
${focus}
$app=[pscustomobject]@{HasExited=$false;MainWindowHandle=[IntPtr]42}
$app | Add-Member -MemberType ScriptMethod -Name Refresh -Value { }
Focus-App
if([QLNativeInput]::GetForegroundWindow() -ne [IntPtr]42){throw 'Asynchronous activation was not awaited'}
[QLNativeInput]::Foreground=[IntPtr]99;[QLNativeInput]::Activate=$false
try {Focus-App;throw 'Denied activation accepted'} catch {if($_.Exception.Message -notlike '*could not obtain foreground*'){throw}}
$foreignForeground=[QLNativeInput]::DiagnoseInput([IntPtr]42)
if($foreignForeground.foreground -or $foreignForeground.foregroundWindow -ne '63' -or $foreignForeground.foregroundProcess -ne 42 -or $foreignForeground.foregroundThread -ne 7 -or $foreignForeground.foregroundClass -ne 'OwnedInput'){throw 'Actual foreground identity missing after denied activation'}
[QLNativeInput]::Responsive=$false
try {Focus-App;throw 'Hung window accepted'} catch {if($_.Exception.Message -notlike '*1000ms*'){throw}}
[QLNativeInput]::Responsive=$true;[QLNativeInput]::Activate=$true
Focus-App
$layout=[IntPtr]::new(0xe0010411L)
[QLNativeInput]::TreatAllAsIme=$true
try {[QLNativeInput]::JapaneseLayout();throw 'US fallback accepted as Japanese'} catch {if($_.Exception.Message -notlike '*Japanese IME prerequisite*'){throw}}
try {[QLNativeInput]::OpenIme([IntPtr]42,[IntPtr]0x4090409);throw 'US fallback posted to the App'} catch {if($_.Exception.Message -notlike '*Japanese IME prerequisite*'){throw}}
if([QLNativeInput]::Posted -ne 0){throw 'US fallback reached the target input thread'}
[QLNativeInput]::TreatAllAsIme=$false
[QLNativeInput]::InstalledLayouts=[long[]]@(0x4090409,0x4110411)
try {[QLNativeInput]::JapaneseLayout();throw 'Non-IME Japanese layout accepted'} catch {if($_.Exception.Message -notlike '*Japanese IME prerequisite*'){throw}}
[QLNativeInput]::InstalledLayouts=[long[]]@(0x4090409,0xe0010411L)
if([QLNativeInput]::JapaneseLayout() -ne $layout){throw 'Installed Japanese IME was not selected'}
[QLNativeInput]::OwnedFocus=$false
try {[QLNativeInput]::OpenIme([IntPtr]42,$layout);throw 'Unrelated focused window accepted'} catch {if($_.Exception.Message -notlike '*does not belong*'){throw}}
[QLNativeInput]::OwnedFocus=$true
[QLNativeInput]::ActivateLayout=$false
try {[QLNativeInput]::OpenIme([IntPtr]42,$layout);throw 'Inactive layout accepted'} catch {if($_.Exception.Message -notlike '*did not activate*'){throw}}
if([QLNativeInput]::Commands -ne 0){throw 'IME commands preceded layout activation'}
[QLNativeInput]::ActivateLayout=$true;[QLNativeInput]::ConfirmMode=$false
try {[QLNativeInput]::OpenIme([IntPtr]42,$layout);throw 'Unconfirmed mode accepted'} catch {if($_.Exception.Message -notlike '*did not confirm*'){throw}}
[QLNativeInput]::ConfirmMode=$true;[QLNativeInput]::Layout=0x409
[QLNativeInput]::OpenIme([IntPtr]42,$layout)
if([QLNativeInput]::Posted -ne 3 -or [QLNativeInput]::LayoutPolls -lt 3){throw 'Language activation was not posted once per attempt and awaited'}
$completedCommands=[QLNativeInput]::Commands
[QLNativeInput]::Delivery=$false
try {[QLNativeInput]::OpenIme([IntPtr]42,$layout);throw 'Rejected post accepted'} catch {if($_.Exception.Message -notlike '*could not be posted*'){throw}}
[QLNativeInput]::Delivery=$true;[QLNativeInput]::Layout=0x409;[QLNativeInput]::ActivateLayout=$false
$timer=[Diagnostics.Stopwatch]::StartNew()
try {[QLNativeInput]::OpenIme([IntPtr]42,$layout);throw 'Hung posted request accepted'} catch {if($_.Exception.Message -notlike '*within 1000ms*'){throw}}
if($timer.ElapsedMilliseconds -gt 1800 -or [QLNativeInput]::Posted -ne 5){throw 'Posted request deadline exceeded or request flooded'}
[QLNativeInput]::MoveFocus=$true
try {[QLNativeInput]::OpenIme([IntPtr]42,$layout);throw 'Moved foreign focus accepted'} catch {if($_.Exception.Message -notlike '*does not belong*'){throw}}
if([QLNativeInput]::Commands -ne $completedCommands){throw 'IME control continued after failed language activation'}
[QLNativeInput]::OwnedFocus=$true;[QLNativeInput]::MoveFocus=$false;[QLNativeInput]::Layout=0xe0010411L
$diagnostics=[QLNativeInput]::DiagnoseInput([IntPtr]42)
if($diagnostics.focusClass -ne 'OwnedInput' -or $diagnostics.focusProcess -ne 84 -or $diagnostics.windowProcess -ne 42 -or $diagnostics.focusThread -ne 7 -or $diagnostics.layout -ne 'e0010411' -or -not $diagnostics.imeWindow){throw 'Safe target diagnostics missing'}
Write-Output 'bounded activation and observed IME mode'
`,
      )
      const child = own(
        Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
          env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      const [stdout, stderr, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect(stderr).toBe("")
      expect(exit).toBe(0)
      expect(stdout).toBe("bounded activation and observed IME mode\n")
    })
  },
)
test("native driver output diagnostics preserve identity without response bodies or credentials", () => {
  const secret = "private-source-and-pairing-token-日本語"
  const malformed = `System.Threading.Tasks.VoidTaskResult\n${JSON.stringify({ secret })}`
  const metadata = nativeDriverOutputMetadata(malformed)
  expect(metadata.bytes).toBe(Buffer.byteLength(malformed))
  expect(metadata.sha256).toBe(new Bun.CryptoHasher("sha256").update(malformed).digest("hex"))
  expect(metadata.leadingType).toBe("System.Threading.Tasks.VoidTaskResult")
  expect(JSON.stringify(metadata)).not.toContain(secret)
  expect(nativeDriverOutputMetadata(JSON.stringify({ secret })).leadingType).toBeNull()
  expect(nativeDriverOutputMetadata(`System.Private.Secret ${secret}`).leadingType).toBeNull()
  expect(() => JSON.parse(malformed)).toThrow()
})
test.skipIf(!pwsh)(
  "PowerShell WebSocket connect and CDP send preserve JSON-only protocol output",
  async () => {
    const driver = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    const invoke = driver.match(/function Invoke-CDP[\s\S]*?\n}/)?.[0]
    const connect = driver.split("\n").find((line) => line.includes("$socket.ConnectAsync("))
    expect(invoke).toBeDefined()
    expect(connect).toBeDefined()
    let requests = 0
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, server) =>
        server.upgrade(request) ? undefined : new Response("WebSocket required", { status: 400 }),
      websocket: {
        message(socket, message) {
          const packet = JSON.parse(String(message))
          requests++
          socket.send(JSON.stringify({ method: "Page.event", params: {} }))
          socket.send(JSON.stringify({ id: packet.id, result: { marker: "owned response" } }))
        },
      },
    })
    try {
      await withOwnedFixture("ql-pwsh-cdp-test-", async (root, own) => {
        const script = join(root, "protocol.ps1")
        writeFileSync(
          script,
          `$ErrorActionPreference='Stop'
$deadline=[DateTime]::UtcNow.AddSeconds(10)
$commandId=0
${invoke}
$socket=[Net.WebSockets.ClientWebSocket]::new()
$socket.Options.Proxy=$null
$page=@{webSocketDebuggerUrl='ws://127.0.0.1:${server.port}'}
$connectCancel=[Threading.CancellationTokenSource]::new(10000)
try {
${connect}
  $responses=@(Invoke-CDP 'Page.enable' @{})
  if($responses.Count -ne 1){throw "CDP emitted $($responses.Count) results instead of one"}
  $responses[0] | ConvertTo-Json -Compress
} finally {$socket.Dispose()}
`,
        )
        const child = own(
          Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
            env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
            stdout: "pipe",
            stderr: "pipe",
          }),
        )
        const [stdout, stderr, exit] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ])
        expect(stderr).toBe("")
        expect(exit).toBe(0)
        expect(JSON.parse(stdout)).toEqual({ marker: "owned response" })
        expect(requests).toBe(1)
      })
    } finally {
      server.stop(true)
    }
  },
)
test.skipIf(!pwsh)(
  "Windows debugger discovery reaches loopback under a configured proxy",
  async () => {
    const driver = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    const request = driver.match(/function Invoke-DebuggerTargets[\s\S]*?\n}/)?.[0]
    expect(request).toBeDefined()
    let proxyRequests = 0
    const debuggerServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => Response.json([{ type: "page", id: "owned" }]),
    })
    const proxy = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => {
        proxyRequests++
        return Response.json([{ type: "page", id: "proxy" }])
      },
    })
    try {
      await withOwnedFixture("ql-debugger-proxy-test-", async (root, own) => {
        const script = join(root, "proxy.ps1")
        writeFileSync(
          script,
          `${request}
$port=${debuggerServer.port}
[Net.Http.HttpClient]::DefaultProxy=[Net.WebProxy]::new('http://127.0.0.1:${proxy.port}',$false)
$previous=Invoke-RestMethod "http://127.0.0.1:$port/json/list" -TimeoutSec 1
if($previous.id -ne 'proxy'){throw 'Proxy reproduction did not intercept the old request'}
$direct=Invoke-DebuggerTargets
if($direct.id -ne 'owned'){throw 'Debugger request reached the proxy'}
`,
        )
        const child = own(
          Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
            env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
            stdout: "pipe",
            stderr: "pipe",
          }),
        )
        expect(await new Response(child.stderr).text()).toBe("")
        expect(await child.exited).toBe(0)
        expect(proxyRequests).toBe(1)
      })
    } finally {
      debuggerServer.stop(true)
      proxy.stop(true)
    }
  },
)
test.skipIf(!pwsh)(
  "Windows debugger bypasses proxies and redacts owned process diagnostics",
  async () => {
    const driver = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    const functions = driver.match(/function Invoke-DebuggerTargets[\s\S]*?(?=\$readiness=@)/)?.[0]
    expect(functions).toBeDefined()
    await withOwnedFixture("ql-webview-debugger-test-", async (root, own) => {
      const script = join(root, "debugger.ps1")
      writeFileSync(
        script,
        `${functions}
$port=9222
$app=@{Id=42}
$env:WEBVIEW2_USER_DATA_FOLDER='private-profile'
function Read-ProcessIntegrity([int]$ProcessId) {return 12288}
function Invoke-RestMethod([string]$Uri,[switch]$NoProxy,[int]$TimeoutSec) {
  if($Uri -ne 'http://127.0.0.1:9222/json/list' -or -not $NoProxy -or $TimeoutSec -ne 1){throw 'Debugger request is not direct and bounded'}
  return @(@{type='page'})
}
function Get-CimInstance {
  @(
    @{ProcessId=42;ParentProcessId=1;Name='QualityLayer.exe';CommandLine='QualityLayer.exe --open secret-pairing-token'},
    @{ProcessId=43;ParentProcessId=42;Name='msedgewebview2.exe';CommandLine='msedgewebview2.exe --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1 --user-data-dir=private-profile --secret=secret-pairing-token'},
    @{ProcessId=44;ParentProcessId=43;Name='msedgewebview2.exe';CommandLine='msedgewebview2.exe --type=renderer --secret=secret-pairing-token'},
    @{ProcessId=99;ParentProcessId=1;Name='unrelated.exe';CommandLine='unrelated.exe --remote-debugging-port=1234'}
  )
}
function Get-NetTCPConnection {
  @(
    @{LocalAddress='127.0.0.1';LocalPort=9222;OwningProcess=43},
    @{LocalAddress='127.0.0.1';LocalPort=1234;OwningProcess=99}
  )
}
if((Invoke-DebuggerTargets).type -ne 'page'){throw 'Debugger targets lost'}
$diagnostics=Read-DebuggerDiagnostics
$serialized=$diagnostics | ConvertTo-Json -Depth 10 -Compress
if($serialized.Contains('secret-pairing-token') -or $serialized.Contains('private-profile') -or $serialized.Contains('unrelated.exe')){throw 'Private or unrelated process details leaked'}
if($diagnostics.processes.Count -ne 3 -or $diagnostics.listeners.Count -ne 1){throw 'Owned process/listener evidence missing'}
if($diagnostics.driverIntegrity -ne 12288 -or $diagnostics.processes[1].integrity -ne 12288){throw 'Driver and effective App integrity missing'}
if($diagnostics.processes[1].flags.Count -ne 2 -or -not $diagnostics.processes[1].isolatedProfile){throw 'Effective debug flags/profile not recorded'}
Write-Output 'direct debugger and redacted diagnostics'
`,
      )
      const child = own(
        Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
          env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      const stderr = await new Response(child.stderr).text()
      expect(stderr).toBe("")
      expect(await child.exited).toBe(0)
      expect(await new Response(child.stdout).text()).toBe(
        "direct debugger and redacted diagnostics\n",
      )
    })
  },
)
test.skipIf(!pwsh)(
  "Windows observer selects only the probe origin and its loopback debugger",
  async () => {
    const driver = readFileSync(
      join(import.meta.dir, "../../scripts/native-terminal/windows-input.ps1"),
      "utf8",
    )
    const selection = driver.match(/function Find-ProbePage[\s\S]*?\n}\n/)?.[0]
    expect(selection).toBeDefined()
    await withOwnedFixture("ql-webview-selection-test-", async (root, own) => {
      const script = join(root, "selection.ps1")
      writeFileSync(
        script,
        `${selection}
$probeUri=[Uri]'http://127.0.0.1:27880/?in=app'
$port=9222
$targets=@(
  @{type='page';url='http://127.0.0.1:278800/';webSocketDebuggerUrl='ws://127.0.0.1:9222/devtools/page/prefix'},
  @{type='page';url='http://tauri.localhost/';webSocketDebuggerUrl='ws://127.0.0.1:9222/devtools/page/loading'},
  @{type='page';url='http://127.0.0.1:27880/';webSocketDebuggerUrl='ws://example.invalid:9222/devtools/page/foreign'},
  @{type='page';url='http://127.0.0.1:27880/pair/private-code';webSocketDebuggerUrl='ws://127.0.0.1:9222/devtools/page/owned'}
)
$selected=Find-ProbePage $targets
if($selected.webSocketDebuggerUrl -ne 'ws://127.0.0.1:9222/devtools/page/owned'){throw 'Incorrect debugger target'}
if($null -ne (Find-ProbePage $targets[0..2])){throw 'Unrelated target was accepted'}
Write-Output 'owned page selected'
`,
      )
      const child = own(
        Bun.spawn([pwsh as string, "-NoProfile", "-NonInteractive", "-File", script], {
          env: { ...process.env, HOME: root, USERPROFILE: root, TMPDIR: root },
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      expect(await child.exited).toBe(0)
      expect(await new Response(child.stdout).text()).toBe("owned page selected\n")
      expect(await new Response(child.stderr).text()).toBe("")
    })
  },
)

test("qualification waits for a complete server lock rather than its creation", async () => {
  await withOwnedFixture("ql-qualification-lock-test-", async (root) => {
    const path = join(root, "cockpit.lock")
    const ctx = realCtx({ env: { HOME: root, QUALITYLAYER_HOME: root }, cwd: root })
    const expected: Lock = {
      pid: process.pid,
      port: 27880,
      token: "fixture-token",
      started: 1,
      version: "0.0.0-lock-test",
      build: "fixture-build",
      exe: process.execPath,
    }
    writeFileSync(path, "")
    const pending = qualificationServerLock(ctx, process.pid, Date.now() + 2000)
    queueMicrotask(() => writeFileSync(path, JSON.stringify(expected)))
    expect(await pending).toEqual(expected)
  })
})

test("qualification bounds an incomplete lock and rejects another server identity", async () => {
  await withOwnedFixture("ql-qualification-lock-refusal-test-", async (root) => {
    const path = join(root, "cockpit.lock")
    const ctx = realCtx({ env: { HOME: root, QUALITYLAYER_HOME: root }, cwd: root })
    writeFileSync(path, "{")
    await expect(qualificationServerLock(ctx, process.pid, Date.now())).rejects.toThrow(
      "timed out waiting for server lock",
    )
    const other: Lock = {
      pid: process.pid + 1,
      port: 27880,
      token: "other",
      started: 1,
      version: "0.0.0-lock-test",
      build: "fixture-build",
      exe: process.execPath,
    }
    writeFileSync(path, JSON.stringify(other))
    await expect(qualificationServerLock(ctx, process.pid, Date.now() + 2000)).rejects.toThrow(
      "server identity mismatch",
    )
  })
})

async function withOwnedFixture(
  prefix: string,
  run: (root: string, own: <C extends OwnedChild>(child: C) => C) => Promise<void>,
) {
  const root = mkdtempSync(join(tmpdir(), prefix))
  const children: OwnedChild[] = []
  try {
    await run(root, (child) => {
      children.push(child)
      return child
    })
  } finally {
    for (const child of children) await stopOwnedSubprocess(child)
    removeOwnedFixtureDirectory(root)
  }
}

test("qualification deadlines do not retain successful or rejected subprocess wrappers", async () => {
  await withOwnedFixture("ql-qualification-deadline-test-", async (root, own) => {
    const home = join(root, "home"),
      qlHome = join(root, "qualitylayer")
    mkdirSync(home)
    mkdirSync(qlHome)
    const module = JSON.stringify(
      new URL("../../scripts/qualify-deadline.ts", import.meta.url).href,
    )
    // A terminal that forces colour (FORCE_COLOR) would colour the logged 0.
    const { FORCE_COLOR: _, ...plain } = process.env
    for (const pending of ["Promise.resolve(0)", "Promise.reject(new Error('probe rejection'))"]) {
      const child = own(
        Bun.spawn(
          [
            process.execPath,
            "-e",
            `import { qualificationDeadline } from ${module}; try { console.log(await qualificationDeadline(${pending}, 1500, -1)) } catch (error) { console.log(error.message) }`,
          ],
          {
            env: { ...plain, NO_COLOR: "1", HOME: home, QUALITYLAYER_HOME: qlHome },
            cwd: root,
            stdout: "pipe",
            stderr: "pipe",
          },
        ),
      )
      expect(await child.exited).toBe(0)
      expect(await new Response(child.stdout).text()).toBe(
        pending.includes("resolve") ? "0\n" : "probe rejection\n",
      )
      expect(await new Response(child.stderr).text()).toBe("")
    }
  })
})

test("qualification fixture failure waits for its child before removing its owned root", async () => {
  let root = ""
  let child: Bun.Subprocess<"ignore", "pipe", "pipe"> | undefined
  let childExited = false
  await expect(
    withOwnedFixture("ql-qualification-failure-test-", async (ownedRoot, own) => {
      root = ownedRoot
      const home = join(root, "home"),
        qlHome = join(root, "qualitylayer")
      mkdirSync(home)
      mkdirSync(qlHome)
      child = own(
        Bun.spawn([process.execPath, "-e", "console.log('ready'); setInterval(() => {}, 1000)"], {
          cwd: root,
          env: { ...process.env, HOME: home, QUALITYLAYER_HOME: qlHome },
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        }),
      )
      void child.exited.then(() => {
        childExited = true
      })
      expect(new TextDecoder().decode((await child.stdout.getReader().read()).value)).toBe(
        "ready\n",
      )
      throw new Error("fixture assertion failed")
    }),
  ).rejects.toThrow("fixture assertion failed")
  expect(child).toBeDefined()
  expect(childExited).toBe(true)
  expect(existsSync(root)).toBe(false)
})

test("qualification deadline expires without waiting for the pending operation", async () => {
  const started = performance.now()
  expect(await qualificationDeadline(new Promise<number>(() => {}), 30, -1)).toBe(-1)
  expect(performance.now() - started).toBeGreaterThanOrEqual(20)
  await expect(
    qualificationDeadline(Promise.reject(new Error("failed operation")), 1500, -1),
  ).rejects.toThrow("failed operation")
})

test("qualification reads the production direct Start summary and string refusal", () => {
  expect(qualificationRun({ id: "run-1", generation: 2 }, 201)).toEqual({
    id: "run-1",
    generation: 2,
  })
  expect(() => qualificationRun({ run: { id: "legacy" } }, 200)).toThrow("direct run summary")
  expect(() => qualificationRun({ id: "run-1", generation: 0 }, 200)).toThrow("direct run summary")
  expect(() => qualificationRun({ error: "checkout is leased" }, 409)).toThrow("checkout is leased")
  expect(() =>
    qualificationRun({ error: { code: "licence", message: "The trial is missing" } }, 402),
  ).toThrow("production Start refused 402: The trial is missing")
  expect(() => qualificationRun({ error: { message: 5 } }, 403)).toThrow("no start result")
})

test("request substitution preserves paths as JSON values and requires the disposable purpose", () => {
  const request = {
    agent: "codex",
    cwd: "$REPO",
    purpose: { kind: "new-task", request: "Read $REPO/README.md" },
    idempotencyKey: "probe",
    settings: { perm: "own" },
  }
  const repo = '/tmp/qualification with "quotes"/repo'
  expect(qualificationRequest(JSON.stringify(request), repo, "codex")).toEqual({
    ...request,
    cwd: repo,
    purpose: { kind: "new-task", request: `Read ${repo}/README.md` },
  })
  expect(() =>
    qualificationRequest(JSON.stringify({ ...request, cwd: "/real/project" }), repo, "codex"),
  ).toThrow("exact $REPO")
  expect(() =>
    qualificationRequest(
      JSON.stringify({ ...request, purpose: { kind: "task", task: "real-task" } }),
      repo,
      "codex",
    ),
  ).toThrow("disposable new-task")
  expect(() => qualificationRequest(JSON.stringify(request), repo, "claude-code")).toThrow(
    "differs",
  )
  expect(
    sandboxRequest(
      JSON.stringify({ agent: "codex", purpose: { kind: "task", task: "$TASK" }, cwd: "$REPO" }),
      repo,
      "sandbox-task",
    ),
  ).toEqual({ agent: "codex", purpose: { kind: "task", task: "sandbox-task" }, cwd: repo })
})

function resizeCase() {
  const geometry: ResizeGeometry = {
    width: 1100,
    height: 110,
    viewportWidth: 1100,
    viewportHeight: 800,
    splitter: 340,
    minimum: 220,
    vertical: false,
  }
  const socket = {
    id: 1,
    run: "primary",
    generation: 1,
    controller: true,
    canType: true,
    canResize: true,
    closed: false,
  }
  const trace: ResizeTrace = { order: 0, droppedThrough: 0, sockets: [socket], events: [] }
  const add = (kind: ResizeEvent["kind"], values: Partial<ResizeEvent> = {}) => {
    const order = ++trace.order
    trace.events.push({
      order,
      at: order,
      run: "primary",
      socket: 1,
      generation: 1,
      kind,
      ...values,
    })
  }
  add("status", { cols: 110, rows: 11 })
  const before = nativeResizeBaseline(trace, "primary", geometry, 2)
  if (!before) throw new Error("The fixture needs a real current host baseline")
  const after = { ...geometry, height: 90, splitter: 290 }
  const key = () => add("key", { key: "ArrowDown" })
  const request = (values: Partial<ResizeEvent> = {}) =>
    add("request", { cols: 108, rows: 9, geometry: after, ...values })
  const ack = (values: Partial<ResizeEvent> = {}) =>
    add("status", { cols: 108, rows: 9, ...values })
  const receipt = () => nativeResizeReceipt(trace, before, after, "dock", "ArrowDown")
  const eventAt = (index: number) => {
    const event = trace.events[index]
    if (!event) throw new Error("The fixture event is missing")
    return event
  }
  return { trace, socket, before, geometry, after, add, key, request, ack, receipt, eventAt }
}

test("resize receipts reject missing baseline, foreign sockets, stale authority and pre-action acknowledgements", () => {
  const valid = resizeCase()
  expect(nativeResizeReceipt(valid.trace, null, valid.after, "dock", "ArrowDown")).toBeNull()
  expect(valid.receipt()).toBeNull()
  valid.key()
  valid.request()
  expect(valid.receipt()).toBeNull()
  valid.ack()
  expect(valid.receipt()).toMatchObject({
    run: "primary",
    socket: 1,
    generation: 1,
    keyOrder: 2,
    requestOrder: 3,
    ackOrder: 4,
    cols: 108,
    rows: 9,
  })

  for (const change of [
    (f: ReturnType<typeof resizeCase>) => {
      f.socket.controller = false
    },
    (f: ReturnType<typeof resizeCase>) => {
      f.socket.canType = false
    },
    (f: ReturnType<typeof resizeCase>) => {
      f.socket.canResize = false
    },
    (f: ReturnType<typeof resizeCase>) => {
      f.socket.generation = 2
    },
    (f: ReturnType<typeof resizeCase>) => {
      f.socket.closed = true
    },
    (f: ReturnType<typeof resizeCase>) => {
      f.trace.sockets.push({ ...f.socket, id: 2 })
    },
    (f: ReturnType<typeof resizeCase>) => {
      f.trace.droppedThrough = f.before.order + 1
    },
    (f: ReturnType<typeof resizeCase>) => {
      f.eventAt(2).socket = 2
    },
    (f: ReturnType<typeof resizeCase>) => {
      f.eventAt(2).run = "secondary"
    },
    (f: ReturnType<typeof resizeCase>) => {
      f.eventAt(3).generation = 2
    },
    (f: ReturnType<typeof resizeCase>) => {
      f.eventAt(3).rows = 8
    },
    (f: ReturnType<typeof resizeCase>) => {
      f.eventAt(2).cols = 0
    },
  ]) {
    const f = resizeCase()
    f.key()
    f.request()
    f.ack()
    change(f)
    expect(f.receipt()).toBeNull()
  }
  const stale = resizeCase()
  stale.ack()
  stale.key()
  stale.request()
  expect(stale.receipt()).toBeNull()
  const early = resizeCase()
  early.request()
  early.key()
  early.ack()
  expect(early.receipt()).toBeNull()
  const unchanged = resizeCase()
  unchanged.key()
  unchanged.request({ geometry: unchanged.geometry })
  unchanged.ack()
  expect(unchanged.receipt()).toBeNull()
  const noHost = resizeCase()
  noHost.trace.events = []
  expect(nativeResizeBaseline(noHost.trace, "primary", noHost.geometry, 1)).toBeNull()
})

test("ARM native resize trace admits one settled CSS pixel but retains exact authority and acknowledgement", () => {
  const beforeGeometry: ResizeGeometry = {
    width: 519,
    height: 574,
    viewportWidth: 1028,
    viewportHeight: 749,
    splitter: 520,
    minimum: 320,
    vertical: true,
  }
  const requestGeometry = { ...beforeGeometry, width: 470, splitter: 470 }
  const settledGeometry = { ...requestGeometry, width: 469 }
  const identity = { run: "primary", socket: 2, generation: 1 }
  const before = {
    ...identity,
    order: 12,
    at: 1860.1,
    cols: 70,
    rows: 25,
    geometry: beforeGeometry,
  }
  const trace: ResizeTrace = {
    order: 23,
    droppedThrough: 0,
    sockets: [
      {
        id: 2,
        run: "primary",
        generation: 1,
        controller: true,
        canType: true,
        canResize: true,
        closed: false,
      },
    ],
    events: [
      { ...identity, order: 13, at: 1879.5, kind: "key", key: "ArrowRight" },
      {
        ...identity,
        order: 19,
        at: 2070.1,
        kind: "request",
        cols: 63,
        rows: 25,
        geometry: requestGeometry,
      },
      { ...identity, order: 22, at: 2105.1, kind: "status", cols: 63, rows: 25 },
    ],
  }
  const receipt = (geometry = settledGeometry) =>
    nativeResizeReceipt(trace, before, geometry, "dock", "ArrowRight")
  expect(receipt()).toMatchObject({
    keyOrder: 13,
    requestOrder: 19,
    ackOrder: 22,
    cols: 63,
    rows: 25,
  })
  expect(receipt({ ...settledGeometry, width: 471, height: 575 })).not.toBeNull()
  for (const geometry of [
    { ...settledGeometry, width: 468 },
    { ...settledGeometry, height: 576 },
    { ...settledGeometry, viewportWidth: 1027 },
    { ...settledGeometry, viewportHeight: 748 },
    { ...settledGeometry, splitter: 469 },
  ])
    expect(receipt(geometry)).toBeNull()
  const request = trace.events[1] as ResizeEvent
  for (const field of ["width", "height"]) {
    for (const invalid of [Number.NaN, undefined, "470", 0, Number.POSITIVE_INFINITY]) {
      const geometry = { ...requestGeometry }
      Reflect.set(geometry, field, invalid)
      trace.events[1] = { ...request, geometry }
      expect(receipt()).toBeNull()
    }
  }
  trace.events[1] = request
  trace.events[2] = { ...(trace.events[2] as ResizeEvent), cols: 64 }
  expect(receipt()).toBeNull()
  trace.events[2] = { ...trace.events[2], cols: 63, generation: 2 }
  expect(receipt()).toBeNull()
})

test("window resize receipt waits for a new fit and matching host dimensions at the changed viewport", () => {
  const f = resizeCase()
  const after = { ...f.geometry, width: 884, height: 80, viewportWidth: 884, viewportHeight: 611 }
  const receipt = () => nativeResizeReceipt(f.trace, f.before, after, "window")
  // Prior input is deliberately absent from resize-only metadata and cannot admit a snapshot.
  expect(receipt()).toBeNull()
  f.add("request", { cols: 88, rows: 8, geometry: f.geometry })
  f.add("status", { cols: 88, rows: 8 })
  expect(receipt()).toBeNull()
  f.add("request", { cols: 88, rows: 8, geometry: after })
  expect(receipt()).toBeNull()
  f.add("status", { cols: 88, rows: 8 })
  expect(receipt()).toMatchObject({ requestOrder: 4, ackOrder: 5, cols: 88, rows: 8 })
  expect(
    nativeResizeReceipt(
      f.trace,
      f.before,
      { ...after, viewportWidth: 1100, viewportHeight: 800 },
      "window",
    ),
  ).toBeNull()
})

test.each([false, true])(
  "native observer scopes and caps resize receipts with shared sidebar %s",
  (sharedSidebar) => {
    const primary = "00000000-0000-0000-0000-000000000001"
    const secondary = "00000000-0000-0000-0000-000000000002"
    class Socket {
      listeners = new Map<string, ((event: { data?: unknown }) => void)[]>()
      constructor(readonly url: string) {}
      addEventListener(type: string, listener: (event: { data?: unknown }) => void) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
      }
      emit(type: string, data?: unknown) {
        for (const listener of this.listeners.get(type) ?? []) listener({ data })
      }
      send(_data: unknown) {}
    }
    let height = 110,
      splitterValue = 340
    const splitter = {
      getAttribute: (name: string) =>
        ({
          "aria-valuenow": String(splitterValue),
          "aria-valuemin": "220",
          "aria-orientation": "horizontal",
        })[name],
    }
    const root = {
      getAttribute: (name: string) => (name === "data-attachment" ? `${primary}:1:0` : null),
      clientWidth: 1100,
      get clientHeight() {
        return height
      },
      getBoundingClientRect: () => ({ x: 0, y: 0, width: 1100, height }),
    }
    const tab = { getAttribute: () => primary }
    const dock = {
      querySelector: (selector: string) =>
        selector.includes("data-run-tab")
          ? tab
          : selector.includes("role=separator")
            ? sharedSidebar
              ? null
              : splitter
            : root,
    }
    const listeners = new Map<string, ((event: unknown) => void)[]>()
    const document = {
      querySelector: (selector: string) =>
        selector.includes("data-terminal-sidebar-resizer")
          ? sharedSidebar
            ? splitter
            : null
          : selector.includes("role=separator")
            ? sharedSidebar
              ? null
              : splitter
            : selector.includes("data-run-tab")
              ? tab
              : selector.includes("data-terminal-surface")
                ? root
                : selector.includes("data-run-active")
                  ? dock
                  : null,
      querySelectorAll: () => [],
      addEventListener: (type: string, listener: (event: unknown) => void) =>
        listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    }
    const window = { WebSocket: Socket, requestAnimationFrame: () => 1, addEventListener() {} }
    runInNewContext(NATIVE_OBSERVER, {
      window,
      document,
      location: { href: "http://127.0.0.1/", origin: "http://127.0.0.1" },
      innerWidth: 1100,
      innerHeight: 800,
      URL,
      Blob,
      TextDecoder,
      Uint8Array,
      DataView,
      atob,
      btoa,
      performance,
    })
    const state = () =>
      (Reflect.get(window, "__qlQualificationState") as () => { resizeTrace: ResizeTrace })()
    const baseline = () =>
      (Reflect.get(window, "__qlQualificationResizeBaseline") as (run: string) => unknown)(primary)
    const socket = new window.WebSocket(`ws://127.0.0.1/api/agent-runs/${primary}/attach`)
    const viewer = {
      type: "viewer-state",
      generation: 1,
      controller: true,
      canType: true,
      canResize: true,
    }
    socket.emit("message", JSON.stringify(viewer))
    socket.emit("message", encodeFrame({ type: "status", status: "running", cols: 110, rows: 11 }))
    expect(baseline()).toMatchObject({
      run: primary,
      socket: 1,
      generation: 1,
      cols: 110,
      rows: 11,
    })
    const originalOrder = state().resizeTrace.order
    socket.send(encodeFrame({ type: "input", data: new TextEncoder().encode("private nonce") }))
    expect(state().resizeTrace.order).toBe(originalOrder)
    for (const trusted of [false, true])
      for (const listener of listeners.get("keydown") ?? [])
        listener({ key: "ArrowDown", shiftKey: true, isTrusted: trusted, target: splitter })
    height = 90
    splitterValue = 290
    socket.send(encodeFrame({ type: "resize", cols: 108, rows: 9 }))
    socket.emit("message", encodeFrame({ type: "status", status: "running", cols: 108, rows: 9 }))
    expect(state().resizeTrace.events.map((event) => event.kind)).toEqual([
      "status",
      "key",
      "request",
      "status",
    ])
    expect(JSON.stringify(state().resizeTrace)).not.toContain("private nonce")
    const other = new window.WebSocket(`ws://127.0.0.1/api/agent-runs/${secondary}/attach`)
    other.emit("message", JSON.stringify(viewer))
    other.send(encodeFrame({ type: "resize", cols: 90, rows: 9 }))
    expect(state().resizeTrace.events.at(-1)).toMatchObject({
      run: secondary,
      socket: 2,
      geometry: null,
    })
    for (let n = 0; n < 150; n++)
      socket.emit("message", encodeFrame({ type: "status", status: "running", cols: 108, rows: 9 }))
    expect(state().resizeTrace.events).toHaveLength(128)
    expect(state().resizeTrace.droppedThrough).toBeGreaterThan(originalOrder)
    socket.emit("close")
    expect(baseline()).toBeNull()
    for (let n = 3; n < 24; n++)
      new window.WebSocket(
        `ws://127.0.0.1/api/agent-runs/00000000-0000-0000-0000-${String(n).padStart(12, "0")}/attach`,
      )
    expect(state().resizeTrace.sockets).toHaveLength(16)
  },
)

const packet = (bytes: Uint8Array) => `binary:${Buffer.from(bytes).toString("base64")}`
function observation(): NativeObservation {
  const input = encodeFrame({
    type: "input",
    data: new TextEncoder().encode("nonce日本語\x1b[200~line one\nline two\x1b[201~\x1b"),
  })
  return {
    received: [
      `text:${JSON.stringify({ type: "viewer-state", generation: 1, controller: true, canType: true, canResize: true, canStop: true, canTakeControl: true })}`,
      packet(encodeFrame({ type: "replay-end", epoch: 1 })),
    ],
    sent: [packet(input.subarray(0, 5)), packet(input.subarray(5))],
    trusted: [
      { type: "keydown", key: "n", trusted: true },
      { type: "compositionend", data: "日本語", trusted: true },
      { type: "paste", trusted: true },
      { type: "keydown", key: "Escape", trusted: true },
    ],
    errors: [],
    violations: [],
    resources: TERMINAL_FONTS.map((font) => `http://127.0.0.1:27880/terminal-fonts/${font.file}`),
    activeTerminal: true,
    dock: true,
    canvas: true,
    ink: 1200,
    origin: "http://127.0.0.1:27880",
  }
}
test("native observations decode split frames and retain exact UTF-8 and paste LF", () => {
  const actual = observationFrames(observation())
  expect(actual.input.toString()).toBe("nonce日本語\x1b[200~line one\nline two\x1b[201~\x1b")
  expect(Object.values(nativeInputChecks(observation(), "nonce")).every(Boolean)).toBe(true)
})

test("native resource observations allow embedded stylesheet fonts without allowing foreign requests", () => {
  const embeddedFonts = ["geist-latin.woff2", "geist-mono-latin.woff2"].map(
    (file) =>
      `data:font/woff2;base64,${readFileSync(join(import.meta.dir, "../../src/ui/fonts", file)).toString("base64")}`,
  )
  const local = observation()
  local.resources.push(...embeddedFonts)
  expect(nativeInputChecks(local, "nonce").selfRequests).toBe(true)
  expect(nativeInputChecks(local, "nonce").fonts).toBe(true)
  for (const resource of [
    "https://foreign.invalid/font.woff2",
    "http://127.0.0.1:27881/font.woff2",
    "ws://foreign.invalid/socket",
    "wss://foreign.invalid/socket",
    "blob:https://foreign.invalid/font",
    "blob:null/font",
    "file:///tmp/font.woff2",
    "data:text/html;base64,PHNjcmlwdD4=",
    "data:image/png;base64,aW1hZ2U=",
    "data:font/woff2;base64,invalid-base64!",
  ]) {
    expect(
      nativeInputChecks({ ...local, resources: [...local.resources, resource] }, "nonce")
        .selfRequests,
    ).toBe(false)
  }
  const missingTerminalFonts = { ...local, resources: embeddedFonts }
  expect(nativeInputChecks(missingTerminalFonts, "nonce").fonts).toBe(false)
})

test("programmatic input does not count as native typing, IME, paste or Escape", () => {
  const synthetic = observation()
  synthetic.trusted = synthetic.trusted.map((event) => ({ ...event, trusted: false }))
  const checks = nativeInputChecks(synthetic, "nonce")
  expect(checks.nativeKeys).toBe(false)
  expect(checks.ime).toBe(false)
  expect(checks.clipboard).toBe(false)
  expect(checks.escape).toBe(false)
  synthetic.violations.push("font-src: external")
  expect(nativeInputChecks(synthetic, "nonce").csp).toBe(false)
  synthetic.ink = 1
  expect(nativeInputChecks(synthetic, "nonce").drawn).toBe(false)
  synthetic.resources.pop()
  expect(nativeInputChecks(synthetic, "nonce").fonts).toBe(false)
})

test("ordinary Windows input keeps every generic assertion while Japanese IME remains unverified", () => {
  const ordinary = observation()
  ordinary.trusted = ordinary.trusted.filter((event) => !event.type.startsWith("composition"))
  const checks = {
    ...nativeInputChecks(ordinary, "nonce"),
    taskPane: true,
    dockResize: true,
    reconnect: true,
    watching: true,
    resize: true,
    nativeErrors: true,
  }
  expect(checks.ime).toBe(false)
  const verdict = qualificationInputVerdict(checks, false)
  expect(verdict.status).toBe("passed")
  expect(verdict.optionalCoverage.japaneseIme).toMatchObject({
    required: false,
    status: "unverified",
  })
  expect(verdict.checks).toEqual(
    Object.fromEntries(Object.entries(checks).filter(([name]) => name !== "ime")),
  )
  expect(checks.ime).toBe(false)
  for (const name of Object.keys(verdict.checks))
    expect(qualificationInputVerdict({ ...checks, [name]: false }, false).status).toBe("failed")
  const requested = qualificationInputVerdict(checks, true)
  expect(requested.status).toBe("failed")
  expect(requested.checks.ime).toBe(false)
  expect(requested.optionalCoverage.japaneseIme.status).toBe("failed")
  const missing = qualificationInputVerdict({ nativeKeys: true }, true)
  expect(missing.status).toBe("failed")
  expect(missing.optionalCoverage.japaneseIme.status).toBe("unverified")
  const genuine = qualificationInputVerdict(nativeInputChecks(observation(), "nonce"), true)
  expect(genuine.status).toBe("passed")
  expect(genuine.optionalCoverage.japaneseIme.status).toBe("passed")
})

test("Linux qualification is offline and can only launch the fake provider fixture", () => {
  const command = linuxDriverCommand(
    "local-image",
    "/tmp/fixture",
    "/tmp/linux-candidate",
    "/tmp/evidence",
  )
  expect(command.slice(0, 5)).toEqual(["docker", "run", "--rm", "--network", "none"])
  expect(command).toContain("--fake-agent")
  expect(command).not.toContain("--allow-real-agents")
  expect(command).not.toContain("--use-gl")
  expect(command).not.toContain("--disable-gpu")
  const prerequisites = linuxPrerequisiteCommand(
    "local-image",
    "/tmp/fixture",
    "/tmp/linux-candidate",
    "/tmp/evidence",
  )
  expect(prerequisites.slice(0, prerequisites.indexOf("local-image") + 1)).toEqual(
    command.slice(0, command.indexOf("local-image") + 1),
  )
  expect(prerequisites).not.toContain("--allow-real-agents")
  expect(() => qualificationFakeSource("real provider binary")).toThrow(
    "disposable Bun PTY fixture",
  )
  expect(
    qualificationFakeSource("#!/usr/bin/env bun\n// synthetic-input QL_FAKE_EVENTS\n"),
  ).toContain("synthetic-input")
})

test("copied Linux workspace preserves the source workflow import map", async () => {
  await withOwnedFixture("ql-linux-workspace-test-", async (root, own) => {
    const source = resolve(import.meta.dir, "../.."),
      workspace = join(root, "workspace"),
      home = join(root, "home"),
      qlHome = join(root, "qualitylayer")
    for (const dir of [workspace, home, qlHome, join(workspace, "src")]) mkdirSync(dir)
    linuxWorkspaceMetadata(source, workspace)
    cpSync(join(source, "src"), join(workspace, "src"), { recursive: true })
    symlinkSync(join(source, "node_modules"), join(workspace, "node_modules"))
    expect(readFileSync(join(workspace, "package.json"), "utf8")).toBe(
      readFileSync(join(source, "package.json"), "utf8"),
    )
    expect(readFileSync(join(workspace, "tsconfig.json"), "utf8")).toBe(
      readFileSync(join(source, "tsconfig.json"), "utf8"),
    )
    const child = own(
      Bun.spawn(
        [
          process.execPath,
          "-e",
          'import { schemaText } from "#workflow"; console.log(typeof schemaText)',
        ],
        {
          cwd: workspace,
          env: { ...process.env, HOME: home, QUALITYLAYER_HOME: qlHome },
          stdout: "pipe",
          stderr: "pipe",
        },
      ),
    )
    expect(await child.exited).toBe(0)
    expect(await new Response(child.stdout).text()).toBe("function\n")
    expect(await new Response(child.stderr).text()).toBe("")
  })
})

test("glyph fixture keeps the existing fake command dispatcher and adds deterministic output only", () => {
  const source =
    "#!/usr/bin/env bun\n// synthetic-input QL_FAKE_EVENTS\n  const command = (value: string) => {\n    if(value==='!turn') hook('UserPromptSubmit')\n  }"
  const adapted = qualificationGlyphFixture(source)
  expect(adapted).toContain('value === "!glyphs"')
  expect(adapted).toContain("Claude: ⏺")
  expect(adapted).toContain("Codex: •")
  expect(adapted).toContain("if(value==='!turn') hook('UserPromptSubmit')")
  expect(() =>
    qualificationGlyphFixture(source.replace("  const command = (value: string) => {", "changed")),
  ).toThrow("seam changed")
})

test("iOS project and scheme build the owned application and enabled UI test target", () => {
  expect(iosProject()).toContain('productType="com.apple.product-type.bundle.ui-testing"')
  expect(iosProject()).toContain("TEST_TARGET_NAME=TerminalProbe")
  expect(iosScheme()).toContain('TestableReference skipped="NO"')
  expect(iosScheme()).toContain('BlueprintIdentifier="000000000000000000000016"')
})

test("native UI qualification uses its production allocated task route and rejects an invisible Home run", () => {
  const run = qualificationRun({ id: "run", generation: 1, task: "repo~task" }, 200)
  expect(run.task).toBe("repo~task")
  expect(qualificationViewUrl("http://127.0.0.1:27880", run)).toBe(
    "http://127.0.0.1:27880/?in=app#/task/repo~task",
  )
  expect(() => qualificationViewUrl("http://127.0.0.1:27880", { task: undefined })).toThrow(
    "allocated disposable task",
  )
})
