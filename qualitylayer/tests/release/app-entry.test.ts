import { afterAll, expect, test } from "bun:test"
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import type { Browser } from "@playwright/test"
import type { GateFile } from "../../src/core/gate/gate.ts"
import { identityState, listRuns, readRun } from "../../src/core/run/registry.ts"
import type { Question } from "../../src/core/task/question.ts"
import { findChrome } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { createPtyWitness, fixtureHookArguments } from "../helpers/ptyAgent.ts"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"
import {
  type AppEntryProof,
  appEntryBoundary,
  appEntryJourney,
  approveFinalInBrowser,
  assertAppEntryProof,
  expectedFinalApproval,
  observeAppEntryApprovals,
} from "./app-entry.ts"
import * as native from "./run-agent.ts"
import { pairGateApi } from "./run-agent.ts"

let sharedBrowser: Browser | undefined
/**
 * Bun's event loop answers a Playwright call that is the only thing it waits for about a second
 * late, so a short timer runs while the file's browser is open (a page operation then takes
 * milliseconds, not a second).
 */
let heartbeat: ReturnType<typeof setInterval> | undefined

/** One headless Chrome for the file, started by the first test that needs it and closed at the end. */
async function ownBrowser(): Promise<Browser> {
  heartbeat ??= setInterval(() => {}, 20)
  if (!sharedBrowser?.isConnected())
    sharedBrowser = await chromium.launch({
      executablePath: findChrome() ?? undefined,
      headless: true,
    })
  return sharedBrowser
}
afterAll(async () => {
  clearInterval(heartbeat)
  heartbeat = undefined
  const browser = sharedBrowser
  sharedBrowser = undefined
  if (browser?.isConnected()) await browser.close()
}, 10000)

function preserveEntryEvidence(out: string, label: string) {
  const root = process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE
  if (!root || !existsSync(out)) return
  const target = join(root, label)
  mkdirSync(target, { recursive: true })
  for (const file of readdirSync(out))
    if (/\.(json|png)$/.test(file) && statSync(join(out, file)).size <= 32 * 1024 * 1024)
      cpSync(join(out, file), join(target, file))
}

for (const trusted of [true, false])
  test(
    trusted
      ? "a delivered final browser approval survives only its SDK timeout and retains the operation issue"
      : "a delivered final response from synthetic dispatch cannot approve the task",
    async () => {
      const browser = await ownBrowser()
      const page = await browser.newPage()
      const fixture = linkedFinalFixture()
      const proof = { approvalTrace: [], approvalIssues: [] } as unknown as AppEntryProof
      const original = new Error("click: Timeout 10000ms exceeded")
      original.name = "TimeoutError"
      let clicks = 0
      let reads = 0
      let settled = false
      try {
        await observeAppEntryApprovals(page, "http://127.0.0.1:49999", proof, () => "final")
        await page.route("http://127.0.0.1:49999/**", async (route) => {
          if (route.request().url().endsWith("/gate")) {
            await Bun.sleep(40)
            settled = true
            return route.fulfill({ json: { ok: true, target: "final", decision: "approved" } })
          }
          return route.fulfill({
            contentType: "text/html",
            body: `<button onclick='window.approval=fetch("/api/tasks/owned~task/gate",{method:"POST",body:JSON.stringify({decision:"approved",gateId:"final-round",revision:"verified-revision",ship:"only"})}).then(reply=>reply.json())'>Approve result</button>`,
          })
        })
        await page.goto("http://127.0.0.1:49999/")
        const expected = expectedFinalApproval(fixture.task, fixture.gate)
        const pending = approveFinalInBrowser({
          page,
          base: "http://127.0.0.1:49999",
          expected,
          deadline: Date.now() + 2000,
          trace: () => proof.approvalTrace ?? [],
          click: async () => {
            clicks++
            const button = page.getByRole("button", { name: "Approve result", exact: true })
            if (trusted) await button.click()
            else
              await button.evaluate(async (node) => {
                ;(node as HTMLButtonElement).click()
                await (window as unknown as { approval: Promise<unknown> }).approval
              })
            throw original
          },
          outcome: async () => {
            reads++
            expect(settled).toBe(true)
            return {
              task: { ...fixture.task, stage: "shipped" },
              gate: {
                ...fixture.gate,
                decision: "approved",
                by: "cockpit",
                settled: true,
                decided: Date.now(),
              },
            }
          },
          issue: (error) => proof.approvalIssues?.push({ target: "final", at: Date.now(), error }),
        })
        if (!trusted) {
          await expect(pending).rejects.toBe(original)
          expect(reads).toBe(0)
          expect(clicks).toBe(1)
          expect(proof.approvalTrace).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ event: "click", trusted: false }),
              expect.objectContaining({ event: "response", status: 200 }),
            ]),
          )
          expect(proof.approvalIssues).toHaveLength(1)
          return
        }
        const receipt = await pending
        expect(receipt).toMatchObject({
          target: "final",
          status: 200,
          decision: "approved",
          gateId: expected.gateId,
          revision: expected.revision,
          by: "cockpit",
        })
        expect(clicks).toBe(1)
        expect(reads).toBe(1)
        expect(proof.approvalIssues).toEqual([
          {
            target: "final",
            at: expect.any(Number),
            error: "TimeoutError: click: Timeout 10000ms exceeded",
          },
        ])
        expect(
          appEntryBoundary({ ...proof, starts: [], approvals: [], cleanupErrors: [] })
            .approvalIssues,
        ).toEqual(proof.approvalIssues)
      } finally {
        await page.close()
      }
    },
  )

