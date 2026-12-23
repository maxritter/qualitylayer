import { beforeAll, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { readyChatBrowser } from "../../scripts/qualify-chat.ts"
import type { RunSummary } from "../../src/core/run/contracts.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { type Browser, findChrome, launchChrome, skipAppTour } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(ensureBuilt)

test.concurrent("the real isolated App completes browser welcome before native Chat delivery", async () => {
  const repo = await tmpRepo()
  let server: Cockpit | undefined
  let browser: Browser | undefined
  try {
    const chrome = findChrome()
    if (!chrome) throw new Error("An installed test browser is required")
    server = await startCockpit(repo)
    browser = await launchChrome(chrome, { env: repo.env }, { keepTour: true })
    const page = await browser.open(`${server.base}/?token=${encodeURIComponent(server.token)}#/`)
    await page.waitFor(
      "document.querySelector('[data-testid=blocked]')?.textContent.includes('QualityLayer in this browser')",
    )
    expect(await readyChatBrowser(page, Date.now() + 15_000)).toEqual({ welcomed: true })
    await skipAppTour(page)
    expect(
      await page.evaluate<boolean>("Boolean(document.querySelector('[data-testid=shell]'))"),
    ).toBe(true)
    expect(
      await page.evaluate<boolean>("Boolean(document.querySelector('[data-testid=blocked]'))"),
    ).toBe(false)
  } finally {
    await browser?.close()
    await server?.kill()
    repo.cleanup()
  }
})

async function execute(repo: TmpRepo, argv: string[]) {
  const child = Bun.spawn(argv, {
    cwd: repo.repo,
    env: repo.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect({ code, err }).toEqual({ code: 0, err: "" })
  return out
}

for (const agent of ["claude-code", "codex"] as const) {
  test.concurrent(`${agent}: native progress snapshots reach done through the public outside conversation`, async () => {
    const repo = await tmpRepo()
    const session = `acceptance-progress-${agent}`
    repo.env[agent === "codex" ? "CODEX_THREAD_ID" : "CLAUDE_CODE_SESSION_ID"] = session
    let server: Cockpit | undefined
    try {
      const started = await repo.run([
        "task",
        "start",
        "--type",
        "chat",
        "Observe two native tasks",
      ])
      expect(started.code).toBe(0)
      server = await startCockpit(repo)
      const cookie =
        (await server.api("/api/session", { method: "POST" })).headers
          .get("set-cookie")
          ?.split(";")[0] ?? ""
      const task = ((await server.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
        (row) => row.slug === started.json.task,
      )
      if (!task) throw new Error("Missing public Chat task")
      const live = join(
        repo.env.QUALITYLAYER_HOME as string,
        "projects",
        task.id.split("~")[0] as string,
        "tasks",
        task.slug,
        "live",
      )
      const key = keyOf(session)
      await mkdir(join(live, key), { recursive: true })
      const transcript =
        agent === "codex"
          ? join(repo.home, ".codex", "sessions", "2026", "10", "23", `rollout-${session}.jsonl`)
          : join(
              repo.home,
              ".claude",
              "projects",
              repo.repo.replace(/[^a-zA-Z0-9]/g, "-"),
              `${session}.jsonl`,
            )
      await mkdir(join(transcript, ".."), { recursive: true })
      await Bun.write(join(live, "owner.json"), JSON.stringify({ key, at: Date.now() }))
      await Bun.write(
        join(live, key, "process.json"),
        JSON.stringify({
          pid: process.pid,
          agent,
          transcript,
          sessionId: session,
          at: Date.now(),
        }),
      )
      const lines: string[] = []
      for (const [revision, status] of ["in_progress", "completed"].entries()) {
        const id = `progress-${revision}`
        const items = ["Inspect actual exports", "Check exported values"].map((text) => ({
          text,
          status,
        }))
        const call =
          agent === "codex"
            ? {
                type: "response_item",
                payload: {
                  type: "function_call",
                  call_id: id,
                  name: "update_plan",
                  arguments: JSON.stringify({
                    plan: items.map((item) => ({ step: item.text, status: item.status })),
                  }),
                },
              }
            : {
                type: "assistant",
                uuid: id,
                sessionId: session,
                message: {
                  content: [
                    {
                      type: "tool_use",
                      id,
                      name: "TodoWrite",
                      input: {
                        todos: items.map((item) => ({
                          content: item.text,
                          status: item.status,
                          activeForm: item.text,
                        })),
                      },
                    },
                  ],
                },
              }
        const result =
          agent === "codex"
            ? {
                type: "response_item",
                payload: { type: "function_call_output", call_id: id, output: "Plan updated" },
              }
            : {
                type: "user",
                sessionId: session,
                message: {
                  content: [
                    {
                      type: "tool_result",
                      tool_use_id: id,
                      content: "Todos updated successfully",
                    },
                  ],
                },
              }
        lines.push(JSON.stringify(call), JSON.stringify(result))
        await Bun.write(transcript, `${lines.join("\n")}\n`)
        const response = await server.json(
          `/api/agent-sessions/outside/${encodeURIComponent(task.id)}`,
          { headers: { cookie } },
        )
        const snapshot = response.snapshot as {
          checklist: { scope: string; items: { status: string; text: string }[] }
        }
        expect(snapshot.checklist.scope).toBe(session)
        expect(snapshot.checklist.items).toHaveLength(2)
        expect(snapshot.checklist.items.every((item) => item.status === status)).toBe(true)
      }
    } finally {
      await server?.kill()
      repo.cleanup()
    }
  })
}

for (const entry of ["app", "terminal"] as const) {
  test.concurrent(`${entry}: the real Chat keeps two scripted slice results, checks, review and context through promotion`, async () => {
    const repo = await tmpRepo()
    repo.env.CODEX_THREAD_ID = `acceptance-${entry}`
    let server: Cockpit | undefined
    let run: RunSummary | undefined
    let cookie = ""
    try {
      const request = `Build two local exports from ${entry}`
      let slug: string
      if (entry === "app") {
        repo.env.SHELL = "/bin/sh"
        repo.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(repo.root)
        repo.env.QL_FAKE_EVENTS = join(repo.root, "events.jsonl")
        server = await startCockpit(repo)
        cookie =
          (await server.api("/api/session", { method: "POST" })).headers
            .get("set-cookie")
            ?.split(";")[0] ?? ""
        const selected = await server.api("/api/projects/folders", {
          method: "POST",
          headers: { cookie },
          body: JSON.stringify({ path: repo.repo }),
        })
        expect(selected.status).toBe(200)
        expect(await selected.json()).toMatchObject({ ok: true, path: repo.repo })
        const response = await server.api("/api/agent-runs", {
          method: "POST",
          headers: { cookie },
          body: JSON.stringify({
            agent: "codex",
            purpose: { kind: "new-task", type: "chat", request },
            cwd: repo.repo,
            allocateTask: true,
            idempotencyKey: "acceptance-chat",
            works: "checkout",
            cols: 100,
            rows: 32,
          }),
        })
        expect(response.status).toBe(200)
        run = (await response.json()) as RunSummary
        expect(run.task).toBeTruthy()
        slug = String(run.task).split("~")[1] as string
        expect((await repo.run(["next", "--task", slug])).json.stage).toBe("chat")
      } else {
        const started = await repo.run(["task", "start", "--type", "chat", request])
        expect(started.json).toMatchObject({ ok: true, phase: "chat", type: "chat", stop: true })
        slug = String(started.json.task)
        server = await startCockpit(repo)
      }
      const rows = (await server.json("/api/tasks")).tasks as { id: string; slug: string }[]
      const task = rows.find((row) => row.slug === slug)
      expect(task).toBeDefined()
      const url = `/api/tasks/${encodeURIComponent(task?.id ?? "")}`
      const dir = join(repo.repo, "docs", "plans", slug)
      const plan = "# Two exports\n\nImplement Amber and Hexagon independently.\n"
      expect((await repo.run(["chat", "plan", "save", "--text", plan])).code).toBe(0)
      expect((await server.json(`${url}/doc/chat-plan.md`)).markdown).toBe(plan)
      await mkdir(join(repo.repo, "src"), { recursive: true })
      await Bun.write(
        join(repo.repo, "package.json"),
        JSON.stringify({ scripts: { test: "node --test acceptance.test.mjs" } }),
      )
      await Bun.write(
        join(repo.repo, "acceptance.test.mjs"),
        'import {test} from "node:test";import assert from "node:assert/strict";import color from "./src/color.mjs";import shape from "./src/shape.mjs";test("actual exports",()=>{assert.equal(color(),"Amber");assert.equal(shape(),"Hexagon")})\n',
      )
      const slices = join(repo.root, "slices.md")
      await Bun.write(
        slices,
        ["color", "shape"]
          .map(
            (name, index) =>
              `## Slice ${index + 1}: Export ${name}\n\n- [ ] T${index + 1} Export ${name}\n  - **Objective:** Export ${name}.\n  - **Files:** \`src/${name}.mjs\`\n  - **Test first:** Reject a missing export.\n  - **Done when:**\n    - The actual export is present.\n    - verify: \`npm run test\`\n\n**Validation:** automated: \`npm run test\` · manual: none\n`,
          )
          .join("\n"),
      )
      const built = await repo.run(["chat", "build", "--file", slices])
      expect(built.code).toBe(0)
      const helpers = built.json.helpers as { id: string; brief_file: string }[]
      expect(helpers).toHaveLength(2)
      expect(helpers[0]?.id).not.toBe(helpers[1]?.id)
      expect((await server.json(`${url}/chat/promote`)).allowed).toBe(false)
      expect(
        (
          await server.api(`${url}/chat/promote`, {
            method: "POST",
            body: JSON.stringify({ type: "feature" }),
          })
        ).status,
      ).not.toBe(200)
      for (const [index, helper] of helpers.entries()) {
        const name = index ? "shape" : "color"
        const answer = index ? "Hexagon" : "Amber"
        const report = join(repo.root, `${name}-result.md`)
        expect(await Bun.file(helper.brief_file).text()).toContain(`src/${name}.mjs`)
        const output = await execute(repo, [
          process.execPath,
          "-e",
          `await Bun.write(${JSON.stringify(`src/${name}.mjs`)},${JSON.stringify(`export default()=>${JSON.stringify(answer)}\n`)});await Bun.write(${JSON.stringify(report)},${JSON.stringify(`done: actual ${name} export\n`)});console.log(process.pid)`,
        ])
        expect(Number(output.trim())).toBeGreaterThan(0)
        expect((await repo.run(["helper", "result", helper.id, "--file", report])).code).toBe(0)
        expect((await repo.run(["progress", "done", "--agent", helper.id])).code).toBe(0)
      }
      const checks = await repo.run(["chat", "check"])
      expect(checks.json).toMatchObject({ commands: ["npm run test"], execute: false })
      expect(
        await execute(repo, ["node", "--test", "--test-reporter=tap", "acceptance.test.mjs"]),
      ).toContain("# pass 1")
      const review = await repo.run(["chat", "review"])
      expect(review.code).toBe(0)
      const reviewer = review.json.helper as { id: string; brief_file: string }
      expect(await Bun.file(reviewer.brief_file).text()).toContain("independent")
      const report = join(repo.root, "review.md")
      await execute(repo, [
        process.execPath,
        "-e",
        `import color from "./src/color.mjs";import shape from "./src/shape.mjs";if(color()!=="Amber"||shape()!=="Hexagon")process.exit(1);await Bun.write(${JSON.stringify(report)},${JSON.stringify("No findings. Independently imported both actual exports.\n")})`,
      ])
      const saved = await repo.run([
        "chat",
        "review",
        "--done",
        "--id",
        reviewer.id,
        "--report",
        report,
      ])
      expect(saved.code).toBe(0)
      expect(await Bun.file(String(saved.json.file)).text()).toContain("Independently imported")
      const promoted = await server.json(`${url}/chat/promote`, {
        method: "POST",
        body: JSON.stringify({ type: "feature" }),
      })
      expect(promoted.task).toMatchObject({ slug, type: "feature", stage: "plan" })
      expect((await repo.run(["next"])).json.step).toBe("plan")
      expect(await Bun.file(join(dir, "chat-plan.md")).text()).toBe(plan)
      // The request and the chat's context go to the Plan's agents' file: the request under Your
      // request, the context under Read first (chat/promote.ts).
      const pointers = await Bun.file(join(dir, "agents", "01-plan.md")).text()
      expect(pointers).toContain(request)
      expect(pointers).toContain("## Read first")
      expect(pointers).toContain("chat-plan.md")
      expect(pointers).toContain("src/color.mjs")
      expect((await server.json(url)).task).toMatchObject({ id: task?.id, request })
      expect(
        await execute(repo, ["node", "--test", "--test-reporter=tap", "acceptance.test.mjs"]),
      ).toContain("# pass 1")
    } finally {
      if (run && server)
        await server.api(`/api/agent-runs/${run.id}/control`, {
          method: "POST",
          headers: { cookie },
          body: JSON.stringify({ action: "stop", generation: run.generation }),
        })
      await server?.kill()
      repo.cleanup()
    }
  })
}
