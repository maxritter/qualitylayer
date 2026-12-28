import { describe, expect, test } from "bun:test"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { realCtx } from "../../src/ctx.ts"
import { resolveArtifactAgentContext } from "../../src/server/artifact-agent.ts"
import { chooseProjectFolder } from "../../src/server/projects.ts"
import { designArtifactRoute } from "../../src/server/serve-design.ts"
import { productRoute } from "../../src/server/serve-product.ts"

async function makeTempProject() {
  const repo = await realpath(await mkdtemp(join(tmpdir(), "ql-srv-pd-")))
  const home = await mkdtemp(join(tmpdir(), "ql-srv-home-"))
  const proc = Bun.spawn(["git", "init", "-q"], { cwd: repo })
  await proc.exited
  const ctx = { ...realCtx({ cwd: repo }), home }
  const chosen = await chooseProjectFolder(ctx, repo, false)
  return { repo, home, ctx, projectId: chosen.project.id }
}

async function readJson<T>(res: Response | null): Promise<T> {
  if (res === null) throw new Error("expected non-null Response")
  return (await res.json()) as T
}

function req(url: string, method = "GET", payload?: unknown): Request {
  return new Request(url, {
    method,
    ...(payload !== undefined
      ? { body: JSON.stringify(payload), headers: { "content-type": "application/json" } }
      : {}),
  })
}

