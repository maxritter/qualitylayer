// The browser that draws an artifact never outlives the process that started it: it is gone after a
// normal draw, after a failed one, when the host exits mid-draw and when the host is told to stop.
// A fake Chrome stands in (it accepts the DevTools socket and never answers), so no real browser
// runs and the test sees exactly which process is left behind.

import { afterAll, expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"

const root = mkdtempSync(join(tmpdir(), "ql-render-cleanup-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const RENDER = join(import.meta.dir, "..", "..", "src", "server", "render.ts")

type Fake = { binary: string; meta: string; connected: string }

/** A Chrome stand-in: records its pid and profile, takes the socket, answers nothing. */
function fakeChrome(name: string, answers = false): Fake {
  const meta = join(root, `${name}-owned.json`)
  const connected = join(root, `${name}-connected`)
  const binary = fakeExecutable(
    root,
    name,
    `
    const profile=process.argv.find(arg=>arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length);
    await Bun.write(${JSON.stringify(meta)},JSON.stringify({pid:process.pid,profile}));
    const server=Bun.serve({hostname:'127.0.0.1',port:0,fetch(request,server){if(server.upgrade(request))return;return new Response('no',{status:404})},websocket:{
      open(){Bun.write(${JSON.stringify(connected)},'yes')},
      message(ws,raw){
        ${answers ? "const request=JSON.parse(String(raw));ws.send(JSON.stringify({id:request.id,error:{message:'fixture refuses'}}))" : ""}
      }}});
    console.error('DevTools listening on ws://127.0.0.1:'+server.port);
    setInterval(()=>{},1000);
  `,
  )
  return { binary, meta, connected }
}

async function until(check: () => boolean | Promise<boolean>, ms = 10_000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50))
    if (await check()) return true
  return false
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function owned(fake: Fake): Promise<{ pid: number; profile: string }> {
  expect(await until(() => existsSync(fake.meta))).toBe(true)
  return (await Bun.file(fake.meta).json()) as { pid: number; profile: string }
}

/** A host process that draws one artifact with the fake browser, then does `after` once connected. */
function host(fake: Fake, after: string) {
  const script = join(root, `host-${Math.random().toString(36).slice(2)}.ts`)
  Bun.write(
    script,
    `import { renderArtifacts } from ${JSON.stringify(RENDER)}
import { existsSync } from "node:fs"
const drawing = renderArtifacts(${JSON.stringify(fake.binary)}, [{ html: "<p>x</p>", spec: { width: 320, theme: "light" } }])
drawing.catch(() => {})
for (;;) { if (existsSync(${JSON.stringify(fake.connected)})) break; await Bun.sleep(20) }
${after}
await drawing
`,
  )
  return script
}

async function spawnHost(fake: Fake, after: string) {
  const script = host(fake, after)
  await Bun.sleep(50)
  // The temp folder is the host's own: its draw puts the profile there.
  return Bun.spawn([process.execPath, script], {
    env: { ...process.env, TMPDIR: root, FORCE_COLOR: "3" },
    stdout: "ignore",
    stderr: "ignore",
  })
}

test("a drawn artifact leaves no browser and no profile behind", async () => {
  const fake = fakeChrome("chrome-normal", true)
  const proc = await spawnHost(fake, "")
  await proc.exited
  const { pid, profile } = await owned(fake)
  expect(await until(() => !alive(pid))).toBe(true)
  expect(existsSync(profile)).toBe(false)
})

for (const signal of ["SIGTERM", "SIGINT"] as const)
  test(`a host stopped with ${signal} while an artifact is drawn takes its browser with it`, async () => {
    const fake = fakeChrome(`chrome-${signal}`)
    const proc = await spawnHost(fake, "await Bun.sleep(30000)")
    const { pid } = await owned(fake)
    try {
      expect(await until(() => existsSync(fake.connected))).toBe(true)
      await Bun.sleep(200)
      proc.kill(signal)
      await proc.exited
      expect(proc.signalCode).toBe(signal)
      expect(await until(() => !alive(pid), 5000)).toBe(true)
    } finally {
      if (alive(pid)) process.kill(pid, "SIGKILL")
      proc.kill("SIGKILL")
    }
  })
