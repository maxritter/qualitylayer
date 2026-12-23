import { expect, test } from "bun:test"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunSummary } from "../../src/core/run/contracts.ts"
import { listRuns, readLaunch, readRun } from "../../src/core/run/registry.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("an authorized multipart launch gives only uploaded files to the real native host and retains them on retry", async () => {
  const f = await tmpRepo()
  const home = f.env.QUALITYLAYER_HOME as string
  const project = join(home, "projects", "launch-fixture")
  mkdirSync(project, { recursive: true })
  writeFileSync(
    join(project, "project.json"),
    JSON.stringify({ name: "Launch fixture", paths: [f.repo], lastSeen: Date.now() }),
  )
  // Codex takes added folders only outside its own permission settings.
  writeFileSync(join(home, "config.json"), JSON.stringify({ perm: "bypass" }))
  f.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(f.root)
  const server = await startCockpit(f)
  let run: RunSummary | undefined
  let cookie = ""
  try {
    cookie = (await server.api("/api/session", { method: "POST" })).headers
      .get("set-cookie")
      ?.split(";")[0] as string
    const input = {
      agent: "codex",
      purpose: { kind: "new-task", request: "Plan from the attached log" },
      cwd: f.repo,
      works: "checkout",
      idempotencyKey: "file-launch",
      settings: { agentView: "conversation" },
    }
    const forged = await server.api("/api/agent-runs", {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({ ...input, launchFiles: [{ path: "/private/secret" }] }),
    })
    expect(forged.status).toBe(409)
    expect(listRuns(home)).toHaveLength(0)
    const upload = (text = "browser error details") => {
      const form = new FormData()
      form.set("request", JSON.stringify(input))
      form.append("file", new Blob([text]), '../browser "issue".log')
      return form
    }
    const call = (text?: string) =>
      fetch(`${server.base}/api/agent-runs`, {
        method: "POST",
        headers: { cookie, origin: server.base },
        body: upload(text),
      })
    const response = await call()
    expect({
      status: response.status,
      error: response.ok ? "" : await response.clone().text(),
    }).toEqual({ status: 200, error: "" })
    run = (await response.json()) as RunSummary
    expect(run.settings?.agentView).toBe("conversation")
    const file = readRun(home, run.id)?.launchFiles?.[0]
    expect(file?.path).toStartWith(join(home, "runs", run.id, "launch-files", "files"))
    expect(readFileSync(file?.path ?? "", "utf8")).toBe("browser error details")
    const argv = readLaunch(home, run.id).argv
    expect(argv.join(" ")).toContain(JSON.stringify(file?.path))
    expect(argv).toContain(join(home, "runs", run.id, "launch-files", "files"))
    expect((await call()).status).toBe(200)
    expect((await call("changed bytes")).status).toBe(409)
    expect(readFileSync(file?.path ?? "", "utf8")).toBe("browser error details")
    expect(listRuns(home)).toHaveLength(1)
  } finally {
    if (run) {
      const stopped = await server.api(`/api/agent-runs/${run.id}/control`, {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({ action: "stop", generation: run.generation }),
      })
      expect(stopped.status).toBe(200)
    }
    await server.stop()
    f.cleanup()
  }
})