function linkedFinalFixture() {
  const gate: GateFile = {
    id: "final-round",
    revision: "verified-revision",
    target: "final",
    opened: 10,
    decision: "pending",
  }
  const task = {
    id: "owned~task",
    slug: "task",
    stage: "verify",
    action: "final",
    gate: { ...gate, locked: null as string | null, settled: false },
  }
  const question: Question = {
    id: "review-approve-final-round",
    question: "Approve the change?",
    gate: "final",
    gateId: gate.id,
    agent: "codex",
    choices: [{ label: "Approve" }, { label: "Request changes", words: true }],
    recommended: 0,
    number: 1,
    asked: 11,
  }
  return { task, detail: { ...structuredClone(task), question }, gate }
}

test("App entry records a refused native launch after public Start and preserves its request", async () => {
  const began = performance.now()
  const stamp = (phase: string) => {
    if (process.env.QUALITYLAYER_APP_ENTRY_TRACE === "1" || process.env.CI === "true")
      console.error(`App refusal ${phase}: ${Math.round(performance.now() - began)}ms`)
  }
  const browser = await ownBrowser()
  stamp("owned browser ready")
  const repo = await tmpRepo()
  stamp("fixture ready")
  mkdirSync(join(repo.home, ".codex"), { recursive: true })
  const executable = fakeExecutable(
    repo.root,
    "refused-codex",
    "if(process.argv.includes('--version')){console.log('codex-cli 0.162.1');process.exit(0)}console.error('native binary unavailable');process.exit(127)",
  )
  repo.env.QUALITYLAYER_CODEX_BIN = executable
  fakeExecutable(
    join(repo.root, "stubs"),
    "codex",
    "console.error('native binary unavailable');process.exit(127)",
  )
  const server = await startCockpit(repo)
  stamp("server ready")
  const pair = await repo.run(["app", "pair", "--no-open", "--json"])
  const api = await pairGateApi(String(pair.json.url), server.base)
  stamp("API ready")
  const out = join(repo.root, "refused-proof")
  let invalidated = false
  try {
    const failure = await appEntryJourney({
      browser,
      native,
      agent: "codex",
      buildSession: "existing",
      problem: "Add a lines flag",
      repo: repo.repo,
      home: repo.env.QUALITYLAYER_HOME as string,
      base: server.base,
      token: server.token,
      out,
      deadline: Date.now() + 60000,
      captureStart: false,
      log: (line) => {
        if (line === "App entry Start form captured") {
          expect(invalidated).toBe(false)
          expect(existsSync(executable)).toBe(true)
          renameSync(executable, `${executable}.removed`)
          invalidated = true
          writeFileSync(
            join(out, "executable-removed.json"),
            JSON.stringify({ at: Date.now(), selectedExecutablePresent: existsSync(executable) }),
          )
        }
        stamp(line.startsWith("App entry Start:") ? "Start response" : line)
      },
      api,
    }).then(
      () => null,
      (error: Error) => error,
    )
    expect(failure?.message).toContain("App run failed:")
    stamp("journey rejected and browser context closed")
    const proof = JSON.parse(readFileSync(join(out, "app-entry.json"), "utf8"))
    expect(invalidated).toBe(true)
    expect(proof.starts).toHaveLength(1)
    expect(proof.starts[0].status).toBe(200)
    expect(proof.starts[0].request.agent).toBe("codex")
    expect(proof.failedAt).toBeGreaterThanOrEqual(proof.starts[0].at)
    expect(proof.failedAt - proof.starts[0].at).toBeLessThan(3000)
    expect(proof.runtimeWitness).toContainEqual(
      expect.objectContaining({ status: "failed", errorPresent: true }),
    )
    expect(proof.approvals).toEqual([])
    expect(proof.cleanupErrors).toEqual([])
    const saved = (await server.json("/api/tasks")).tasks as {
      id: string
      stage: string
      request: string
      type: string
    }[]
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({
      stage: "plan",
      request: "Add a lines flag",
      type: "feature",
    })
    const runs = listRuns(repo.env.QUALITYLAYER_HOME as string)
    expect(runs).toHaveLength(1)
    expect(runs[0]?.task).toBe(saved[0]?.id)
    expect(runs[0]?.error).toContain("native binary unavailable")
    expect(runs.every((run) => !run.host && !run.lead)).toBe(true)
  } finally {
    preserveEntryEvidence(out, "refused-start")
    stamp("server cleanup begins")
    await server.stop()
    stamp("server stopped")
    repo.cleanup()
    stamp("fixture removed")
  }
})

