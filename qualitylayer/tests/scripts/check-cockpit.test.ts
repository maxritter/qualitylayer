import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { findChrome } from "../../scripts/chrome.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { BINARY } from "../helpers/tmpRepo.ts"

const root = mkdtempSync(join(tmpdir(), "ql-cockpit-regression-"))
const checker = join(import.meta.dir, "../../scripts/check-cockpit.ts")
const browser = findChrome()

afterAll(() => rmSync(root, { recursive: true, force: true }))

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

test("a process that reaches the network is not an offline licence gate", async () => {
  // A shipped release ignores QUALITYLAYER_API_BASE, so the checker itself must keep the binary
  // offline. The fixture answers 402 only when a request to a local stand-in service fails.
  const result = await check(target("offline-gate"))
  expect(result.output).toContain("PASS  the offline HOME remains unentitled")
  expect(result.output).toContain("PASS  the page draws the offline licence-check surface")
  expect(result.code).toBe(0)
})
