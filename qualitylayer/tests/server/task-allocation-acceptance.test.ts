import { expect, test } from "bun:test"
import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { readRun } from "../../src/core/run/registry.ts"
import { listTasks, registerProject } from "../../src/core/task/store.ts"
import { RunAttachments } from "../../src/server/runs.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { admitted } from "../helpers/admission.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { world } from "../helpers/lastingWorld.ts"

async function waitForFailedProbe(home: string, id: string) {
  const deadline = Date.now() + 20_000
  while (readRun(home, id)?.status !== "failed") {
    if (Date.now() >= deadline) throw new Error("Native probe cleanup did not settle")
    await Bun.sleep(5)
  }
}

test("the canonical task is visible before a blocked native version probe is released", async () => {
  const w = await world()
  const probeStarted = join(w.root, "probe-started")
  const release = join(w.root, "release-probe")
  let pending: Promise<Response> | undefined
  let id: string | undefined
  try {
    const repo = await w.repo("actual-project")
    await registerProject(repo.ctx, repo.ref)
    const binary = fakeExecutable(
      w.root,
      "blocked-native",
      `
      import {existsSync,writeFileSync} from 'node:fs';
      writeFileSync(${JSON.stringify(probeStarted)},'started');
      while(!existsSync(${JSON.stringify(release)})) await Bun.sleep(5);
      console.log('synthetic invalid identity');
    `,
    )
    const env = repo.ctx.env
    repo.ctx.env = {
      ...env,
      get: (name) =>
        name === "QUALITYLAYER_CODEX_BIN" ? binary : name === "SHELL" ? "/bin/sh" : env.get(name),
    }
    const sessions = new Sessions(repo.ctx)
    const session = await sessions.start(true)
    const token = "allocation-proof"
    const port = 41973
    const runs = new RunAttachments(admitted(repo.ctx), { token, port, sessions })
    const started = performance.now()
    let response: Response | undefined
    let responseAt: number | undefined
    pending = runs
      .route(
        new Request(`http://127.0.0.1:${port}/api/agent-runs`, {
          method: "POST",
          headers: {
            host: `127.0.0.1:${port}`,
            origin: `http://127.0.0.1:${port}`,
            cookie: `${sessionCookieName(token)}=${session}`,
          },
          body: JSON.stringify({
            agent: "codex",
            purpose: { kind: "new-task", request: "Useful title. Full request remains intact." },
            allocateTask: true,
            cwd: repo.dir,
            idempotencyKey: "early-proof",
            works: "checkout",
          }),
        }),
      )
      .then((value) => {
        response = value
        responseAt = performance.now() - started
        return value
      })
    const deadline = Date.now() + 20_000
    while (!existsSync(probeStarted)) {
      if (Date.now() >= deadline) throw new Error("Native probe did not reach the fixture barrier")
      await Bun.sleep(5)
    }
    expect(response).toBeDefined()
    if (!response) throw new Error("Start still waits for native executable discovery")
    const run = await response.json()
    id = run.id
    expect(run).toMatchObject({
      status: "starting",
      startPhase: "task-created",
      allocatedTask: true,
    })
    const tasks = await listTasks(repo.ctx, repo.ref)
    expect(tasks).toHaveLength(1)
    expect(run.task).toBe(`${repo.ref.id}~${tasks[0]?.slug}`)
    expect(existsSync(release)).toBe(false)
    console.log(JSON.stringify({ allocationResponseMs: responseAt, nativeProbeStillBlocked: true }))
  } finally {
    writeFileSync(release, "released")
    const completed = await pending?.catch(() => undefined)
    if (!id && completed?.ok) id = (await completed.json()).id
    if (id) await waitForFailedProbe(w.home, id)
    await w.cleanup()
  }
})