test("App entry rejects an invalid build choice before account or provider setup", async () => {
  const repo = await tmpRepo()
  try {
    const child = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "run-agent.ts"),
        "--new-task-in-app",
        "--agent",
        "codex",
        "--binary",
        BINARY,
        "--build-session",
        "not-a-session-choice",
      ],
      {
        env: { ...repo.env, CODEX_HOME: join(repo.home, "no-account") },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [code, message] = await Promise.all([child.exited, new Response(child.stderr).text()])
    expect(code).toBe(2)
    expect(message).toContain("App-start gates need")
    expect(await Bun.file(join(repo.home, "no-account/auth.json")).exists()).toBe(false)
  } finally {
    repo.cleanup()
  }
})

/**
 * An external agent that only prints "shipped" and never fires the installed prompt hook, carried
 * through the App journey, which must reject it and clean up its actual run. `deadline` is when the
 * journey's budget ends, in milliseconds from now: its setup (the page, the Settings, the Start
 * form) runs inside it as well.
 */
async function rejectsTerminalOnlySuccess(deadline: number, evidence: string) {
  const browser = await ownBrowser()
  const repo = await tmpRepo()
  mkdirSync(join(repo.home, ".codex"), { recursive: true })
  const fake = fakeExecutable(
    repo.root,
    "codex-entry",
    `
if (process.argv.includes('--version')) { console.log('codex-cli 0.162.1'); process.exit(0) }
console.log('stage shipped; Plan Implement Verify all passed')
process.stdin.resume()
setInterval(() => {}, 1000)
`,
  )
  repo.env.QUALITYLAYER_CODEX_BIN = fake
  const server = await startCockpit(repo)
  const pair = await repo.run(["app", "pair", "--no-open", "--json"])
  const api = await pairGateApi(String(pair.json.url), server.base)
  const out = join(repo.root, "entry-proof")
  try {
    const failure = await appEntryJourney({
      browser,
      native,
      agent: "codex",
      buildSession: "existing",
      problem: "Add a lines flag",
      repo: repo.repo,
      home: repo.env.QUALITYLAYER_HOME as string,
      base: server.base,
      token: server.token,
      out,
      deadline: Date.now() + deadline,
      api,
    }).then(
      () => null,
      (error: Error) => error,
    )
    // The agent only prints "shipped": it never fires the installed prompt hook, so the run never
    // gets a first prompt. The journey rejects it for that at its deadline, whether the deadline
    // falls inside a polling pass, at the end of the loop or before the loop's first pass.
    expect(failure?.message).toContain("did not reach its installed prompt hook")
    const proof = JSON.parse(readFileSync(join(out, "app-entry.json"), "utf8"))
    expect(proof.ok).toBe(false)
    expect(proof.readiness).toMatchObject({ taskPresent: true, firstPromptPresent: false })
    expect(proof.starts).toHaveLength(1)
    expect(proof.starts[0].request.purpose).toEqual({
      kind: "new-task",
      request: "Add a lines flag",
      type: "feature",
    })
    expect(proof.approvals).toEqual([])
    const saved = (await server.json("/api/tasks")).tasks as {
      id: string
      stage: string
      request: string
      type: string
    }[]
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({
      stage: "plan",
      request: "Add a lines flag",
      type: "feature",
    })
    const runs = listRuns(repo.env.QUALITYLAYER_HOME as string)
    expect(runs).toHaveLength(1)
    expect(runs[0]?.task).toBe(saved[0]?.id)
    expect(runs[0]?.cleanup?.complete).toBe(true)
    const host = runs[0]?.host
    if (!host) throw new Error("The actual App run had no owned host receipt")
    expect(identityState(host)).toBe("dead")
  } finally {
    preserveEntryEvidence(out, evidence)
    await server.kill()
    repo.cleanup()
  }
}

// A loaded runner can spend the whole deadline on the setup before the loop (a CI run did: the run
// existed, the loop never ran, and the journey gave its generic timeout). A deadline that is already
// over when the journey begins is that case without the wait: the setup still runs, the Start is
// accepted, and the loop's first pass never happens. It takes a few seconds and runs alone, before
// the journeys that run side by side.
test("App entry names the missing prompt hook when its deadline ends before the first pass over the run", () =>
  rejectsTerminalOnlySuccess(-1, "external-terminal-only-late"))

// The terminal-only journey waits out its deadline and the Codex one waits on its own processes, each
// with a repository, a server, a home and a browser page of its own, so those two run side by side.
// The Claude Code journey runs after them; the tests before these time a response or a click and run alone.
test.concurrent("App entry rejects an external agent's terminal-only success and cleans its actual App run", () =>
  rejectsTerminalOnlySuccess(8000, "external-terminal-only"))

