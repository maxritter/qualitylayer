import { afterAll, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { findChrome } from "../../scripts/chrome.ts"
import { startupEvidence, startupProcessIdentity } from "../../scripts/cockpit-startup-evidence.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { BINARY } from "../helpers/tmpRepo.ts"

const root = mkdtempSync(join(tmpdir(), "ql-cockpit-regression-"))
const checker = join(import.meta.dir, "../../scripts/check-cockpit.ts")
const browser = findChrome()

afterAll(() => rmSync(root, { recursive: true, force: true }))

test("startup evidence keeps monotonic first observations and bounded summaries without lock secrets", () => {
  let tick = 10,
    wall = 1000
  const trace = startupEvidence(
    () => tick,
    () => wall,
  )
  trace.observe({ exitCode: null, signalCode: null })
  tick = 20
  trace.lock({ pid: 7, port: 48484, token: "private-lock-token" }, 9)
  tick = 25
  trace.lock({ pid: 8, port: 48485, token: "another-secret" }, 9)
  tick = 30
  trace.lock({ pid: 9, port: 48486, token: "matching-secret" }, 9)
  const before = trace.beforeCleanup({ exitCode: null, signalCode: null })
  tick = 40
  wall = 1
  trace.lockFailed(Object.assign(new Error("unreadable"), { code: "ENOENT" }))
  trace.lockFailed(new SyntaxError("private-lock-content"))
  const value = trace.value()
  expect(value.firstObservation?.elapsedMs).toBe(0)
  expect(value.firstLock?.elapsedMs).toBe(10)
  expect(value.firstMatchingLock?.elapsedMs).toBe(20)
  expect(value.mismatchedLock).toMatchObject({
    observations: 2,
    first: { pid: 7 },
    last: { pid: 8 },
  })
  expect(before).toMatchObject({ elapsedMs: 20, exitCode: null, signalCode: null })
  expect(value.elapsedMs).toBe(30)
  expect(value.lockReadFailure).toMatchObject({
    firstCode: "ENOENT",
    lastCode: "invalid-json",
    observations: 2,
  })
  expect(JSON.stringify(value)).not.toMatch(
    /private-lock-token|another-secret|matching-secret|private-lock-content/,
  )
})

test.skipIf(process.platform === "win32")(
  "startup identity uses a bounded fixed system tool for the current fixture process",
  () => {
    const identity = startupProcessIdentity(process.pid)
    expect(identity.pid).toBe(process.pid)
    expect(identity.existence).toBe("alive")
    expect(identity.tool).toMatch(/^\/(bin|usr\/bin)\/ps$/)
    expect(identity.started).toBeGreaterThan(0)
    expect(identity.command).not.toBe("unavailable")
    expect(identity.command.length).toBeLessThanOrEqual(1024)
  },
)

test("--test-build requires an explicit build and creates no temporary artifact", async () => {
  const temporary = mkdtempSync(join(root, "flags-"))
  const child = Bun.spawn([process.execPath, checker, "--test-build"], {
    env: { ...process.env, TMPDIR: temporary, TMP: temporary, TEMP: temporary },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect(code).toBe(2)
  expect(out + err).toContain("--test-build requires --build")
  expect(readdirSync(temporary)).toEqual([])
})

test("startup failure retains bounded redacted output after fixture cleanup", async () => {
  const directory = mkdtempSync(join(root, "startup-failure-"))
  const binary = fakeExecutable(
    directory,
    "failed-server",
    'process.stdout.write("x".repeat(9000) + "\\nstartup-out token=private-token\\n"); process.stderr.write("startup-err Bearer private-bearer\\n"); process.exit(23);',
  )
  const child = Bun.spawn([process.execPath, checker, binary], {
    env: { ...process.env, TMPDIR: directory, TMP: directory, TEMP: directory },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect(code).toBe(1)
  expect(out + err).not.toContain("private-token")
  expect(out + err).not.toContain("private-bearer")
  const evidence = (out + err).match(/startup diagnostics: (.+)/)?.[1]
  expect(evidence).toBeDefined()
  const record = JSON.parse(readFileSync(evidence as string, "utf8"))
  expect(record.exitCode).toBe(23)
  expect(record.stdout.bytes).toBeGreaterThan(9000)
  expect(record.stdout.tail).toContain("startup-out")
  expect(record.stderr.tail).toContain("startup-err")
  expect(record.stdout.tail.length).toBeLessThanOrEqual(4096)
  expect(JSON.stringify(record)).not.toMatch(/private-token|private-bearer/)
  expect(record.binarySha256).toMatch(/^[0-9a-f]{64}$/)
  expect(record.processIdentity.pid).toBeGreaterThan(0)
  expect(record.retainedBinary).toBeNull()
  expect(record.retention).toBe("Caller owns the supplied binary")
  expect(existsSync(record.fixture)).toBe(false)
  expect(readdirSync(directory).filter((name) => name.startsWith("ql-cockpit-check-"))).toEqual([])
})

test("startup failure distinguishes first lock PID mismatch and pre-cleanup process state without leaking tokens", async () => {
  const directory = mkdtempSync(join(root, "startup-observation-"))
  const binary = fakeExecutable(
    directory,
    "wrong-lock",
    `import {mkdirSync,writeFileSync} from "node:fs"; import {join} from "node:path";mkdirSync(process.env.QUALITYLAYER_HOME,{recursive:true});writeFileSync(join(process.env.QUALITYLAYER_HOME,"cockpit.lock"),JSON.stringify({pid:process.pid+1,port:48484,token:"private-lock-token"}));setTimeout(()=>process.exit(23),250);`,
  )
  const child = Bun.spawn([process.execPath, checker, binary], {
    env: { ...process.env, TMPDIR: directory, TMP: directory, TEMP: directory },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect(code).toBe(1)
  const evidence = (out + err).match(/startup diagnostics: (.+)/)?.[1]
  expect(evidence).toBeDefined()
  const saved = JSON.parse(readFileSync(evidence as string, "utf8"))
  expect(saved.startup.launchRequestedAt).toMatch(/^\d{4}-/)
  expect(saved.startup.firstObservation.elapsedMs).toBeGreaterThanOrEqual(0)
  expect(saved.startup.firstLock.matchesPid).toBe(false)
  expect(saved.startup.mismatchedLock.observations).toBeGreaterThanOrEqual(1)
  expect(saved.beforeCleanup).toMatchObject({ exitCode: 23, signalCode: null })
  expect(saved.intentionalCleanup.signal).toBe("SIGTERM")
  expect(saved.startup.elapsedMs).toBeGreaterThanOrEqual(saved.beforeCleanup.elapsedMs)
  expect(JSON.stringify(saved)).not.toContain("private-lock-token")
  if (process.platform !== "win32")
    expect(saved.processIdentity.tool).toMatch(/^\/(bin|usr\/bin)\/ps$/)
})

test("a checker-built startup failure retains the exact failed executable", async () => {
  const directory = mkdtempSync(join(root, "retained-runtime-"))
  const source = `#!${process.execPath}\nprocess.exit(23);\n`
  fakeExecutable(
    directory,
    "bun",
    `import {writeFileSync,chmodSync} from "node:fs"; const i=process.argv.indexOf("--out"); const out=process.argv[i+1]; writeFileSync(out,${JSON.stringify(source)});chmodSync(out,0o700);`,
  )
  const child = Bun.spawn([process.execPath, checker, "--build"], {
    env: {
      ...process.env,
      PATH: directory + delimiter + (process.env.PATH ?? ""),
      TMPDIR: directory,
      TMP: directory,
      TEMP: directory,
    },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect(code).toBe(1)
  const evidence = (out + err).match(/startup diagnostics: (.+)/)?.[1]
  expect(evidence).toBeDefined()
  const record = JSON.parse(readFileSync(evidence as string, "utf8"))
  expect(record.exitCode).toBe(23)
  expect(record.retainedBinary).toBe(record.binary)
  expect(readFileSync(record.retainedBinary, "utf8")).toBe(source)
  expect(existsSync(record.fixture)).toBe(false)
})

test.each([false, true])(
  "failed build cleans its temporary output and test-key opt-in is %s",
  async (testBuild) => {
    const directory = mkdtempSync(join(root, "build-failure-"))
    const argsFile = join(directory, "arguments.json")
    fakeExecutable(
      directory,
      "bun",
      `import {writeFileSync} from "node:fs";writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));process.exit(1);`,
    )
    const child = Bun.spawn(
      [process.execPath, checker, "--build", ...(testBuild ? ["--test-build"] : [])],
      {
        env: {
          ...process.env,
          PATH: directory + delimiter + (process.env.PATH ?? ""),
          TMPDIR: directory,
          TMP: directory,
          TEMP: directory,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(code).toBe(1)
    expect(out + err).toContain("FAIL  the release build failed")
    const args = JSON.parse(readFileSync(argsFile, "utf8")) as string[]
    expect(args).toContain("--release")
    expect(args.includes("--trust-test-key")).toBe(testBuild)
    expect(args).not.toContain("--all")
    const output = args[args.indexOf("--out") + 1] as string
    expect(existsSync(output)).toBe(false)
    expect(
      readdirSync(directory).filter(
        (name) => name.startsWith("ql-cockpit-release-") || name.startsWith("ql-cockpit-check-"),
      ),
    ).toEqual([])
  },
)

async function check(binary: string) {
  const child = Bun.spawn([process.execPath, checker, binary, "--require-render"], {
    cwd: root,
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: root,
      QUALITYLAYER_HOME: join(root, ".qualitylayer"),
      ...(browser === null ? {} : { CHROME_PATH: browser }),
      ...(process.platform === "win32" ? { SystemRoot: process.env.SystemRoot } : {}),
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { code, output: stdout + stderr }
}

test("the real binary denies unverified offline access and renders retry without claiming a trial", async () => {
  // Rejects a checker that provisions a trial or claims it exercised the licensed workflow.
  const result = await check(BINARY)
  expect(result.output).toContain("PASS  the offline HOME remains unentitled")
  expect(result.output).toContain("PASS  the page draws the offline licence-check surface")
  expect(result.output).toContain("licensed workflow not tested")
  expect(result.code).toBe(0)
})

// These deliberately invalid HTTP targets are inputs to the public checker, not mocks of it.
// Large responses alone must never turn a missing asset or a broken page into a passing check.
function target(
  name: string,
  options: {
    html?: string
    script?: string
    cssStatus?: number
    errorCode?: string
    refusesReading?: boolean
  } = {},
) {
  const html =
    options.html ??
    '<div id="root"><div data-testid="blocked"><h1>The licence could not be checked</h1><p>Your plans and tasks are kept. Try again when you are connected.</p><button>I have a licence key</button><button>Try again</button><a data-testid="plans" href="/plans" hidden>See plans</a></div></div>'
  return fakeExecutable(
    root,
    name,
    `import { mkdirSync, writeFileSync } from "node:fs";
     import { basename, join } from "node:path";
     if (!basename(process.env.HOME).startsWith("ql-cockpit-check-") ||
         process.env.QUALITYLAYER_HOME !== join(process.env.HOME, ".qualitylayer") ||
         process.env.QUALITYLAYER_API_BASE !== "http://127.0.0.1:9") throw Error("unsafe fixture state");
     // A stand-in for the trial service a shipped release would ask: the process must not reach it.
     // A binary that can reach a service is entitled by it, and the page then has no licence gate.
     const peer = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("trial") });
     const reachedNetwork = await fetch("http://127.0.0.1:" + peer.port + "/").then(() => true, () => false);
     const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
       const path = new URL(request.url).pathname;
       const open = request.method === "GET" && !${options.refusesReading === true};
       if (path.startsWith("/api/")) return open || reachedNetwork
         ? Response.json({ ok: true, tasks: [] })
         : Response.json({ ok: false, error: { code: ${JSON.stringify(options.errorCode ?? "licence_unchecked")} } }, { status: 402 });
       if (path === "/app.js") return new Response(${JSON.stringify(options.script ?? "void 0;")} + "/*" + "x".repeat(500_001) + "*/", { headers: { "content-type": "text/javascript" } });
       if (path === "/app.css") return new Response("/*" + "x".repeat(100_001) + "*/", { status: ${options.cssStatus ?? 200}, headers: { "content-type": "text/css" } });
       return new Response(${JSON.stringify(`${html}<script src="/app.js"></script><link rel="stylesheet" href="/app.css">`)}, { headers: { "content-type": "text/html" } });
     } });
     mkdirSync(process.env.QUALITYLAYER_HOME, { recursive: true });
     writeFileSync(join(process.env.QUALITYLAYER_HOME, "cockpit.lock"), JSON.stringify({ pid: process.pid, port: server.port, token: "fixture", started: Date.now(), version: "12.0.0", build: "fixture-build", exe: process.execPath }));`,
  )
}

test("a stylesheet HTTP failure remains a failing check", async () => {
  const result = await check(target("missing-css", { cssStatus: 404 }))
  expect(result.code).toBe(1)
  expect(result.output).toContain("FAIL  /app.css answers 200 (got 404)")
})

test("an unrelated 402 refusal cannot pass the offline licence check", async () => {
  const result = await check(target("wrong-refusal", { errorCode: "licence_required" }))
  expect(result.code).toBe(1)
  expect(result.output).toContain("FAIL  the offline HOME remains unentitled")
})

test("a server that refuses reading for want of a licence does not pass", async () => {
  const result = await check(target("refuses-reading", { refusesReading: true }))
  expect(result.code).toBe(1)
  expect(result.output).toContain("FAIL  reading needs no licence")
})

test("a script exception fails even when licence markup is present", async () => {
  const result = await check(target("broken-script", { script: 'throw new Error("broken SPA");' }))
  expect(result.code).toBe(1)
  expect(result.output).toContain("FAIL  the Cockpit draws without browser errors")
})

test("hidden licence markup cannot pass as a rendered surface", async () => {
  const result = await check(
    target("blank-page", {
      html: '<div id="root" style="display:none"><div data-testid="blocked"><h1>The licence could not be checked</h1><p>Your plans and tasks stay where they are. Try again when you are connected.</p><button>I have a licence key</button><button>Try again</button><a data-testid="plans" href="/plans" hidden>See plans</a></div></div>',
    }),
  )
  expect(result.code).toBe(1)
  expect(result.output).toContain("FAIL  the page draws the offline licence-check surface")
})

test("a process that reaches the network is not an offline licence gate", async () => {
  // A shipped release ignores QUALITYLAYER_API_BASE, so the checker itself must keep the binary
  // offline. The fixture answers 402 only when a request to a local stand-in service fails.
  const result = await check(target("offline-gate"))
  expect(result.output).toContain("PASS  the offline HOME remains unentitled")
  expect(result.output).toContain("PASS  the page draws the offline licence-check surface")
  expect(result.code).toBe(0)
})

/** Run the checker on a fake server under a 500 ms start deadline, so a slow start takes a moment. */
async function checkSlowStart(name: string, source: (counter: string) => string) {
  const directory = mkdtempSync(join(root, `${name}-`))
  const counter = join(directory, "launches")
  const binary = fakeExecutable(directory, name, source(counter))
  const child = Bun.spawn([process.execPath, checker, binary], {
    env: {
      ...process.env,
      TMPDIR: directory,
      TMP: directory,
      TEMP: directory,
      QUALITYLAYER_COCKPIT_CHECK_START_MS: "500",
    },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { output: out + err, code, launches: readFileSync(counter, "utf8").length }
}

test("a Cockpit that does not start in time is started once more, then fails", async () => {
  const run = await checkSlowStart(
    "never-starts",
    (counter) =>
      `import {appendFileSync} from "node:fs"; appendFileSync(${JSON.stringify(counter)},"x"); setInterval(()=>{},1000);`,
  )
  expect(run.code).toBe(1)
  expect(run.launches).toBe(2)
  expect(run.output).toContain("starting it once more")
  expect(run.output).toContain("did not start within 0.5 s, twice")
})

test("a Cockpit that starts on the second try gets past the start check", async () => {
  const run = await checkSlowStart(
    "starts-second",
    (counter) =>
      `import {appendFileSync,mkdirSync,writeFileSync} from "node:fs"; import {join} from "node:path";
appendFileSync(${JSON.stringify(counter)},"x");
if (require("node:fs").readFileSync(${JSON.stringify(counter)},"utf8").length > 1) {
  mkdirSync(process.env.QUALITYLAYER_HOME,{recursive:true});
  writeFileSync(join(process.env.QUALITYLAYER_HOME,"cockpit.lock"),JSON.stringify({pid:process.pid,port:1,token:"t"}));
}
setInterval(()=>{},1000);`,
  )
  expect(run.launches).toBe(2)
  expect(run.output).toContain("starting it once more")
  expect(run.output).not.toContain("twice")
})