describe("Product & Design local HTTP server routes", () => {
  test("watch-only POST routes return 403, GET /check is read-only, traversal is blocked, and start-task creates & deduplicates", async () => {
    const { repo, home, ctx, projectId } = await makeTempProject()
    try {
      // Uninitialized product
      const r0 = await productRoute(ctx, projectId, [], {
        method: "GET",
        request: req("http://localhost/api/projects/x/product"),
        mayChange: true,
      })
      const b0 = await readJson<{ ok: boolean; initialized: boolean }>(r0)
      expect(b0.ok).toBe(true)
      expect(b0.initialized).toBe(false)

      // Watch-only (mayChange=false) POST requests are rejected with 403
      const watchProd = await productRoute(ctx, projectId, ["init"], {
        method: "POST",
        request: req("http://localhost/init", "POST", { name: "Stays" }),
        mayChange: false,
      })
      expect(watchProd?.status).toBe(403)
      const watchDesign = await designArtifactRoute(
        ctx,
        { projectId: projectId, name: "stays-app", subAction: "init" },
        {
          method: "POST",
          request: req("http://localhost/init", "POST", { title: "Stays" }),
          mayChange: false,
        },
      )
      expect(watchDesign?.status).toBe(403)

      // Init design artifact via designArtifactRoute (mayChange=true)
      const d0 = await designArtifactRoute(
        ctx,
        { projectId: projectId, name: "stays-app", subAction: "init" },
        {
          method: "POST",
          request: req("http://localhost/init", "POST", { title: "Stays" }),
          mayChange: true,
        },
      )
      expect((await readJson<{ ok: boolean }>(d0)).ok).toBe(true)

      // Init product workspace pointing to stays-app
      const p1 = await productRoute(ctx, projectId, ["init"], {
        method: "POST",
        request: req("http://localhost/init", "POST", {
          name: "Stays",
          defaultDesignArtifact: "stays-app",
        }),
        mayChange: true,
      })
      expect((await readJson<{ ok: boolean }>(p1)).ok).toBe(true)

      // Path traversal on prd/sync is rejected
      const badPrd = await productRoute(ctx, projectId, ["prd", "sync"], {
        method: "POST",
        request: req("http://localhost/prd/sync", "POST", { artifact: "../escape" }),
        mayChange: true,
      })
      expect((await readJson<{ ok: boolean }>(badPrd)).ok).toBe(false)

      // Sync PRD
      const prdRes = await productRoute(ctx, projectId, ["prd", "sync"], {
        method: "POST",
        request: req("http://localhost/prd/sync", "POST", {}),
        mayChange: true,
      })
      const prdBody = await readJson<{ ok: boolean; stories: { id: string }[] }>(prdRes)
      expect(prdBody.ok).toBe(true)
      const storyId = prdBody.stories[0]?.id ?? "S1"

      // Update brief -> makes agent docs stale; GET /check stays read-only (does not mutate disk)
      for (const route of [[], ["check"]]) {
        expect(
          (
            await productRoute(ctx, projectId, route, {
              method: "GET",
              request: req("http://localhost/"),
              mayChange: false,
            })
          )?.status,
        ).toBe(403)
      }
      const st = await productRoute(ctx, projectId, [], {
        method: "GET",
        request: req("http://localhost/"),
        mayChange: true,
      })
      const stBody = await readJson<{ revision: string }>(st)
      const u1 = await productRoute(ctx, projectId, ["doc"], {
        method: "POST",
        request: req("http://localhost/doc", "POST", {
          brief: "New brief",
          ifMatch: stBody.revision,
        }),
        mayChange: true,
      })
      expect((await readJson<{ ok: boolean }>(u1)).ok).toBe(true)
      const { boardCmd } = await import("../../src/cli/commands/board.ts")
      const activity = await boardCmd(ctx, ["activity"])
      expect(activity.ok && JSON.stringify(activity.data)).toContain("Updated Product")
      const chk = await productRoute(ctx, projectId, ["check"], {
        method: "GET",
        request: req("http://localhost/check"),
        mayChange: true,
      })
      const chkBody = await readJson<{
        ok: boolean
        autoSyncedAgentDocs: boolean
        agentDocsStale: boolean
      }>(chk)
      expect(chkBody.ok).toBe(true)
      expect(chkBody.autoSyncedAgentDocs).toBe(false)
      expect(chkBody.agentDocsStale).toBe(true)

      // Stale ifMatch conflict
      const uStale = await productRoute(ctx, projectId, ["doc"], {
        method: "POST",
        request: req("http://localhost/doc", "POST", { brief: "Stale", ifMatch: stBody.revision }),
        mayChange: true,
      })
      expect((await readJson<{ ok: boolean }>(uStale)).ok).toBe(false)

      // Design apply invalid SVG rejected
      const badSvg = await designArtifactRoute(
        ctx,
        { projectId: projectId, name: "stays-app", subAction: "apply" },
        {
          method: "POST",
          request: req("http://localhost/apply", "POST", {
            ops: [
              {
                op: "addComponent",
                component: {
                  id: "cmp_x",
                  name: "X",
                  shadcn: "custom",
                  props: {},
                  drawing: { svg: `<svg viewBox="0 0 10 10" onload=alert(1)></svg>` },
                },
              },
            ],
          }),
          mayChange: true,
        },
      )
      expect((await readJson<{ ok: boolean }>(badSvg)).ok).toBe(false)

      // First-time start-task creates a new task (already: false), second call deduplicates (already: true)
      const start1 = await productRoute(ctx, projectId, ["stories", storyId, "start-task"], {
        method: "POST",
        request: req("http://localhost/start-task", "POST", {}),
        mayChange: true,
      })
      const s1Body = await readJson<{ ok: boolean; already: boolean; task: string }>(start1)
      expect(s1Body.ok).toBe(true)
      expect(s1Body.already).toBe(false)
      expect(s1Body.task.length).toBeGreaterThan(0)

      const start2 = await productRoute(ctx, projectId, ["stories", storyId, "start-task"], {
        method: "POST",
        request: req("http://localhost/start-task", "POST", {}),
        mayChange: true,
      })
      const s2Body = await readJson<{ ok: boolean; already: boolean; task: string }>(start2)
      expect(s2Body.ok).toBe(true)
      expect(s2Body.already).toBe(true)
      expect(s2Body.task).toBe(s1Body.task)

      // Agent context resolves cleanly for both kind=design artifacts and .qualitylayer/product/product.json
      const designAgentCtx = await resolveArtifactAgentContext(ctx, {
        scope: "project",
        id: projectId,
        file: ".qualitylayer/artifacts/stays-app/design.json",
        request: "Inspect stays design",
      })
      expect(designAgentCtx.ok).toBe(true)
      const prodAgentCtx = await resolveArtifactAgentContext(ctx, {
        scope: "project",
        id: projectId,
        file: ".qualitylayer/product/product.json",
        request: "Review product brief",
      })
      expect(prodAgentCtx.ok).toBe(true)
    } finally {
      await rm(repo, { recursive: true, force: true })
      await rm(home, { recursive: true, force: true })
    }
  })
})