for (const [agent, buildSession] of [
  ["codex", "fresh"],
  ["claude-code", "fresh"],
] as const) {
  const journey = agent === "codex" ? test.concurrent : test
  journey(
    `App entry ${agent}: real workflow, browser approvals and ${buildSession} session identity`,
    async () => {
      const browser = await ownBrowser()
      const repo = await tmpRepo()
      mkdirSync(join(repo.home, agent === "codex" ? ".codex" : ".claude"), { recursive: true })
      repo.env.ENTRY_BINARY = BINARY
      repo.env.ENTRY_ERROR = join(repo.root, "external-error.txt")
      repo.env.ENTRY_HANDOFF = join(repo.root, "external-handoff.json")
      repo.env.ENTRY_CLEAR_SENT = join(repo.root, "entry-proof", "clear-sent.json")
      repo.env.ENTRY_CLEAR_ACK = join(repo.root, "entry-proof", "clear-observed.json")
      repo.env.ENTRY_READABLE_ACK = join(repo.root, "entry-proof", "readable-observed.json")
      repo.env.ENTRY_RENDERED_PROOF = join(repo.root, "entry-proof", "app-entry.json")
      mkdirSync(join(repo.root, "entry-proof"), { recursive: true })
      // A stopped planner may leave its last diagnostic append locked. The fresh
      // builder owns a separate trace, so the planner cannot drop its turn-start.
      const plannerTrace = join(repo.root, "entry-proof", "planner.ndjson")
      const builderTrace = join(repo.root, "entry-proof", "builder.ndjson")
      repo.env.ENTRY_WITNESS = plannerTrace
      repo.env.ENTRY_BUILD_WITNESS = builderTrace
      const fake = fakeExecutable(
        repo.root,
        `entry-${agent}`,
        `
import { randomUUID } from 'node:crypto';
import {writeFileSync,appendFileSync,statSync,mkdirSync,rmdirSync,readFileSync,existsSync} from 'node:fs';
const witnessFactory=(${createPtyWitness.toString()});
let record=witnessFactory(process.env.ENTRY_WITNESS);
const hookArguments=(${fixtureHookArguments.toString()});
const fatal=error=>{writeFileSync(process.env.ENTRY_ERROR,String(error.stack??error));process.exit(1)};
process.on('uncaughtException',fatal);process.on('unhandledRejection',fatal);
const agent=${JSON.stringify(agent)};
const reusedPlanner=false;
if(process.argv.includes('--version')) { console.log(agent==='codex'?'codex-cli 0.162.1':'Claude Code 2.1.296');process.exit(0) }
if(agent==='codex'&&process.argv[2]==='login'&&process.argv[3]==='status') { console.error('Logged in using ChatGPT');process.exit(0) }
if(agent!=='codex'&&process.argv[2]==='auth'&&process.argv[3]==='status') { console.log(JSON.stringify({loggedIn:true,subscriptionType:'max'}));process.exit(0) }
if(process.argv.includes('exec')||process.argv.includes('-p')||process.argv.includes('--print')) {
 const at=process.argv.findIndex(arg=>arg==='-o'||arg==='--output-last-message');
 if(at>=0)writeFileSync(process.argv[at+1],'APPROVE\\nNo findings.\\n');
 console.log(JSON.stringify({type:'result',result:'APPROVE\\nNo findings.'}));process.exit(0);
}
const {runAgent}=await import(${JSON.stringify(new URL("../helpers/scriptedAgent.ts", import.meta.url).href)});
const index=process.argv.indexOf('--session-id');
const session=index>=0?process.argv[index+1]:randomUUID();
const env={...process.env,QUALITYLAYER_SESSION:session,[agent==='codex'?'CODEX_THREAD_ID':'CLAUDE_CODE_SESSION_ID']:session};
let clearedBeforePlan=false;
const readyDeadline=Date.now()+60000;
const ready=async(check)=>{while(!check()){if(Date.now()>=readyDeadline)throw Error('Controlled clear did not reach its real readiness receipt');await Bun.sleep(20)}};
const invoke=async(args,opts={})=>{
 if(agent==='codex'&&!clearedBeforePlan&&args[0]==='gate'&&args[1]==='open'&&args[2]==='plan'){
  await ready(()=>{try{return existsSync(process.env.ENTRY_READABLE_ACK)&&JSON.parse(readFileSync(process.env.ENTRY_RENDERED_PROOF,'utf8')).runs.some(run=>run.nativeSession===session&&run.firstPromptAt&&run.rendered.text.trim())}catch{return false}});
  process.stdout.write(${JSON.stringify("\x1b[3J\x1b[2J\x1b[H")});
  writeFileSync(process.env.ENTRY_CLEAR_SENT,JSON.stringify({readableCaptured:true}));
  await ready(()=>existsSync(process.env.ENTRY_CLEAR_ACK));
  clearedBeforePlan=true;
 }
 const proc=Bun.spawn([process.env.ENTRY_BINARY,'--json',...args],{cwd:opts.cwd??process.cwd(),env:{...env,...opts.env},stdin:opts.input??'ignore',stdout:'pipe',stderr:'pipe'});
 record('cli-start',{verb:args[0],childPid:proc.pid});
 const [stdout,stderr,code]=await Promise.all([new Response(proc.stdout).text(),new Response(proc.stderr).text(),proc.exited]);
 let json={};try{json=JSON.parse(stdout)}catch{}
 record('cli-end',{verb:args[0],childPid:proc.pid,code,phase:json.phase,stop:json.stop});
 return{stdout,stderr,code,json};
};
const fixture={root:${JSON.stringify(repo.root)},repo:process.cwd(),home:process.env.HOME,env,run:invoke,git:async(args,cwd)=>{
 const p=Bun.spawn(['git',...args],{cwd:cwd??process.cwd(),env,stdout:'pipe',stderr:'pipe'});
 const out=await new Response(p.stdout).text();if(await p.exited)throw Error(await new Response(p.stderr).text());return out.trim();
},onCleanup:()=>{},cleanup:()=>{}};
const hook=async(prompt)=>{
 record('prompt-start');
 const p=Bun.spawn([process.env.ENTRY_BINARY,...hookArguments('prompt','UserPromptSubmit',process.argv,env)],{cwd:process.cwd(),env,stdin:Buffer.from(JSON.stringify({hook_event_name:'UserPromptSubmit',session_id:session,cwd:process.cwd(),prompt,permission_mode:'auto'})),stdout:'ignore',stderr:'inherit'});const code=await p.exited;record('prompt-end',{code});
};
let running=false,activeTurns=0;
const turn=async(build,prompt)=>{
 if(build)record=witnessFactory(process.env.ENTRY_BUILD_WITNESS);
 if(!record('turn-start',{build}))throw Error('Could not record fixture turn start');
 if(running)throw Error('A submitted native turn bypassed the queue');running=true;activeTurns++;
 if(activeTurns!==1)throw Error('A submitted native turn overlapped the previous Stop hook');
 await hook(prompt);
 console.log('Native external fixture session '+session+' writing real workflow documents');
 if(build) {
  const task=prompt.trim().split(/\\s+/).at(-1);
  const envOnly=reusedPlanner?await invoke(['next'],{env:{QUALITYLAYER_TASK:task}}):null;
  if(envOnly&&envOnly.json.stop!=='implement')throw Error('Environment selection bypassed the planner stop: '+JSON.stringify(envOnly));
  const entry=await invoke(['build','start','--task',task]);
  writeFileSync(process.env.ENTRY_HANDOFF,JSON.stringify({envOnly:envOnly?.json,explicit:entry.json}));
  if(entry.json.ok!==true||entry.json.stop==='implement')throw Error('Explicit skill build entry did not start the build: '+JSON.stringify(entry));
 }
 const trace=await runAgent(fixture,'',{build,gate:()=> 'external'});
 if(trace.final.json.ok===false){writeFileSync(process.env.ENTRY_ERROR,JSON.stringify(trace.final));console.error(JSON.stringify(trace.final));process.exit(1)}
 console.log('Workflow boundary '+JSON.stringify(trace.final.json));
 record('stop-start',{build});
 const stop=Bun.spawn([process.env.ENTRY_BINARY,'hook','stop'],{cwd:process.cwd(),env,stdin:Buffer.from(JSON.stringify({hook_event_name:'Stop',session_id:session,cwd:process.cwd(),stop_hook_active:false})),stdout:'ignore',stderr:'inherit'});const code=await stop.exited;record('stop-end',{build,code});
 if(reusedPlanner&&!build)await Bun.sleep(5000);
 activeTurns--;running=false;record('turn-end',{build});
};
let turns=Promise.resolve();
const submit=(build,prompt)=>{record('queued',{build});turns=turns.then(()=>turn(build,prompt)).catch(fatal)};
process.stdin.setRawMode?.(true);let buffer='';process.stdin.on('data',data=>{
 record('stdin',{bytes:data.length,enter:/[\\r\\n]/.test(data.toString())});
 buffer+=data.toString();if(!/[\\r\\n]/.test(buffer))return;
 const prompt=buffer.trim();buffer='';if(prompt.includes('implement'))submit(true,prompt);
});
const opening=process.argv.find(arg=>arg.startsWith('Using QualityLayer,')||arg.includes('ql '))??'Using QualityLayer, plan add a version flag';
submit(opening.includes('implement '),opening);await turns;
setInterval(()=>{},1000);
`,
      )
      repo.env[agent === "codex" ? "QUALITYLAYER_CODEX_BIN" : "QUALITYLAYER_CLAUDE_BIN"] = fake
      const server = await startCockpit(repo)
      const paired = await repo.run(["app", "pair", "--no-open", "--json"])
      const api = await pairGateApi(String(paired.json.url), server.base)
      const deadline = Date.now() + 90000
      let finalGateReady = false
      let stoppedPlannerBeforeBuild = false
      const stopCalls: string[] = []
      const observeApi = async (path: string, init?: RequestInit) => {
        const response = await api(path, init)
        if (
          path.startsWith("/api/agent-runs/") &&
          path.endsWith("/control") &&
          init?.method === "POST" &&
          JSON.parse(String(init.body)).action === "stop"
        )
          stopCalls.push(decodeURIComponent(path.split("/").at(-2) ?? ""))
        if (
          path.startsWith("/api/agent-runs/") &&
          path.endsWith("/control") &&
          init?.method === "POST" &&
          JSON.parse(String(init.body)).action === "stop" &&
          listRuns(repo.env.QUALITYLAYER_HOME as string).length === 1
        ) {
          const id = decodeURIComponent(path.split("/").at(-2) ?? "")
          const planner = readRun(repo.env.QUALITYLAYER_HOME as string, id)
          expect(response.ok).toBe(true)
          expect(planner?.purpose.kind).toBe("new-task")
          expect(planner?.status).toBe("stopped")
          expect(planner?.cleanup?.complete).toBe(true)
          expect(planner?.nativeSession).toBeTruthy()
          expect(planner?.host && identityState(planner.host)).toBe("dead")
          const tasks = (await (await api("/api/tasks")).json()) as {
            tasks: { stage: string; gate?: { decision?: string } }[]
          }
          expect(tasks.tasks).toHaveLength(1)
          expect(tasks.tasks[0]).toMatchObject({
            stage: "plan",
            gate: { decision: "pending" },
          })
          stoppedPlannerBeforeBuild = true
        }
        if (agent !== "codex" || path !== "/api/tasks" || init?.method || finalGateReady)
          return response
        const rows = (await response.clone().json()) as {
          tasks: { id: string; stage: string; action: string; gate?: GateFile }[]
        }
        const final = rows.tasks.find(
          (task) =>
            task.stage === "verify" &&
            task.action === "final" &&
            task.gate?.target === "final" &&
            task.gate.decision === "pending",
        )
        if (!final?.gate?.id) return response
        const page = browser
          .contexts()
          .flatMap((context) => context.pages())
          .find((page) => page.url().startsWith(server.base))
        if (!page) throw new Error("Controlled final approval needs the owned App page")
        await page.goto(`${server.base}/?in=app#/task/${encodeURIComponent(final.id)}/verify`)
        const control = page.getByRole("button", { name: "Approve result", exact: true })
        await control.waitFor({ state: "visible", timeout: Math.max(1, deadline - Date.now()) })
        const gateFiles = [
          ...new Bun.Glob("projects/*/tasks/*/gate.json").scanSync({
            cwd: repo.env.QUALITYLAYER_HOME,
            absolute: true,
          }),
        ]
        expect(gateFiles).toHaveLength(1)
        const gateFile = gateFiles[0]
        if (!gateFile) throw new Error("Controlled final approval needs its owned gate file")
        const rawGate = JSON.parse(readFileSync(gateFile, "utf8"))
        expect(rawGate).toMatchObject({ id: final.gate.id, target: "final", decision: "pending" })
        expect(rawGate.revision).toBeTruthy()
        writeFileSync(
          join(repo.root, "entry-proof", "final-gate-ready.json"),
          JSON.stringify({
            task: final.id,
            gateId: final.gate.id,
            revision: rawGate.revision,
            opened: rawGate.opened,
            visibleControl: "single-main-approval",
            visible: true,
          }),
        )
        finalGateReady = true
        return response
      }
      let stopBlankObserver = false
      let blankObserverError: unknown
      const blankObserver = (async () => {
        if (agent !== "codex") return
        while (!stopBlankObserver && Date.now() < deadline) {
          if (existsSync(repo.env.ENTRY_RENDERED_PROOF as string)) {
            const page = browser
              .contexts()
              .flatMap((context) => context.pages())
              .find((page) => page.url().startsWith(server.base))
            const visible = await page
              ?.evaluate(() => {
                const surface = document.querySelector(
                  '[data-run-active="true"] [data-terminal-surface]',
                )
                const tree = surface?.querySelector(".xterm-accessibility-tree")
                const box = surface?.getBoundingClientRect()
                return {
                  present: Boolean(tree),
                  chars: tree?.textContent?.trim().length ?? -1,
                  width: box?.width ?? 0,
                  height: box?.height ?? 0,
                }
              })
              .catch(() => undefined)
            if (visible?.present && visible.chars > 0 && visible.width > 0 && visible.height > 0)
              writeFileSync(repo.env.ENTRY_READABLE_ACK as string, JSON.stringify(visible))
            if (
              existsSync(repo.env.ENTRY_CLEAR_SENT as string) &&
              visible?.present &&
              visible.chars === 0 &&
              visible.width > 0 &&
              visible.height > 0
            ) {
              writeFileSync(repo.env.ENTRY_CLEAR_ACK as string, JSON.stringify(visible))
              return
            }
          }
          await Bun.sleep(20)
        }
      })().catch((error: unknown) => {
        blankObserverError = error
      })
      let fixtureError: unknown
      let cleanupErrors: unknown[] = []
      let afterShippedCalls = 0
      try {
        const result = await appEntryJourney({
          browser,
          native,
          agent,
          buildSession,
          problem: "add a version flag",
          repo: repo.repo,
          home: repo.env.QUALITYLAYER_HOME as string,
          base: server.base,
          token: server.token,
          out: join(repo.root, "entry-proof"),
          deadline,
          aborted: () =>
            blankObserverError !== undefined || existsSync(repo.env.ENTRY_ERROR as string),
          producerWitness: () => {
            const files = [plannerTrace, builderTrace].filter((file) => existsSync(file))
            const bytes = files.reduce((sum, file) => sum + statSync(file).size, 0)
            return {
              bytes,
              events:
                bytes <= 64 * 1024
                  ? files
                      .map((file) => readFileSync(file, "utf8"))
                      .join("\n")
                      .trim()
                      .split("\n")
                      .filter(Boolean)
                      .slice(-12)
                      .map((line) => JSON.parse(line))
                  : [],
            }
          },
          api: observeApi,
          ...(agent === "codex"
            ? {
                afterShipped: async (context: import("./app-entry.ts").AfterShippedContext) => {
                  afterShippedCalls++
                  expect(context.task.stage).toBe("shipped")
                  expect(context.run.id).toBeTruthy()
                  expect(stopCalls).not.toContain(context.run.id)
                  expect(context.run.branch).toBe("ql/native-postapproval-codex")
                  expect(Date.now()).toBeLessThan(context.deadline)
                  return {
                    ok: true,
                    checks: [
                      {
                        name: "after real shipped proof before owned cleanup",
                        ok: true,
                        detail: context.run.id,
                      },
                    ],
                  }
                },
              }
            : {}),
        }).catch((error) => {
          if (existsSync(repo.env.ENTRY_ERROR as string))
            console.error(readFileSync(repo.env.ENTRY_ERROR as string, "utf8").slice(-3000))
          if (process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE) {
            for (const name of ["helpers.json", "verification.json", "checks.json"]) {
              let index = 0
              for (const path of new Bun.Glob(`projects/*/tasks/*/${name}`).scanSync({
                cwd: repo.env.QUALITYLAYER_HOME,
                absolute: true,
              })) {
                cpSync(path, join(repo.root, "entry-proof", `runtime-${index++}-${name}`))
              }
            }
            cpSync(
              join(repo.root, "entry-proof"),
              join(process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE, `${agent}-${buildSession}`),
              { recursive: true },
            )
            const plans = join(repo.repo, "docs", "plans")
            if (existsSync(plans))
              cpSync(
                plans,
                join(
                  process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE,
                  `${agent}-${buildSession}`,
                  "workflow-documents",
                ),
                { recursive: true },
              )
          }
          if (
            process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE &&
            existsSync(repo.env.ENTRY_ERROR as string)
          )
            cpSync(
              repo.env.ENTRY_ERROR as string,
              join(
                process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE,
                `${agent}-${buildSession}`,
                "external-error.txt",
              ),
            )
          throw error
        })
        expect(result.task.stage).toBe("shipped")
        expect(result.proof.ok).toBe(true)
        if (process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE)
          for (const name of ["helpers.json", "verification.json", "checks.json"]) {
            let index = 0
            for (const path of new Bun.Glob(`projects/*/tasks/*/${name}`).scanSync({
              cwd: repo.env.QUALITYLAYER_HOME,
              absolute: true,
            }))
              cpSync(path, join(repo.root, "entry-proof", `runtime-final-${index++}-${name}`))
          }
        if (agent === "codex") {
          const readable = JSON.parse(readFileSync(repo.env.ENTRY_READABLE_ACK as string, "utf8"))
          expect(readable.present).toBe(true)
          expect(readable.chars).toBeGreaterThan(0)
          expect(readable.width).toBeGreaterThan(0)
          expect(readable.height).toBeGreaterThan(0)
          expect(JSON.parse(readFileSync(repo.env.ENTRY_CLEAR_SENT as string, "utf8"))).toEqual({
            readableCaptured: true,
          })
          expect(
            JSON.parse(readFileSync(repo.env.ENTRY_CLEAR_ACK as string, "utf8")),
          ).toMatchObject({
            present: true,
            chars: 0,
          })
        }
        if (process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE)
          cpSync(
            join(repo.root, "entry-proof"),
            join(process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE, `${agent}-${buildSession}`),
            { recursive: true },
          )
        const final = result.proof.approvals.find((approval) => approval.target === "final")
        expect(afterShippedCalls).toBe(agent === "codex" ? 1 : 0)
        if (agent === "codex") {
          expect(result.proof.afterShipped?.ok).toBe(true)
          expect(stopCalls).toContain(result.proof.builder as string)
        }
        expect(final).toMatchObject({ target: "final", status: 200, decision: "approved" })
        expect(final?.question).toBeUndefined()
        if (agent === "codex") {
          const observed = JSON.parse(
            readFileSync(join(repo.root, "entry-proof", "final-gate-ready.json"), "utf8"),
          )
          const files = [
            ...new Bun.Glob("projects/*/tasks/*/gate.json").scanSync({
              cwd: repo.env.QUALITYLAYER_HOME,
              absolute: true,
            }),
          ]
          expect(files).toHaveLength(1)
          const gateFile = files[0]
          if (!gateFile) throw new Error("App final approval lost its owned gate file")
          const gate = JSON.parse(readFileSync(gateFile, "utf8"))
          expect(gate).toMatchObject({
            id: observed.gateId,
            revision: observed.revision,
            target: "final",
            decision: "approved",
            by: "cockpit",
            settled: true,
          })
          expect(final).toMatchObject({
            gateId: observed.gateId,
            revision: observed.revision,
            by: "cockpit",
          })
        }
        expect(result.proof.producerWitness?.bytes).toBeGreaterThan(0)
        expect(result.proof.producerWitness?.bytes).toBeLessThanOrEqual(64 * 1024)
        const producer = readFileSync(builderTrace, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
        expect(producer.some((row) => row.event === "turn-start" && row.build === true)).toBe(true)
        const entry = JSON.parse(readFileSync(repo.env.ENTRY_HANDOFF as string, "utf8"))
        expect(entry.explicit.stop).not.toBe("implement")
        expect(result.proof.starts).toHaveLength(2)
        expect(stoppedPlannerBeforeBuild).toBe(true)
        expect(result.proof.builder).not.toBe(result.proof.planner)
        const builder = result.proof.runs.find((run) => run.id === result.proof.builder)
        expect(builder?.nativeSession).toBeTruthy()
        expect(builder?.nativeSession).not.toBe(result.proof.plannerSession)
        const planner = result.proof.runs.find((run) => run.id === result.proof.planner)
        const plannerStopped = result.proof.handoff?.plannerStopped
        expect(plannerStopped).toMatchObject({
          id: result.proof.planner,
          nativeSession: result.proof.plannerSession,
          generation: 1,
        })
        const builderStart = result.proof.starts.find((entry) => entry.id === result.proof.builder)
        expect(plannerStopped?.at).toBeLessThanOrEqual(builderStart?.at ?? 0)
        expect(() =>
          assertAppEntryProof({
            ...result.proof,
            handoff: result.proof.handoff
              ? { ...result.proof.handoff, plannerStopped: undefined }
              : undefined,
          }),
        ).toThrow("owned planner must stop")
        expect(() =>
          assertAppEntryProof({
            ...result.proof,
            handoff:
              result.proof.handoff && plannerStopped
                ? {
                    ...result.proof.handoff,
                    plannerStopped: { ...plannerStopped, at: (builderStart?.at ?? 0) + 1 },
                  }
                : undefined,
          }),
        ).toThrow("owned planner must stop")
        const grant = join(
          repo.env.QUALITYLAYER_HOME as string,
          "projects",
          result.task.id.split("~")[0] as string,
          "tasks",
          result.task.slug,
          "briefs",
        )
        if (agent === "claude-code") {
          const settingsIdx = planner?.argv.indexOf("--settings") ?? -1
          const rawSettings = settingsIdx >= 0 ? (planner?.argv[settingsIdx + 1] ?? "") : ""
          const parsed = JSON.parse(
            rawSettings.startsWith("{") ? rawSettings : readFileSync(rawSettings, "utf8"),
          ) as { permissions?: { additionalDirectories?: string[] } }
          expect(planner?.argv).not.toContain("--add-dir")
          expect(parsed.permissions?.additionalDirectories).toContain(grant)
        } else {
          expect(planner?.argv[(planner?.argv.indexOf("--add-dir") ?? -1) + 1]).toBe(grant)
        }
        expect(realpathSync(grant)).toBe(
          join(
            realpathSync(repo.env.QUALITYLAYER_HOME as string),
            "projects",
            result.task.id.split("~")[0] as string,
            "tasks",
            result.task.slug,
            "briefs",
          ),
        )
        const inputs = readdirSync(grant, { withFileTypes: true })
        expect(
          inputs.every(
            (entry) => entry.isFile() && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.md$/.test(entry.name),
          ),
        ).toBe(true)
        expect(
          result.proof.runs.every((run) => run.argv[0] === fake && run.cleanup?.complete),
        ).toBe(true)
      } catch (error) {
        fixtureError = error
      } finally {
        preserveEntryEvidence(join(repo.root, "entry-proof"), `${agent}-${buildSession}`)
        stopBlankObserver = true
        const cleanup = await Promise.allSettled([
          blankObserver,
          (async () => {
            try {
              await server.kill()
            } finally {
              repo.cleanup()
            }
          })(),
        ])
        cleanupErrors = cleanup.flatMap((result) =>
          result.status === "rejected" ? [result.reason] : [],
        )
        if (blankObserverError !== undefined) cleanupErrors.push(blankObserverError)
      }
      if (fixtureError !== undefined)
        throw new AggregateError([fixtureError, ...cleanupErrors], "App entry fixture failed", {
          cause: fixtureError,
        })
      if (cleanupErrors.length)
        throw new AggregateError(cleanupErrors, "App entry fixture cleanup failed")
    },
  )
}
