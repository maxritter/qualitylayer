import { afterEach, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { appendFile, mkdir, symlink, unlink } from "node:fs/promises"
import { delimiter, join, relative } from "node:path"
import type { Page } from "@playwright/test"
import { readNativePlan } from "../../src/core/conversation/native-plan.ts"
import type { TaskCost } from "../../src/core/cost/index.ts"
import { digest, readWorkingLedger, workingTaskKey } from "../../src/core/git/working-records.ts"
import { NATIVE_PEERS_MAX } from "../../src/core/home-caps.ts"
import { repoIdFrom, resolveRepo } from "../../src/core/paths.ts"
import { bindSession, keyOf } from "../../src/core/task/binding.ts"
import { observedTarget } from "../../src/core/task/bound-target.ts"
import { createTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import type { Changes, TaskDetail } from "../../src/ui/api.ts"
import { summarizeChanges } from "../../src/ui/files/changes-card.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { ownedProcessOutput } from "../helpers/ownedProcessOutput.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { TASK_CARDS } from "../helpers/taskDocs.ts"
import { BINARY, type RunResult, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"
import { workingReceiptCli } from "../helpers/working-receipt-cli.ts"

const chrome = findChrome()
const output = process.env.QUALITYLAYER_ATTRIBUTION_PROOF_DIR
const MAIN = "claude-opus-5-5"
const HELPER = "claude-sonnet-5-5"
const actorSource = `
import {createInterface} from 'node:readline';
console.log(JSON.stringify({ready:true,pid:process.pid}));
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
 const job=JSON.parse(line);
 try {
  const entry=job.workingReceiptClock?[process.env.QL_NATIVE_FIXTURE_BUN,process.env.QL_NATIVE_WORKING_RECEIPT_ENTRY]:[process.env.QL_NATIVE_FIXTURE_BINARY];
  const env=job.gitDirectory?{...process.env,PATH:job.gitDirectory+${JSON.stringify(delimiter)}+process.env.PATH}:process.env;
  const child=Bun.spawn([...entry,...job.args,'--json'],{cwd:job.cwd,env,stdin:job.input===undefined?'ignore':new Blob([job.input]),stdout:'pipe',stderr:'pipe'});
  const [code,stdout,stderr]=await Promise.all([child.exited,new Response(child.stdout).text(),new Response(child.stderr).text()]);
  let json={};try{json=JSON.parse(stdout)}catch{}
  console.log(JSON.stringify({id:job.id,result:{code,stdout,stderr,json}}));
 } catch(error) { console.log(JSON.stringify({id:job.id,result:{code:1,stdout:'',stderr:String(error),json:{}}})); }
}
`

type NativeFixtureOptions = { workingReceiptClock?: true; gitDirectory?: string }

async function nativeActor(repo: TmpRepo, cwd: string, sid: string, agent = "claude") {
  const folder = join(repo.root, `native-${sid}`)
  await mkdir(folder)
  const executable = fakeExecutable(folder, agent, actorSource, { nativeIdentity: true })
  const child = Bun.spawn([executable], {
    cwd,
    env: {
      ...repo.env,
      ...(agent === "codex"
        ? { CODEX_THREAD_ID: sid, QUALITYLAYER_AGENT: "codex" }
        : { CLAUDE_CODE_SESSION_ID: sid, QUALITYLAYER_AGENT: "claude-code" }),
      QL_NATIVE_FIXTURE_BINARY: BINARY,
      QL_NATIVE_FIXTURE_BUN: process.execPath,
      QL_NATIVE_WORKING_RECEIPT_ENTRY: workingReceiptCli,
    },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  })
  let ready!: () => void
  const started = new Promise<void>((resolve) => {
    ready = resolve
  })
  const pending = new Map<number, (value: RunResult) => void>()
  let buffer = "",
    sequence = 0
  const captured = ownedProcessOutput(child, {
    onStdout(chunk) {
      buffer += chunk
      for (let cut = buffer.indexOf("\n"); cut >= 0; cut = buffer.indexOf("\n")) {
        const line = buffer.slice(0, cut)
        buffer = buffer.slice(cut + 1)
        const message = JSON.parse(line) as { ready?: boolean; id?: number; result?: RunResult }
        if (message.ready) ready()
        else if (message.id !== undefined && message.result) {
          pending.get(message.id)?.(message.result)
          pending.delete(message.id)
        }
      }
    },
  })
  repo.onCleanup(() => {
    if (child.exitCode === null) child.kill()
  })
  await started
  return {
    pid: child.pid,
    async run(
      args: string[],
      workdir = repo.repo,
      input?: unknown,
      options?: NativeFixtureOptions,
    ): Promise<RunResult> {
      const id = ++sequence
      const result = new Promise<RunResult>((resolve) => pending.set(id, resolve))
      child.stdin.write(
        `${JSON.stringify({ id, args, cwd: workdir, ...options, ...(input === undefined ? {} : { input: JSON.stringify(input) }) })}\n`,
      )
      await child.stdin.flush()
      return result
    },
    async close() {
      child.stdin.end()
      await child.exited
      await captured.done
    },
  }
}

const tokens = (
  id: string,
  model: string,
  input: number,
  output: number,
  when: number,
  cwd: string,
) =>
  `${JSON.stringify({
    type: "assistant",
    timestamp: new Date(when).toISOString(),
    cwd,
    message: { id, model, content: [], usage: { input_tokens: input, output_tokens: output } },
  })}\n`
const quote = (word: string) => `'${word.replaceAll("'", "'\\''")}'`
let failed = false
const fixtures: TmpRepo[] = []
afterEach(() => {
  for (const repo of fixtures.splice(0)) repo.cleanup()
})

const costDialog = (page: Page) => page.getByRole("dialog", { name: "What it cost", exact: true })
async function closeCost(page: Page) {
  await page.keyboard.press("Escape")
  await webExpect(costDialog(page)).toBeHidden()
}

async function openCost(page: Page) {
  const button = page.getByRole("button", { name: "Cost", exact: true })
  if (await button.isVisible()) await button.click()
  else {
    await page.getByTestId("task-more").click()
    await page.getByRole("menuitem", { name: "What it cost", exact: true }).click()
  }
  await webExpect(costDialog(page)).toBeVisible()
  await webExpect(page.getByTestId("cost-panel")).toBeVisible()
}

test("the real CLI refuses full active binding storage before publishing a build owner", async () => {
  const repo = await tmpRepo()
  fixtures.push(repo)
  const planSid = `capacity-plan-${randomUUID()}`
  const identity = (id: string) => ({
    CLAUDE_CODE_SESSION_ID: id,
    QUALITYLAYER_AGENT: "claude-code",
  })
  const trace = await runAgent(repo, "Keep failed session admission honest", {
    stopAt: "plan-written",
    env: identity(planSid),
  })
  expect((await runAgent(repo, "", { env: identity(planSid) })).final.json.stop).toBe("implement")
  expect(
    (await repo.run(["build", "start", "--task", trace.taskSlug], { env: identity(planSid) })).json
      .ok,
  ).toBe(true)
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const project = await resolveRepo(ctx)
  if (!project.ok) throw new Error("Missing capacity fixture project")
  const root = join(ctx.home, "projects", project.data.id)
  const runtime = join(root, "tasks", trace.taskSlug)
  const index = join(ctx.home, "session-bindings")
  for (let i = 0; i < NATIVE_PEERS_MAX - 1; i++) {
    const key = i.toString(16).padStart(16, "0")
    const at = Date.now()
    await Bun.write(
      join(index, `${key}.json`),
      JSON.stringify({ repoId: project.data.id, slug: trace.taskSlug, at }),
    )
    await Bun.write(
      join(root, "sessions", `${key}.json`),
      JSON.stringify({ slug: trace.taskSlug, at, source: "workflow" }),
    )
  }
  const fresh = `capacity-build-${randomUUID()}`
  const before = await Bun.file(join(runtime, "session.json")).text()
  const leadBefore = await Bun.file(join(runtime, "build-lead.json")).text()
  const bindingBefore = await Bun.file(join(root, "sessions", `${keyOf(planSid)}.json`)).text()
  const attempted = await repo.run(["build", "start", "--task", trace.taskSlug], {
    env: identity(fresh),
  })
  expect(attempted.code).not.toBe(0)
  expect(attempted.json.ok).toBe(false)
  expect(JSON.stringify(attempted.json)).toContain("Native session binding storage is full")
  expect(await Bun.file(join(index, `${keyOf(fresh)}.json`)).exists()).toBe(false)
  expect(await Bun.file(join(runtime, "build-lead.json")).text()).toBe(leadBefore)
  expect(await Bun.file(join(root, "sessions", `${keyOf(planSid)}.json`)).text()).toBe(
    bindingBefore,
  )
  expect(await Bun.file(join(runtime, "session.json")).text()).toBe(before)
  expect(await Bun.file(join(runtime, "cost-sessions.json")).text()).not.toContain(fresh)
})

test.skipIf(process.platform === "win32")(
  "a native CLI hook from A captures the Plan bound to a registered Git alias in B",
  async () => {
    const repo = await tmpRepo()
    fixtures.push(repo)
    const launch = join(repo.root, "alias-hook-launch")
    await mkdir(launch)
    await repo.git(["init", "-b", "main"], launch)
    const alias = join(repo.root, "registered-git-alias")
    await symlink(repo.repo, alias, "dir")
    const sid = randomUUID()
    const identity = { CODEX_THREAD_ID: sid, QUALITYLAYER_AGENT: "codex" }
    const ctx = realCtx({ env: { ...repo.env, ...identity }, cwd: repo.repo })
    const target = await resolveRepo(ctx)
    if (!target.ok) throw new Error("Missing bound Plan fixture repository")
    const commonDir = join(alias, ".git")
    const registered = { ...target.data, id: repoIdFrom(commonDir), commonDir }
    const task = await createTask(
      ctx,
      registered,
      "Read a native Plan through its recorded Git alias",
    )
    await bindSession(ctx, task)
    const receipt = (id: string, status: string) => ({
      hook_event_name: "PostToolUse",
      session_id: sid,
      tool_name: "update_plan",
      tool_use_id: id,
      tool_response: "Plan updated",
      tool_input: { plan: [{ step: "Verify the bound checkout", status }] },
    })
    const actor = await nativeActor(repo, launch, sid, "codex")
    try {
      const captured = await actor.run(
        ["hook", "activity"],
        launch,
        receipt("bound-plan", "in_progress"),
      )
      expect(captured.code).toBe(0)
      expect(readNativePlan(ctx, sid)?.revision).toBe("bound-plan")
      expect(await observedTarget(ctx, keyOf(sid))).toMatchObject({
        kind: "bound",
        repo: registered,
        slug: task.slug,
      })

      await unlink(alias)
      await symlink(launch, alias, "dir")
      const refused = await actor.run(
        ["hook", "activity"],
        launch,
        receipt("wrong-repo", "completed"),
      )
      expect(refused.code).toBe(0)
      expect(await observedTarget(ctx, keyOf(sid))).toEqual({ kind: "blocked" })
      expect(readNativePlan(ctx, sid)?.revision).toBe("bound-plan")
    } finally {
      await actor.close()
    }
  },
)

for (const fresh of [false, true])
  test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
    `A native cwd and B task reach App cost, files, progress and outside lead (${fresh ? "fresh dark1024" : "same light1440"} session)`,
    async () => {
      if (failed)
        throw new Error(
          "Not run after the first joined attribution failure; inspect its saved producer/DOM evidence",
        )
      const repo = await tmpRepo()
      fixtures.push(repo)
      await mkdir(join(repo.repo, "src"), { recursive: true })
      const a = join(repo.root, "launch-a")
      await mkdir(a)
      await repo.git(["init", "-b", "main"], a)
      for (const file of ["main.ts", "relative-b.ts", "over-budget.ts"])
        await Bun.write(join(repo.repo, "src", file), "export const scoped = 1\n")
      await repo.git(["add", "src"])
      await repo.git(["commit", "-m", "fixture target source"])
      await Bun.write(join(a, "a-only.ts"), "export const unrelated = 1\n")
      const planSid = `outside-plan-${randomUUID()}`
      const buildSid = fresh ? `outside-build-${randomUUID()}` : planSid
      const identity = (sid: string) => ({
        QUALITYLAYER_AGENT: "claude-code",
        CLAUDE_CODE_SESSION_ID: sid,
      })
      const trace = await runAgent(
        repo,
        "Track the target checkout across an outside native session",
        { stopAt: "plan-written", env: identity(planSid) },
      )
      expect(trace.final.json.ok).toBe(true)
      const server = await startCockpit(repo)
      const actor = await nativeActor(repo, a, planSid)
      let builder = actor
      const browser = await chromium.launch({ executablePath: chrome as string, headless: true })
      const context = await browser.newContext({
        viewport: { width: fresh ? 1024 : 1440, height: 1000 },
        colorScheme: fresh ? "dark" : "light",
      })
      const page = await context.newPage()
      page.setDefaultTimeout(45_000)
      await page.addLocatorHandler(page.locator('[data-testid="blocked"] .foot button'), (button) =>
        button.click(),
      )
      await page.addLocatorHandler(page.locator('[data-testid="tour"] button.skip'), (button) =>
        button.click(),
      )
      const errors: string[] = []
      page.on("pageerror", (error) => errors.push(error.message))
      const proof = output ? join(output, fresh ? "fresh-dark1024" : "same-light1440") : undefined
      if (proof) await mkdir(proof, { recursive: true })
      let phase = "initial"
      let detail: () => Promise<TaskDetail> = async () => {
        throw new Error("Task detail not initialized")
      }
      let cost: () => Promise<TaskCost> = async () => {
        throw new Error("Task cost not initialized")
      }
      const seen: unknown[] = []
      const hookReplies: unknown[] = []
      try {
        await server.json("/api/config", {
          method: "PUT",
          body: JSON.stringify({ theme: fresh ? "dark" : "light" }),
        })
        const task = ((await server.json("/api/tasks")).tasks as TaskDetail[]).find(
          (item) => item.slug === trace.taskSlug,
        )
        if (!task) throw new Error("Missing owned target task")
        const path = `/api/tasks/${encodeURIComponent(task.id)}`
        const runtime = join(
          repo.home,
          ".qualitylayer",
          "projects",
          task.project,
          "tasks",
          trace.taskSlug,
        )
        detail = async () => (await server.json(path)).task as TaskDetail
        cost = async () => (await server.json(`${path}/cost`)).cost as TaskCost
        const nativeRoot = join(repo.home, ".claude", "projects", a.replace(/[^a-zA-Z0-9]/g, "-"))
        const main = (sid: string) => join(nativeRoot, `${sid}.jsonl`)
        const seed = async (sid: string) => {
          if (await Bun.file(main(sid)).exists()) return
          const noted = JSON.parse(await Bun.file(join(runtime, "cost-sessions.json")).text()) as {
            id: string
            at: number
          }[]
          const claim = noted.find((note) => note.id === sid)?.at
          if (claim === undefined) throw new Error("Missing recorded native claim")
          await Bun.write(
            main(sid),
            tokens(`pre-${sid}`, MAIN, 100_000_000, 10_000_000, claim - 1000, a),
          )
        }
        const appendPhase = async (
          sid: string,
          step: "plan" | "implement" | "verify",
          n: number,
        ) => {
          await seed(sid)
          const now = Date.now()
          await appendFile(
            main(sid),
            tokens(`lead-${step}`, MAIN, n * 1_000_000, n * 100_000, now, a),
          )
          await Bun.write(
            join(nativeRoot, sid, "subagents", `agent-synthetic-cost-${step}.jsonl`),
            tokens(`helper-${step}`, HELPER, 200_000, 20_000, now + 1, a),
          )
        }
        const hook = async (
          owner: typeof actor,
          sid: string,
          event: string,
          extra: Record<string, unknown> = {},
          options?: NativeFixtureOptions,
        ) => {
          const prompt = "Continue the scoped task"
          if (event === "UserPromptSubmit")
            await appendFile(
              main(sid),
              `${JSON.stringify({ type: "user", sessionId: sid, cwd: a, timestamp: new Date().toISOString(), message: { role: "user", content: prompt } })}\n`,
            )
          const reply = await owner.run(
            [
              "hook",
              event === "PostToolUse"
                ? "activity"
                : event === "UserPromptSubmit"
                  ? "prompt"
                  : "live",
            ],
            a,
            {
              session_id: sid,
              cwd: a,
              hook_event_name: event,
              ...(event === "UserPromptSubmit" ? { prompt, permission_mode: "default" } : {}),
              transcript_path: main(sid),
              ...extra,
            },
            options,
          )
          hookReplies.push({ event, sid, reply })
          if (reply.code !== 0) throw new Error(`Owned hook failed: ${reply.stderr}`)
          expect(reply.stdout).not.toContain('"permissionDecision":"deny"')
          if (event === "UserPromptSubmit")
            expect(await Bun.file(join(runtime, `prompt-${sid}.json`)).json()).toMatchObject({
              session: sid,
              cwd: a,
              prompt,
            })
        }
        const observe = async (label: string) => {
          const current = await detail()
          const currentCost = await cost()
          seen.push({
            label,
            stage: current.stage,
            outside: current.outside,
            session: current.session,
            signals: current.live?.signals,
            progress: current.taskProgress,
            cost: currentCost,
          })
          return { current, currentCost }
        }
        const visibleCost = async (expected: TaskCost, label: string) => {
          if (expected.total.usd === null) throw new Error("Expected priced native records")
          await webExpect(page.getByTestId("cost-headline")).toContainText(
            `$${expected.total.usd.toFixed(2)}`,
          )
          for (const step of expected.steps)
            await webExpect(page.getByTestId("cost-steps")).toContainText(
              step.step === "plan" ? "Plan" : step.step === "implement" ? "Implement" : "Verify",
            )
          if (proof) {
            await costDialog(page).screenshot({
              path: join(proof, `${label}-dialog.png`),
              animations: "disabled",
            })
            await page.screenshot({ path: join(proof, `${label}.png`), animations: "disabled" })
            await webExpect(costDialog(page)).toBeVisible()
          }
        }

        phase = "planning"
        await appendPhase(planSid, "plan", 1)
        await Bun.write(
          join(nativeRoot, "unrelated-sonar.jsonl"),
          tokens("sonar", MAIN, 1_000_000_000, 100_000_000, Date.now(), a),
        )
        await page.goto(
          await pairedUrl(
            `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}`,
          ),
        )
        seen.push({
          label: "binding",
          observed: await observedTarget(realCtx({ env: repo.env, cwd: a }), keyOf(planSid)),
          index: await Bun.file(
            join(repo.home, ".qualitylayer/session-bindings", `${keyOf(planSid)}.json`),
          )
            .json()
            .catch(() => null),
          project: await Bun.file(join(runtime, "../../project.json"))
            .json()
            .catch(() => null),
          binding: await Bun.file(join(runtime, "../../sessions", `${keyOf(planSid)}.json`))
            .json()
            .catch(() => null),
        })
        await hook(actor, planSid, "UserPromptSubmit")
        await webExpect.poll(async () => (await detail()).outside?.phase).toBe("planning")
        const convTab = page.getByRole("tab", { name: "Conversation", exact: true })
        if (!(await convTab.isVisible())) await page.getByTestId("sidebar-button").click()
        await convTab.click()
        await webExpect(page.getByTestId("outside-lead")).toContainText(
          "Planning in Claude Code outside the App",
        )
        await webExpect(page.getByTestId("task-agent-launch")).toHaveCount(0)
        const plan = await observe("planning")
        expect(plan.current.live?.signals?.process).toBe("alive")
        expect(
          (await Bun.file(join(runtime, "live", keyOf(planSid), "process.json")).json()).pid,
        ).toBe(actor.pid)
        expect(plan.current.outside?.folder).toBe(repo.repo)
        expect(plan.currentCost.steps.find((step) => step.step === "plan")?.session?.all).toBe(
          1_100_000,
        )
        await openCost(page)
        await visibleCost(plan.currentCost, "plan-cost")
        await closeCost(page)

        phase = "build claim"
        const approved = await runAgent(repo, "", { env: identity(planSid) })
        expect(approved.final.json.stop).toBe("implement")
        if (fresh) builder = await nativeActor(repo, a, buildSid)
        const claimed = await builder.run(["build", "start", "--task", trace.taskSlug])
        expect(claimed.json.ok).toBe(true)
        const cards = TASK_CARDS.replace(
          "**Files:** `scripts/build.ts`, `src/version.ts`, `tests/version.test.ts`",
          "**Files:** `src/main.ts`, `src/relative-b.ts`, `src/over-budget.ts`",
        )
        await Bun.write(
          join(repo.repo, "docs", "plans", trace.taskSlug, "agents", "02-implement.md"),
          cards,
        )
        await appendPhase(buildSid, "implement", 2)
        await hook(builder, buildSid, "UserPromptSubmit")
        const progress = "Scoped B implementation is in work"
        expect((await builder.run(["progress", progress, "--for", "T1"])).json.ok).toBe(true)
        await webExpect.poll(async () => (await detail()).taskProgress?.line).toBe(progress)
        await page
          .locator('nav[aria-label="The task’s steps"] button[data-step="implement"]')
          .click()
        await webExpect(page.getByTestId("outside-lead")).toContainText(
          "Building in Claude Code outside the App",
        )
        await webExpect(page.getByTestId("task-agent-launch")).toHaveCount(0)
        // The step of the build T1 belongs to works; opened, it says what T1's agent does.
        const step = page.locator('[data-testid="stage-item"][data-state="working"]')
        await webExpect(step).toHaveCount(1)
        await step.getByRole("button", { expanded: false }).click()
        const part = step.getByTestId("stage-item-part").filter({ hasText: progress })
        await webExpect(part).toContainText("Embed the version at build time")

        phase = "file attribution"
        const observer = realCtx({ env: repo.env, cwd: a })
        const bound = await observedTarget(observer, keyOf(buildSid))
        if (bound.kind !== "bound") throw new Error("The native editor has no task binding")
        expect(bound.repo.id === task.project && bound.repo.root === repo.repo).toBe(true)
        expect(bound.slug).toBe(trace.taskSlug)
        const ownerKey = workingTaskKey({ repoId: bound.repo.id, slug: bound.slug })
        const receipt = async (id: string) =>
          (await readWorkingLedger(observer)).records.find((row) => row.id === id)
        for (const [file, named] of [
          ["main.ts", join(repo.repo, "src/main.ts")],
          ["relative-b.ts", relative(a, join(repo.repo, "src/relative-b.ts"))],
        ] as const) {
          const call = `edit-${file}`
          // A native call outside the App uses the binding generation, with no managed run ID.
          const id = digest(JSON.stringify([ownerKey, buildSid, null, bound.generation, call]))
          const paths = [`src/${file}`]
          const extra = {
            tool_name: "Edit",
            tool_use_id: call,
            tool_input: { file_path: named, old_string: "scoped = 1", new_string: "scoped = 2" },
          }
          await hook(builder, buildSid, "PreToolUse", extra, { workingReceiptClock: true })
          const admitted = await receipt(id)
          expect(admitted?.state, `PreToolUse ${call} saved a pending edit`).toBe("pending")
          expect(admitted?.operations.map((op) => op.path)).toEqual(paths)
          await Bun.write(join(repo.repo, "src", file), "export const scoped = 2\n")
          await hook(
            builder,
            buildSid,
            "PostToolUse",
            { ...extra, tool_response: { success: true } },
            { workingReceiptClock: true },
          )
          const completed = await receipt(id)
          expect(completed?.state, `PostToolUse ${call} verified the saved edit`).toBe("verified")
          expect(completed?.operations.map((op) => op.path)).toEqual(paths)
        }
        // For the deadline path use the compiled CLI and keep its native capture budget.
        const realGit = Bun.which("git", { PATH: repo.env.PATH })
        expect(realGit).not.toBeNull()
        const gitDirectory = join(repo.root, "working-budget-git")
        await mkdir(gitDirectory)
        fakeExecutable(
          gitDirectory,
          "git",
          `const args = process.argv.slice(2);
if (args.includes("check-ignore")) await Bun.sleep(200);
const child = Bun.spawn([${JSON.stringify(realGit)}, ...args], { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
process.exitCode = await child.exited;`,
        )
        const overBudgetPath = join(repo.repo, "src/over-budget.ts")
        const overBudgetEdit = {
          tool_name: "Edit",
          tool_use_id: "edit-over-budget",
          tool_input: {
            file_path: overBudgetPath,
            old_string: "scoped = 1",
            new_string: "scoped = 2",
          },
        }
        const overBudgetId = digest(
          JSON.stringify([ownerKey, buildSid, null, bound.generation, overBudgetEdit.tool_use_id]),
        )
        await hook(builder, buildSid, "PreToolUse", overBudgetEdit, { gitDirectory })
        expect(await receipt(overBudgetId)).toBeUndefined()
        await Bun.write(overBudgetPath, "export const scoped = 2\n")
        await hook(builder, buildSid, "PostToolUse", {
          ...overBudgetEdit,
          tool_response: { success: true },
        })
        expect(await receipt(overBudgetId)).toBeUndefined()
        await mkdir(join(repo.repo, "generated"))
        const command = `cd ${quote(repo.repo)} && printf '%s\\n' 'export const scoped = 2' > generated/shell-b.json`
        const shell = { tool_name: "Bash", tool_use_id: "shell-b", tool_input: { command } }
        await hook(builder, buildSid, "PreToolUse", shell)
        const written = Bun.spawn(["sh", "-c", command], {
          cwd: a,
          env: repo.env,
          stdout: "pipe",
          stderr: "pipe",
        })
        expect(await written.exited).toBe(0)
        await hook(builder, buildSid, "PostToolUse", {
          ...shell,
          tool_response: { output: "", exitCode: 0 },
        })
        await Bun.write(join(a, "a-only.ts"), "export const unrelated = 2\n")
        await repo.run(["hook", "activity"], {
          cwd: a,
          env: identity("unrelated-sonar"),
          input: JSON.stringify({
            session_id: "unrelated-sonar",
            cwd: a,
            hook_event_name: "PostToolUse",
            tool_name: "Edit",
            tool_use_id: "sonar-a",
            tool_input: {
              file_path: join(a, "a-only.ts"),
              old_string: "unrelated = 1",
              new_string: "unrelated = 2",
            },
          }),
        })
        const changePaths = async () =>
          summarizeChanges(
            (await server.json(`${path}/changes?preview=0`)).changes as Changes,
          ).rows.map((row) => row.path)
        await webExpect
          .poll(async () => (await changePaths()).sort())
          // The shell edit and the edit without a saved receipt are read from the checkout itself.
          .toEqual([
            "generated/shell-b.json",
            "src/main.ts",
            "src/over-budget.ts",
            "src/relative-b.ts",
          ])
        expect((await changePaths()).some((file) => file.includes("a-only"))).toBe(false)
        const projection = (await server.json(`${path}/changes?preview=0`)).changes as Changes
        expect(projection.changeScope?.pending.map((row) => row.path)).not.toContain(
          "src/over-budget.ts",
        )
        seen.push({ label: "file-attribution", changes: projection })
        await page.getByRole("tab", { name: "Files", exact: true }).click()
        await webExpect(page.getByTestId("changes-card")).toContainText("main.ts")
        await webExpect(page.getByTestId("changes-card")).toContainText("relative-b.ts")
        await webExpect(page.getByTestId("changes-card")).toContainText("shell-b.json")
        await webExpect(page.getByTestId("changes-card")).toContainText("4 changed files")
        await webExpect(page.getByTestId("changes-card")).not.toContainText("a-only.ts")
        if (proof) await page.screenshot({ path: join(proof, "target-files.png") })
        await Bun.write(overBudgetPath, "export const scoped = 1\n")

        phase = "live cost"
        const build = await observe("implementation")
        expect(
          build.currentCost.steps.find((step) => step.step === "implement")?.session?.all,
        ).toBe(2_200_000)
        expect(build.current.outside?.session).toBe(keyOf(buildSid))
        await openCost(page)
        await visibleCost(build.currentCost, "implement-cost")
        await appendFile(
          main(buildSid),
          tokens("live-implement", MAIN, 500_000, 50_000, Date.now(), a),
        )
        await hook(builder, buildSid, "UserPromptSubmit")
        await webExpect
          .poll(
            async () =>
              (await cost()).steps.find((step) => step.step === "implement")?.session?.all,
          )
          .toBe(2_750_000)
        const live = await observe("live-implementation")
        await visibleCost(live.currentCost, "live-cost-without-reload")
        await closeCost(page)

        phase = "verification"
        const verified = await runAgent(repo, "", {
          build: true,
          stopAt: "verify",
          env: identity(buildSid),
          cards,
        })
        expect(verified.final.json.ok).toBe(true)
        expect((await detail()).stage).toBe("verify")
        await appendPhase(buildSid, "verify", 3)
        await hook(builder, buildSid, "UserPromptSubmit")
        const final = await observe("verification")
        expect(final.currentCost.steps.map((step) => step.step)).toEqual([
          "plan",
          "implement",
          "verify",
        ])
        expect(final.currentCost.steps.find((step) => step.step === "verify")?.session?.all).toBe(
          3_300_000,
        )
        expect(
          final.currentCost.helpers
            .filter((helper) => helper.id.startsWith("agent-synthetic-cost-"))
            .map((helper) => helper.step)
            .sort(),
        ).toEqual(["implement", "plan", "verify"])
        expect(final.currentCost.total.all).toBeLessThan(20_000_000)
        await openCost(page)
        await visibleCost(final.currentCost, "verify-cost")
        await closeCost(page)
        await page.reload()
        const convAfterReload = page.getByRole("tab", { name: "Conversation", exact: true })
        if (!(await convAfterReload.isVisible())) await page.getByTestId("sidebar-button").click()
        await convAfterReload.click()
        await webExpect(page.getByTestId("outside-lead")).toContainText("outside the App")
        await webExpect(page.getByTestId("task-agent-launch")).toHaveCount(0)
        const reloaded = await observe("reload")
        expect(reloaded.currentCost.total).toEqual(final.currentCost.total)
        await openCost(page)
        await visibleCost(reloaded.currentCost, "reloaded-cost")
        expect(errors).toEqual([])
        if (proof)
          await Bun.write(
            join(proof, "result.json"),
            JSON.stringify(
              {
                fresh,
                errors,
                seen,
                mode: "Actual compiled CLI/server/App; native-identity owned process and synthetic Claude records, no provider/model turns",
                actorPids: [actor.pid, builder.pid],
              },
              null,
              2,
            ),
          )
      } catch (error) {
        failed = true
        if (proof) {
          await Bun.write(
            join(proof, "failure.json"),
            JSON.stringify(
              {
                phase,
                hookReplies,
                error: String(error),
                errors,
                seen,
                task: await detail().catch(() => null),
                cost: await cost().catch(() => null),
                route: new URL(page.url()).hash,
                buttons: await page.getByRole("button").allTextContents(),
              },
              null,
              2,
            ),
          )
          await Bun.write(join(proof, "failure.html"), await page.content())
          await page.screenshot({ path: join(proof, "failure.png") })
        }
        throw error
      } finally {
        await browser.close()
        if (builder !== actor) await builder.close()
        await actor.close()
        await server.kill()
        repo.cleanup()
      }
    },
  )
