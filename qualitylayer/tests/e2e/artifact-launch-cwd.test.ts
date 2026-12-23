import { expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import type { RunSummary } from "../../src/core/run/contracts.ts"
import { readLaunch } from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("managed artifact agents and empty artifact shells start beside source artifacts and refuse other folders", async () => {
  const f = await tmpRepo()
  const ctx = realCtx({ cwd: f.repo, env: f.env }),
    home = f.env.QUALITYLAYER_HOME as string
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw Error(ref.error.message)
  const project = join(home, "projects", ref.data.id),
    folder = join(f.repo, "artifacts", "settings"),
    registration = join(f.repo, ".qualitylayer", "artifacts", "settings")
  for (const dir of [project, folder, registration]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(project, "project.json"), JSON.stringify({ name: "Fixture", paths: [f.repo] }))
  writeFileSync(
    join(registration, "artifact.json"),
    JSON.stringify({
      v: 1,
      title: "Settings",
      purpose: "Test artifact",
      entry: "index.html",
      source: "artifacts/settings",
    }),
  )
  writeFileSync(
    join(folder, "index.html"),
    "<!doctype html><title>Settings</title><main>Artifact</main>",
  )
  f.env.SHELL =
    process.platform === "win32"
      ? (process.env.ComSpec ?? "C:\\Windows\\System32\\cmd.exe")
      : "/bin/sh"
  f.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(f.root)
  f.env.QL_FAKE_EVENTS = join(f.root, "pty-events.jsonl")
  const server = await startCockpit(f)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const address = {
    scope: "project",
    id: ref.data.id,
    file: ".qualitylayer/artifacts/settings/index.html",
  }
  const call = (path: string, body: unknown) =>
    server.api(path, { method: "POST", headers: { cookie }, body: JSON.stringify(body) })
  const active: RunSummary[] = []
  try {
    const context = await server.api(
      `/api/projects/${address.id}/artifacts/${encodeURIComponent(address.file)}/agent-context`,
      { headers: { cookie } },
    )
    expect(context.status).toBe(200)
    const { revision } = (await context.json()) as { revision: string }
    for (const shell of [true, false]) {
      const purpose = shell
        ? { kind: "terminal", shell: true, context: { kind: "artifact", ...address, revision } }
        : { kind: "artifact", ...address, revision, request: "Refine the artifact" }
      const agent = shell ? "other" : "codex"
      const wrong = await call("/api/agent-runs", {
        agent,
        purpose,
        cwd: f.repo,
        idempotencyKey: `wrong-${shell}`,
      })
      expect(wrong.status).toBe(409)
      const response = await call("/api/agent-runs", {
        agent,
        purpose,
        idempotencyKey: `artifact-${shell}`,
      })
      expect({
        status: response.status,
        error: response.ok ? "" : await response.clone().text(),
      }).toEqual({ status: 200, error: "" })
      const run = (await response.json()) as RunSummary
      active.push(run)
      expect(run.cwd).toBe(folder)
      expect(readLaunch(home, run.id).cwd).toBe(folder)
      if (shell) expect(run.request).toBeUndefined()
      expect(
        (
          await call(`/api/agent-runs/${run.id}/control`, {
            action: "stop",
            generation: run.generation,
          })
        ).status,
      ).toBe(200)
    }
  } finally {
    for (const run of active)
      await call(`/api/agent-runs/${run.id}/control`, {
        action: "stop",
        generation: run.generation,
      })
    await server.stop()
    f.cleanup()
  }
})
