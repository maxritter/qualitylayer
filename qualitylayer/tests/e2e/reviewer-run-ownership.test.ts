import { expect, test } from "bun:test"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { ProcessIdentity } from "../../src/core/run/contracts.ts"
import { nativeProcess } from "../../src/core/run/processes.ts"
import {
  connectHost,
  createRun,
  identityState,
  processIdentity,
  readHost,
  readRun,
  signalOwned,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { windowsJobMembers, windowsProcessBirth } from "../../src/core/run/windows.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { runAgent, SCRIPTED_RISK, writePlanBody } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"

type Witness = {
  pid: number
  nativeStart?: string
  ownerHash?: string | null
  run: string | null
  session: string | null
  hook: unknown
  compiledHookCode?: number
}

async function until(check: () => boolean, ms = 10000) {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error("review ownership evidence timed out")
    await Bun.sleep(20)
  }
}

for (const entry of ["source", "compiled"] as const) {
  for (const action of ["stop", "natural-exit"] as const) {
    test(`${entry} production detached review launches retain cleanup ownership across ${action}`, async () => {
      if (!process.env.QUALITYLAYER_TEST_BINARY)
        throw new Error("Reviewer ownership tests require an explicit immutable candidate")
      const fixture = await tmpRepo()
      const home = fixture.env.QUALITYLAYER_HOME as string
      const witnesses = join(fixture.root, "witnesses")
      const cross = JSON.stringify(join(import.meta.dir, "../../src/core/review/cross.ts"))
      const ctx = JSON.stringify(join(import.meta.dir, "../../src/ctx.ts"))
      const bind = JSON.stringify(join(import.meta.dir, "../../src/core/run/bind.ts"))
      const processes = JSON.stringify(join(import.meta.dir, "../../src/core/run/processes.ts"))
      const windows = process.platform === "win32"
      // Windows has no process table or environment marker to read. Its reviewer is the run's by
      // its Job, which the test reads from outside; the compiled stand-in carries no source module
      // (it cannot embed them), so the in-process hook attempt is made by a Bun child of its own.
      const hookProbe = `import {recordRunHook} from ${bind};import {realCtx} from ${ctx};console.log(JSON.stringify(await recordRunHook(realCtx(),{session_id:"reviewer-session",hook_event_name:"SessionStart"},"")??null))`
      const windowsCodex = `
      import {writeFileSync} from "node:fs";
      if(process.argv.includes("--version")){console.log("codex-cli fixture");process.exit(0)}
      const probe=Bun.spawnSync([${JSON.stringify(process.execPath)},"-e",${JSON.stringify(hookProbe)}],{env:process.env,stdout:"pipe",stderr:"pipe"});
      const hook=probe.exitCode===0?JSON.parse(probe.stdout.toString().trim()||"null"):"probe failed: "+probe.stderr.toString().slice(-400);
      const compiledHookCode=${JSON.stringify(entry)}==="compiled"?Bun.spawnSync([${JSON.stringify(BINARY)},"hook","live"],{env:process.env,stdin:Buffer.from(JSON.stringify({session_id:"reviewer-session",hook_event_name:"SessionStart",cwd:process.cwd()})),stdout:"pipe",stderr:"pipe"}).exitCode:undefined;
      writeFileSync(${JSON.stringify(`${witnesses}-reviewer.json`)},JSON.stringify({pid:process.pid,run:process.env.QUALITYLAYER_RUN??null,session:process.env.CODEX_THREAD_ID??null,hook,compiledHookCode}));
      if(${JSON.stringify(entry)}==="compiled")writeFileSync(${JSON.stringify(`${witnesses}-worker.json`)},JSON.stringify({pid:process.ppid,hook:null}));
      process.stdin.resume();setInterval(()=>{},1000);
    `
      const codex = fakeExecutable(
        fixture.root,
        "codex",
        windows
          ? windowsCodex
          : `
      import {writeFileSync} from "node:fs";
      import {nativeProcess,processOwnerHash} from ${processes};
      import {recordRunHook} from ${bind};
      import {realCtx} from ${ctx};
      if(process.argv.includes("--version")){console.log("codex-cli fixture");process.exit(0)}
      const hook=await recordRunHook(realCtx(),{session_id:"reviewer-session",hook_event_name:"SessionStart"},"");
      const compiledHookCode=${JSON.stringify(entry)}==="compiled"?Bun.spawnSync([${JSON.stringify(BINARY)},"hook","live"],{env:process.env,stdin:Buffer.from(JSON.stringify({session_id:"reviewer-session",hook_event_name:"SessionStart",cwd:process.cwd()})),stdout:"pipe",stderr:"pipe"}).exitCode:undefined;
      writeFileSync(${JSON.stringify(`${witnesses}-reviewer.json`)},JSON.stringify({pid:process.pid,nativeStart:nativeProcess(process.pid)?.nativeStart,ownerHash:processOwnerHash(process.pid),run:process.env.QUALITYLAYER_RUN??null,session:process.env.CODEX_THREAD_ID??null,hook,compiledHookCode}));
      if(${JSON.stringify(entry)}==="compiled"){
        const parent=nativeProcess(process.pid)?.parent;
        writeFileSync(${JSON.stringify(`${witnesses}-worker.json`)},JSON.stringify({pid:parent,nativeStart:nativeProcess(parent)?.nativeStart,ownerHash:processOwnerHash(parent),hook:null}));
      }
      process.stdin.resume();setInterval(()=>{},1000);
    `,
      )
      let compiledSlug = ""
      if (entry === "compiled") {
        await Bun.write(
          join(fixture.home, ".qualitylayer", "config.json"),
          JSON.stringify({ secondOpinion: { enabled: true, plan: "risky", change: "risky" } }),
        )
        fixture.env.CLAUDE_CODE_SESSION_ID = "fixture-planner"
        const planned = await runAgent(fixture, "add a --version flag", { stopAt: "plan" })
        compiledSlug = planned.taskSlug
        if (!compiledSlug) throw new Error("compiled review fixture task was not created")
        // The Plan's gate opens on both of its files; a risk the flow reads is the agents' file's.
        await writePlanBody(
          fixture.repo,
          compiledSlug,
          TASK_PLAN,
          `${TASK_PLAN_AGENTS}\n## Risks\n\n- ${SCRIPTED_RISK}. Guarded by: \`tests/version.test.ts\`.\n`,
        )
        await Bun.write(join(fixture.home, ".codex", "fixture"), "stand-in provider")
        await Bun.write(join(fixture.home, ".claude", "fixture"), "stand-in planner")
      }
      const driver = join(fixture.root, "review-driver.ts")
      writeFileSync(
        driver,
        `
      import {readFileSync,writeFileSync,existsSync} from "node:fs";
      import {startReview,runCrossReview} from ${cross};
      import {realCtx} from ${ctx};
      import {nativeProcess,processOwnerHash} from ${processes};
      const task=JSON.parse(readFileSync(${JSON.stringify(join(fixture.root, "task.json"))},"utf8"));
      const step={point:"plan",by:"codex",name:"Codex",model:"fixture",file:task.dir+"/reviews/plan.md"};
      if(process.argv.includes("review")){
        const mark=process.platform==="win32"?{}:{nativeStart:nativeProcess(process.pid)?.nativeStart,ownerHash:processOwnerHash(process.pid)};
        writeFileSync(${JSON.stringify(`${witnesses}-worker.json`)},JSON.stringify({pid:process.pid,...mark,run:process.env.QUALITYLAYER_RUN??null,session:process.env.CODEX_THREAD_ID??null,hook:null}));
        await runCrossReview(realCtx(),task,"plan",step);
      }else{
        if(${JSON.stringify(entry)}==="compiled"){
          const planningEnv={...process.env};delete planningEnv.CODEX_THREAD_ID;planningEnv.CLAUDE_CODE_SESSION_ID="fixture-planner";
          const opened=Bun.spawnSync([${JSON.stringify(BINARY)},"gate","open","plan","--task",${JSON.stringify(compiledSlug)},"--json"],{env:planningEnv,stdout:"pipe",stderr:"pipe"});
          writeFileSync(${JSON.stringify(`${witnesses}-gate.json`)},JSON.stringify({code:opened.exitCode,stdout:opened.stdout.toString(),stderr:opened.stderr.toString()}));
          if(opened.exitCode!==0)process.exit(opened.exitCode);
        }else await startReview(realCtx(),task,step);
        while(!existsSync(${JSON.stringify(`${witnesses}-reviewer.json`)}))await Bun.sleep(20);
        writeFileSync(${JSON.stringify(`${witnesses}-lead-ready`)},"ready");
        while(!existsSync(${JSON.stringify(`${witnesses}-exit`)}))await Bun.sleep(20);
        process.exit(0);
      }
    `,
      )
      const task = {
        slug: "review-ownership",
        title: "Review ownership",
        type: "feature",
        ui: false,
        depth: "light",
        level: "engineering",
        overrides: [],
        stage: "plan",
        iterations: 0,
        created: Date.now(),
        repoRoot: fixture.repo,
        repoId: "fixture",
        dir: join(fixture.repo, "docs/plans/review-ownership"),
        runtimeDir: join(home, "task-runtime"),
      }
      writeFileSync(join(fixture.root, "task.json"), JSON.stringify(task))
      const run = createRun(home, {
        agent: "codex",
        cwd: fixture.repo,
        purpose: { kind: "new-task", request: "synthetic" },
        idempotencyKey: action,
      })
      writeLaunch(home, run.id, {
        argv: [process.execPath, driver],
        cwd: fixture.repo,
        env: {
          ...fixture.env,
          QUALITYLAYER_RUN: run.id,
          CODEX_THREAD_ID: "lead-session",
          QUALITYLAYER_CODEX_BIN: codex,
          QUALITYLAYER_SESSION_BINARY: "off",
          QUALITYLAYER_REVIEW_TIMEOUT_MS: "60000",
        },
        cols: 30,
        rows: 8,
        colors: { fg: 0x1c1917, bg: 0xfafaf9, cursor: 0x1c1917 },
      })
      const proc = Bun.spawn([BINARY, "agent-host", "--run", run.id], {
        cwd: fixture.repo,
        env: fixture.env,
        stdout: "pipe",
        stderr: "pipe",
      })
      let connection: Awaited<ReturnType<typeof connectHost>> | undefined
      const owned: ProcessIdentity[] = []
      const witness = (role: "worker" | "reviewer") =>
        JSON.parse(readFileSync(`${witnesses}-${role}.json`, "utf8")) as Witness
      const ledger = () => ({
        candidate: BINARY,
        entry,
        action,
        run: readRun(home, run.id),
        host: readHost(home, run.id),
        witnesses: ["worker", "reviewer"].flatMap((role) => {
          const path = `${witnesses}-${role}.json`
          return existsSync(path) ? [JSON.parse(readFileSync(path, "utf8"))] : []
        }),
        gate: existsSync(`${witnesses}-gate.json`)
          ? JSON.parse(readFileSync(`${witnesses}-gate.json`, "utf8"))
          : null,
        processes: owned.map((identity) => ({
          identity,
          state: identityState(identity),
          native: windows ? null : nativeProcess(identity.pid),
        })),
        hostExit: proc.exitCode,
      })
      try {
        await until(() => existsSync(`${witnesses}-lead-ready`), windows ? 40000 : 10000)
        const host = readHost(home, run.id)
        if (!host?.lead || !host.ownerHash) throw new Error("missing host cleanup identity")
        owned.push(host.lead)
        const hostIdentity = processIdentity(proc.pid, "host")
        if (!hostIdentity) throw new Error("missing host identity")
        owned.push(hostIdentity)
        for (const role of ["worker", "reviewer"] as const) {
          const value = witness(role)
          const identity = processIdentity(value.pid, "descendant")
          if (!identity) throw new Error(`missing ${role} identity`)
          if (windows) identity.windowsJob = host.windowsJob
          owned.push(identity)
        }
        // Windows owns a run's processes through its Job, which lists them while they run.
        const inJob =
          windows && host.windowsJob ? windowsJobMembers(host.windowsJob).map((m) => m.pid) : []
        connection = await connectHost(home, run.id)
        if (action === "stop") connection.send({ type: "control", action: "stop", generation: 1 })
        else writeFileSync(`${witnesses}-exit`, "exit")
        await until(() => proc.exitCode !== null, 15000)
        writeFileSync(join(fixture.root, "cleanup-ledger.json"), JSON.stringify(ledger(), null, 2))
        for (const role of ["worker", "reviewer"] as const) {
          const value = witness(role)
          if (windows)
            expect(inJob, `${role} ${value.pid} is a member of the run's Job`).toContain(value.pid)
          else expect(value.ownerHash).toBe(host.ownerHash)
          if (entry === "source" || role === "reviewer") expect(value.run).toBeNull()
          if (role === "reviewer") {
            expect(value.session).toBeNull()
            expect(value.hook).toBeNull()
            if (entry === "compiled") expect(value.compiledHookCode).toBe(0)
          }
        }
        expect(readRun(home, run.id)?.cleanup?.complete).toBe(true)
        expect(readRun(home, run.id)?.task).toBeUndefined()
        expect(readRun(home, run.id)?.runEvents ?? []).toHaveLength(0)
        if (entry === "compiled") {
          const records = await Array.fromAsync(
            new Bun.Glob("projects/*/tasks/*/review-plan.json").scan({ cwd: home }),
          )
          expect(records).toHaveLength(1)
          expect(JSON.parse(readFileSync(join(home, records[0] as string), "utf8")).pid).toBe(
            witness("worker").pid,
          )
          const gone = witness("worker").pid
          expect(windows ? windowsProcessBirth(gone) : nativeProcess(gone)).toBeNull()
        }
        for (const identity of owned) expect(identityState(identity)).toBe("dead")
        console.log(
          JSON.stringify({
            action,
            ownerHash: host.ownerHash,
            cleanup: readRun(home, run.id)?.cleanup,
            processes: owned.map((identity) => ({
              pid: identity.pid,
              state: identityState(identity),
            })),
          }),
        )
      } catch (cause) {
        writeFileSync(join(fixture.root, "failure-ledger.json"), JSON.stringify(ledger(), null, 2))
        console.error(
          `Reviewer ownership failure ledger: ${join(fixture.root, "failure-ledger.json")}`,
        )
        throw cause
      } finally {
        connection?.close()
        const lead = readHost(home, run.id)?.lead
        if (lead) owned.push(lead)
        for (const role of ["worker", "reviewer"] as const) {
          if (!existsSync(`${witnesses}-${role}.json`)) continue
          const value = witness(role)
          const identity = processIdentity(value.pid, "descendant")
          // Windows took each witness's identity (and Job) when it was first seen.
          if (identity && !windows && identity.nativeStart === value.nativeStart)
            owned.push(identity)
        }
        for (const identity of owned)
          if (identityState(identity) === "live") signalOwned(identity, "SIGKILL")
        const hostIdentity = processIdentity(proc.pid, "host")
        if (hostIdentity) signalOwned(hostIdentity, "SIGKILL")
        await proc.exited
        if (!existsSync(join(fixture.root, "failure-ledger.json"))) fixture.cleanup()
      }
      // The stand-in agent is compiled for each test (about 15 s on a Windows runner) before the review starts.
    })
  }
}
