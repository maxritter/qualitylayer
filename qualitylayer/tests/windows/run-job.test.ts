import { dlopen, ptr } from "bun:ffi"
import { describe, expect, test } from "bun:test"
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { windowsUserSid } from "../../src/core/platform.ts"
import type { LaunchRecord } from "../../src/core/run/contracts.ts"
import { controlRun } from "../../src/core/run/control.ts"
import {
  cleanupOwned,
  connectHost,
  createRun,
  identityState,
  processIdentity,
  readHost,
  readRun,
  signalOwned,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { windowsJobMembers } from "../../src/core/run/windows.ts"
import { realCtx } from "../../src/ctx.ts"
import { BINARY, ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

function disableDebugPrivilege() {
  const api = dlopen("advapi32.dll", {
    OpenProcessToken: { args: ["u64", "u32", "ptr"], returns: "i32" },
    LookupPrivilegeValueW: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
    AdjustTokenPrivileges: {
      args: ["u64", "i32", "ptr", "u32", "ptr", "ptr"],
      returns: "i32",
    },
  })
  const kernel = dlopen("kernel32.dll", {
    GetCurrentProcess: { args: [], returns: "u64" },
    CloseHandle: { args: ["u64"], returns: "i32" },
  })
  const token = new BigUint64Array(1),
    disabled = new Uint8Array(16),
    previous = new Uint8Array(16),
    returned = new Uint32Array(1)
  try {
    if (!api.symbols.OpenProcessToken(BigInt(kernel.symbols.GetCurrentProcess()), 0x28, ptr(token)))
      throw new Error("Cannot open fixture token")
    new DataView(disabled.buffer).setUint32(0, 1, true)
    const name = Buffer.from("SeDebugPrivilege\0", "utf16le")
    if (!api.symbols.LookupPrivilegeValueW(null, ptr(name), ptr(disabled, 4)))
      throw new Error("Cannot resolve debug privilege")
    // Elevated runners may bypass process DACLs while this privilege is enabled.
    if (
      !api.symbols.AdjustTokenPrivileges(
        token[0] ?? 0n,
        0,
        ptr(disabled),
        previous.length,
        ptr(previous),
        ptr(returned),
      )
    )
      throw new Error("Cannot disable fixture debug privilege")
  } catch (error) {
    if (token[0]) kernel.symbols.CloseHandle(token[0])
    api.close()
    kernel.close()
    throw error
  }
  return () => {
    try {
      if (!api.symbols.AdjustTokenPrivileges(token[0] ?? 0n, 0, ptr(previous), 0, null, null))
        throw new Error("Cannot restore fixture debug privilege")
    } finally {
      kernel.symbols.CloseHandle(token[0] ?? 0n)
      api.close()
      kernel.close()
    }
  }
}

function denyOwnedProcessQuery(pid: number) {
  const api = dlopen("advapi32.dll", {
    ConvertStringSecurityDescriptorToSecurityDescriptorW: {
      args: ["ptr", "u32", "ptr", "ptr"],
      returns: "i32",
    },
    GetSecurityDescriptorDacl: { args: ["u64", "ptr", "ptr", "ptr"], returns: "i32" },
    SetSecurityInfo: { args: ["u64", "u32", "u32", "ptr", "ptr", "u64", "ptr"], returns: "u32" },
  })
  const kernel = dlopen("kernel32.dll", {
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
    CloseHandle: { args: ["u64"], returns: "i32" },
    LocalFree: { args: ["u64"], returns: "u64" },
  })
  const descriptor = new BigUint64Array(1),
    dacl = new BigUint64Array(1),
    present = new Int32Array(1),
    defaulted = new Int32Array(1)
  const processHandle = BigInt(kernel.symbols.OpenProcess(0x40000, 0, pid))
  if (!processHandle) throw new Error("Cannot open disposable child DACL")
  try {
    const sddl = Buffer.from(
      `D:P(D;;0x1001;;;${windowsUserSid()})(A;;WD;;;${windowsUserSid()})\0`,
      "utf16le",
    )
    if (
      !api.symbols.ConvertStringSecurityDescriptorToSecurityDescriptorW(
        ptr(sddl),
        1,
        ptr(descriptor),
        null,
      )
    )
      throw new Error("Cannot build denied-query child DACL")
    if (
      !api.symbols.GetSecurityDescriptorDacl(
        descriptor[0] ?? 0n,
        ptr(present),
        ptr(dacl),
        ptr(defaulted),
      )
    )
      throw new Error("Cannot read child DACL")
    if (
      api.symbols.SetSecurityInfo(processHandle, 6, 0x80000004, null, null, dacl[0] ?? 0n, null) !==
      0
    )
      throw new Error("Cannot deny disposable child query")
  } finally {
    kernel.symbols.CloseHandle(processHandle)
    if (descriptor[0]) kernel.symbols.LocalFree(descriptor[0])
    api.close()
    kernel.close()
  }
}

async function until(check: () => boolean) {
  const deadline = Date.now() + 15000
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Windows ownership evidence timed out")
    await Bun.sleep(25)
  }
}

type BindingWait = { phase: number; deadline: number }
function bindingWait(
  state: BindingWait,
  progress: unknown,
  generation: number,
  now: number,
): BindingWait {
  if (now > state.deadline) throw new Error("Windows ownership evidence timed out")
  if (!progress || typeof progress !== "object") return state
  const row = progress as { generation?: unknown; phase?: unknown }
  if (row.generation !== generation || typeof row.phase !== "string") return state
  const phase = row.phase.startsWith("next-")
    ? 1
    : row.phase === "hook-started"
      ? 2
      : row.phase.startsWith("helper-refusal-")
        ? 3
        : 0
  return phase > state.phase ? { phase, deadline: now + 15000 } : state
}

async function untilBindingMarker(marker: string, progress: string, generation: number) {
  let state: BindingWait = { phase: 0, deadline: Date.now() + 15000 }
  while (!existsSync(marker)) {
    let observed: unknown
    try {
      observed = JSON.parse(readFileSync(progress, "utf8"))
    } catch {
      /* A progress write may be in flight. */
    }
    state = bindingWait(state, observed, generation, Date.now())
    await Bun.sleep(25)
  }
}

test("binding marker budget separates startup, next, hook and helper refusal without extending a stalled phase", () => {
  let state = { phase: 0, deadline: 15000 }
  state = bindingWait(state, { generation: 1, phase: "next-started" }, 1, 100)
  state = bindingWait(state, { generation: 1, phase: "hook-started" }, 1, 14500)
  state = bindingWait(state, { generation: 1, phase: "helper-refusal-launched" }, 1, 14787)
  expect(state.deadline).toBe(29787)
  expect(bindingWait(state, { generation: 1, phase: "helper-refusal-pending" }, 1, 20000)).toEqual(
    state,
  )
  expect(() =>
    bindingWait(state, { generation: 1, phase: "helper-refusal-pending" }, 1, 29788),
  ).toThrow("timed out")
})

test("binding marker budget ignores old generations, repeated progress and phases arriving after expiry", () => {
  const state = { phase: 1, deadline: 15000 }
  expect(bindingWait(state, { generation: 1, phase: "helper-refusal-launched" }, 2, 14000)).toEqual(
    state,
  )
  expect(bindingWait(state, { generation: 2, phase: "next-pending" }, 2, 14900)).toEqual(state)
  expect(() => bindingWait(state, { generation: 2, phase: "hook-started" }, 2, 15001)).toThrow(
    "timed out",
  )
})

describe.skipIf(process.platform !== "win32")("native Windows Job lifecycle", () => {
  test("installed Rust launcher task verbs and hooks survive nested Windows shells and two Stop/Resume generations", async () => {
    await ensureBuilt()
    const sourceLauncher = process.env.QUALITYLAYER_TEST_LAUNCHER
    if (!sourceLauncher || !existsSync(sourceLauncher))
      throw new Error(
        "QUALITYLAYER_TEST_LAUNCHER must name the matching native Rust launcher; Windows CI builds it before this contract",
      )
    const pe = readFileSync(sourceLauncher),
      peAt = pe.readUInt32LE(0x3c)
    if (
      pe.toString("ascii", peAt, peAt + 4) !== "PE\0\0" ||
      pe.readUInt16LE(peAt + 4) !== (process.arch === "arm64" ? 0xaa64 : 0x8664)
    )
      throw new Error("The Rust launcher does not match the native Windows architecture")
    const fixture = await tmpRepo()
    const home = fixture.env.QUALITYLAYER_HOME
    if (!home) throw new Error("Missing temporary run home")
    const launcher = join(home, "bin", "qualitylayer.exe")
    const cli = join(fixture.root, "App", "qualitylayer-cli.exe")
    mkdirSync(dirname(launcher), { recursive: true })
    mkdirSync(dirname(cli), { recursive: true })
    copyFileSync(sourceLauncher, launcher)
    copyFileSync(BINARY, cli)
    writeFileSync(
      join(home, "app.json"),
      JSON.stringify({ cli, version: "windows-binding-fixture" }),
    )
    const nativeSession = "00000000-0000-4000-8000-000000000015"
    const run = createRun(home, {
      agent: "claude-code",
      cwd: fixture.repo,
      nativeSession,
      purpose: { kind: "new-task", request: "Plan a small Windows fixture change" },
      idempotencyKey: "windows-binding",
    })
    const script = join(fixture.root, "native-lead.js")
    const marker = (generation: number) => join(fixture.root, `binding-${generation}.json`)
    const progress = join(fixture.root, "binding-progress.json")
    const runFile = join(home, "runs", run.id, "run.json")
    const hostFile = join(home, "runs", run.id, "host.json")
    const psQuote = (value: string) => `'${value.replace(/'/g, "''")}'`
    const shellCommand = (args: string[]) =>
      Buffer.from(
        `& ${[launcher, ...args].map(psQuote).join(" ")}; exit $LASTEXITCODE`,
        "utf16le",
      ).toString("base64")
    const first = shellCommand(["task", "start", "Add a Windows fixture greeting", "--json"])
    const again = shellCommand(["task", "takeover", "--json"])
    writeFileSync(
      script,
      `
import {renameSync} from 'node:fs';
const home=${JSON.stringify(home)},runFile=${JSON.stringify(runFile)},hostFile=${JSON.stringify(hostFile)};
const generation=(await Bun.file(runFile).json()).generation;
const progress=async(phase,detail={})=>Bun.write(${JSON.stringify(progress)},JSON.stringify({phase,generation,pid:process.pid,at:new Date().toISOString(),...detail}));
await progress('lead-started');
const deadline=Date.now()+10000;
while(true){try{const h=await Bun.file(hostFile).json();if(h.status==='running'&&h.lead?.pid===process.pid)break}catch{}if(Date.now()>deadline)throw Error('lead not registered');await Bun.sleep(25)}
const run=await Bun.file(runFile).json();
await progress('next-started');
const shell=Bun.spawn([process.env.ComSpec||'cmd.exe','/d','/s','/c','powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand '+(run.task?${JSON.stringify(again)}:${JSON.stringify(first)})],{env:process.env,cwd:${JSON.stringify(fixture.repo)},stdout:'pipe',stderr:'pipe'});
const capture=async(stream,append)=>{const decoder=new TextDecoder();for await(const chunk of stream)append(decoder.decode(chunk,{stream:true}));append(decoder.decode())};
let out='',err='',code;
const nextReport=setTimeout(()=>{void progress('next-pending',{shellPid:shell.pid,shellExitCode:shell.exitCode,out:out.slice(-8192),err:err.slice(-8192)}).catch(()=>{})},5000);
try{[,,code]=await Promise.all([capture(shell.stdout,text=>out+=text),capture(shell.stderr,text=>err+=text),shell.exited])}finally{clearTimeout(nextReport)}
await progress('hook-started',{nextCode:code,nextOut:out.slice(-4096),nextErr:err.slice(-4096)});
const hookPayload=JSON.stringify({session_id:${JSON.stringify(nativeSession)},hook_event_name:'PreToolUse',cwd:${JSON.stringify(fixture.repo)}});
const hook=Bun.spawn([${JSON.stringify(launcher)},'hook','live'],{env:process.env,cwd:${JSON.stringify(fixture.repo)},stdin:new Blob([hookPayload]),stdout:'pipe',stderr:'pipe'});
const [hookOut,hookErr,hookCode]=await Promise.all([new Response(hook.stdout).text(),new Response(hook.stderr).text(),hook.exited]);
await progress('helper-refusal-started',{hookCode,hookOut:hookOut.slice(-4096),hookErr:hookErr.slice(-4096)});
const foreignEnv={...process.env,CLAUDE_CODE_SESSION_ID:'helper-session'};
const bindingOf=(run)=>JSON.stringify({task:run.task,generation:run.generation,nativeSession:run.nativeSession});
const beforePassive=bindingOf(await Bun.file(runFile).json());
const passive=Bun.spawn([${JSON.stringify(launcher)},'next','--json'],{env:foreignEnv,cwd:${JSON.stringify(fixture.repo)},stdout:'pipe',stderr:'pipe'});
const [passiveOut,passiveErr,passiveCode]=await Promise.all([new Response(passive.stdout).text(),new Response(passive.stderr).text(),passive.exited]);
const passiveBindingUnchanged=beforePassive===bindingOf(await Bun.file(runFile).json());
const wrong=Bun.spawn([${JSON.stringify(launcher)},'brief','plan','--json'],{env:foreignEnv,cwd:${JSON.stringify(fixture.repo)},stdout:'pipe',stderr:'pipe'});
let wrongOut='',wrongErr='';
await progress('helper-refusal-launched',{wrongPid:wrong.pid,hookCode,hookOut:hookOut.slice(-4096),hookErr:hookErr.slice(-4096)});
const pendingReport=setTimeout(()=>{void progress('helper-refusal-pending',{wrongPid:wrong.pid,wrongExitCode:wrong.exitCode,wrongOut,wrongErr}).catch(()=>{})},5000);
let wrongCode;
try{[,,wrongCode]=await Promise.all([capture(wrong.stdout,text=>wrongOut=(wrongOut+text).slice(-8192)),capture(wrong.stderr,text=>wrongErr=(wrongErr+text).slice(-8192)),wrong.exited])}finally{clearTimeout(pendingReport)}
const marker=${JSON.stringify(fixture.root)}+'/binding-'+run.generation+'.json';
await Bun.write(marker+'.tmp',JSON.stringify({generation:run.generation,pid:process.pid,code,out,err,hookPayload,hookOut,hookErr,hookCode,passiveCode,passiveOut,passiveErr,passiveBindingUnchanged,wrongCode,wrongOut,wrongErr}));renameSync(marker+'.tmp',marker);
await progress('complete');
setInterval(()=>{},1000);
`,
    )
    const launch: LaunchRecord = {
      argv: [process.execPath, script],
      cwd: fixture.repo,
      env: { ...fixture.env, QUALITYLAYER_RUN: run.id, CLAUDE_CODE_SESSION_ID: nativeSession },
      cols: 80,
      rows: 24,
      colors: { fg: 0xffffff, bg: 0, cursor: 0xffffff },
    }
    const transcript = join(
      fixture.home,
      ".claude",
      "projects",
      fixture.repo.replace(/[^a-zA-Z0-9]/g, "-"),
      `${nativeSession}.jsonl`,
    )
    mkdirSync(dirname(transcript), { recursive: true })
    writeFileSync(transcript, "{}\n")
    writeLaunch(home, run.id, launch)
    const ctx = realCtx({ cwd: fixture.repo, env: fixture.env })
    const host = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
      env: fixture.env,
      cwd: fixture.repo,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    })
    let hostErrors = ""
    const readHostErrors = (async () => {
      const decoder = new TextDecoder()
      for await (const chunk of host.stderr) {
        hostErrors = (hostErrors + decoder.decode(chunk, { stream: true })).slice(-8192)
      }
    })()
    const hostIdentity = () => readRun(home, run.id)
    let task: string | undefined
    try {
      for (let generation = 1; generation <= 3; generation++) {
        await untilBindingMarker(marker(generation), progress, generation).catch((cause) => {
          const phase = existsSync(progress) ? readFileSync(progress, "utf8") : "lead not started"
          throw new Error(
            `${String(cause)}; generation ${generation}; ${phase}; run ${JSON.stringify(hostIdentity())}; host stderr ${hostErrors}`,
          )
        })
        const observed = JSON.parse(readFileSync(marker(generation), "utf8")) as {
          code: number
          out: string
          err: string
          hookCode: number
          hookPayload: string
          hookErr: string
          hookOut: string
          passiveCode: number
          passiveOut: string
          passiveErr: string
          passiveBindingUnchanged: boolean
          wrongCode: number
          wrongOut: string
        }
        expect(observed.code, observed.err || observed.out).toBe(0)
        expect(JSON.parse(observed.out)).toMatchObject({ ok: true })
        expect(observed.hookCode, observed.hookErr || observed.hookOut).toBe(0)
        expect(JSON.parse(observed.hookPayload)).toMatchObject({
          session_id: nativeSession,
          hook_event_name: "PreToolUse",
          cwd: fixture.repo,
        })
        expect(observed.passiveCode, observed.passiveErr || observed.passiveOut).toBe(0)
        expect(JSON.parse(observed.passiveOut)).toMatchObject({ ok: true })
        expect(observed.passiveBindingUnchanged).toBe(true)
        expect(observed.wrongCode, observed.wrongOut).not.toBe(0)
        expect(JSON.parse(observed.wrongOut)).toMatchObject({
          ok: false,
          error: { code: "bad_args" },
        })
        const current = hostIdentity()
        if (!current?.lead || !current.task) throw new Error("Managed next did not bind its task")
        task ??= current.task
        expect(current.task).toBe(task)
        expect(current.generation).toBe(generation)
        expect(current.nativeSession).toBe(nativeSession)
        expect(
          current.runEvents?.some((event) => event.lead && event.event === "PreToolUse"),
          observed.hookErr || observed.hookOut || observed.hookPayload,
        ).toBe(true)
        const job = readHost(home, run.id)?.windowsJob
        if (!job) throw new Error("Managed lead has no Windows Job")
        expect(windowsJobMembers(job).some((member) => member.pid === current.lead?.pid)).toBe(true)
        const stopped = await controlRun(ctx, current, { action: "stop", generation })
        expect(stopped.status).toBe("stopped")
        expect(stopped.cleanup?.complete).toBe(true)
        if (generation < 3) {
          const resumed = await controlRun(
            ctx,
            stopped,
            { action: "resume", generation },
            {
              prepareResume: async () => ({
                launch,
                binary: { path: BINARY, version: "windows-fixture" },
              }),
              hostCommand: (id) => [BINARY, "agent-host", "--run", id],
            },
          )
          expect(resumed.generation).toBe(generation + 1)
        }
      }
    } finally {
      const current = hostIdentity()
      if (current && current.status !== "stopped")
        await controlRun(ctx, current, { action: "stop", generation: current.generation }).catch(
          () => {},
        )
      if (host.exitCode === null) host.kill("SIGKILL")
      await host.exited
      await readHostErrors
      fixture.cleanup()
    }
  })

  for (const mode of ["stop", "crash", "denied", "lead-exit"] as const)
    test(
      mode === "lead-exit"
        ? "natural lead exit cleans a silent reparented Job descendant"
        : mode === "denied"
          ? "denied native handles cannot report cleanup success"
          : mode === "crash"
            ? "host crash kills inherited tree without sentinel"
            : "Stop acknowledges full tree cleanup without killing sentinel",
      async () => {
        await ensureBuilt()
        const fixture = await tmpRepo()
        const run = createRun(fixture.home, {
          agent: "other",
          cwd: fixture.repo,
          purpose: { kind: "new-task", request: "Job lifecycle" },
          idempotencyKey: "job",
        })
        const marker = join(fixture.root, "members.json")
        const script = join(fixture.root, "family.js")
        const grandchildScript = join(fixture.root, "grandchild.js")
        const grandchildMarker = join(fixture.root, "grandchild.json")
        const release = join(fixture.root, "release-lead")
        const nativeModule = pathToFileURL(
          join(import.meta.dir, "../../src/core/run/windows.ts"),
        ).href
        const hostFile = join(fixture.home, "runs", run.id, "host.json")
        const firstStep = `import {renameSync} from 'node:fs';import {windowsJobMembers} from ${JSON.stringify(nativeModule)};const scope=(await Bun.file(${JSON.stringify(hostFile)}).json()).windowsJob;const member=windowsJobMembers(scope).some(p=>p.pid===process.pid);async function publish(path,value){await Bun.write(path+'.tmp',JSON.stringify(value));renameSync(path+'.tmp',path)}`
        writeFileSync(
          grandchildScript,
          `${firstStep}await publish(${JSON.stringify(grandchildMarker)},{pid:process.pid,member});setInterval(()=>{},1000)`,
        )
        writeFileSync(
          script,
          `${firstStep}const child=Bun.spawn([process.execPath,${JSON.stringify(grandchildScript)}],{stdin:'ignore',stdout:'ignore',stderr:'ignore'});const deadline=Date.now()+10000;while(!(await Bun.file(${JSON.stringify(grandchildMarker)}).exists())){if(Date.now()>deadline)throw Error('grandchild first-step evidence missing');await Bun.sleep(25)}const grandchild=await Bun.file(${JSON.stringify(grandchildMarker)}).json();await publish(${JSON.stringify(marker)},{pids:[process.pid,child.pid],firstStep:[member,grandchild.member]});setInterval(async()=>{if(await Bun.file(${JSON.stringify(release)}).exists())process.exit(0)},25)`,
        )
        const sentinel = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
          env: fixture.env,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        })
        writeLaunch(fixture.home, run.id, {
          argv: [process.execPath, script],
          cwd: fixture.repo,
          env: fixture.env,
          cols: 80,
          rows: 24,
          colors: { fg: 0xffffff, bg: 0, cursor: 0xffffff },
        })
        const host = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
          env: { ...fixture.env, QUALITYLAYER_HOME: fixture.home },
          cwd: fixture.repo,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "pipe",
        })
        let connection: Awaited<ReturnType<typeof connectHost>> | undefined
        let restoreDebugPrivilege: (() => void) | undefined
        try {
          await until(
            () => existsSync(marker) && readHost(fixture.home, run.id)?.status === "running",
          )
          const record = readHost(fixture.home, run.id)
          if (!record?.windowsJob) throw new Error("Host did not persist its Windows Job")
          const observed = JSON.parse(readFileSync(marker, "utf8")) as {
            pids: number[]
            firstStep: boolean[]
          }
          expect(observed.firstStep).toEqual([true, true])
          const pids = observed.pids
          const members = windowsJobMembers(record.windowsJob)
          expect(members.map((p) => p.pid)).toEqual(expect.arrayContaining([host.pid, ...pids]))
          const identities = pids.map((pid) => {
            const identity = processIdentity(pid, "descendant")
            if (!identity) throw new Error("Missing native child creation identity")
            return identity
          })
          const first = identities[0]
          if (!first) throw new Error("No immediate child was observed")
          const changed = { ...first, processStart: "1", nativeStart: "1" }
          expect(identityState(changed)).toBe("dead")
          expect(signalOwned({ ...changed, windowsJob: record.windowsJob }, "SIGKILL")).toBe(false)
          const sentinelIdentity = processIdentity(sentinel.pid, "descendant")
          if (!sentinelIdentity) throw new Error("Missing sentinel creation identity")
          expect(() =>
            signalOwned({ ...sentinelIdentity, windowsJob: record.windowsJob }, "SIGKILL"),
          ).toThrow("membership cannot be verified")
          connection = await connectHost(fixture.home, run.id)
          let acknowledged = false,
            attached = false
          connection.onFrame((frame) => {
            if (frame.type === "exit") acknowledged = frame.cleanupComplete
            if (frame.type === "replay-end") attached = true
          })
          connection.send({ type: "attach", generation: run.generation })
          await until(() => attached)
          if (mode === "denied") {
            restoreDebugPrivilege = disableDebugPrivilege()
            denyOwnedProcessQuery(first.pid)
            expect(identityState(first)).toBe("unverified")
            const cleanup = await cleanupOwned(record.lead, record.descendants)
            expect(cleanup.complete).toBe(false)
            expect(cleanup.errors.length).toBeGreaterThan(0)
            expect(cleanup.unverified.some((identity) => identity.pid === first.pid)).toBe(true)
            expect(host.exitCode).toBeNull()
            host.kill("SIGKILL")
          } else if (mode === "crash") host.kill("SIGKILL")
          else if (mode === "lead-exit") writeFileSync(release, "exit")
          else connection.send({ type: "control", action: "stop", generation: run.generation })
          await until(() => identities.every((identity) => identityState(identity) === "dead"))
          await host.exited
          if (mode === "stop" || mode === "lead-exit") {
            expect(acknowledged).toBe(true)
            expect(readHost(fixture.home, run.id)?.cleanup?.complete).toBe(true)
          }
          expect(sentinel.exitCode).toBeNull()
        } finally {
          connection?.close()
          if (host.exitCode === null) host.kill("SIGKILL")
          if (sentinel.exitCode === null) sentinel.kill("SIGKILL")
          await Promise.all([host.exited, sentinel.exited])
          restoreDebugPrivilege?.()
          fixture.cleanup()
        }
      },
    )
})
