import { Database } from "bun:sqlite"
import { afterAll, expect, test } from "bun:test"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { type Browser, expect as browserExpect, type Page } from "@playwright/test"
import type { GateFile } from "../../src/core/gate/gate.ts"
import type { RunSettings, StartRequest } from "../../src/core/run/contracts.ts"
import { identityState, listRuns, readRun } from "../../src/core/run/registry.ts"
import type { AnsweredQuestion, Question } from "../../src/core/task/question.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { createPtyWitness, fakePtyAgent, fixtureHookArguments } from "../helpers/ptyAgent.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"
import {
  type AppEntryProof,
  appEntryBoundary,
  appEntryFailureContext,
  appEntryFailureUi,
  appEntryJourney,
  appEntryPicture,
  appEntryPrivateLogTail,
  appEntryRunWitness,
  appEntryTerminal,
  appPlannerBound,
  approveFinalInBrowser,
  approveWrittenReview,
  assertAppBuildContinuation,
  assertAppEntryProof,
  assertFinalBrowserOutcome,
  assertFreshAppBuildSettings,
  assertLinkedFinalReceipt,
  assertPromptHook,
  clickAppApproval,
  clickAppStart,
  expectedFinalApproval,
  expectNoFreshAppTour,
  fillAppStart,
  linkedFinalApproval,
  matchesFinalApprovalRequest,
  nativeKeys,
  observeAppEntryApprovals,
  openPlanForApproval,
  openUnboundAppRun,
  selectAppModel,
} from "./app-entry.ts"
import { stageReport } from "./gate-flow.ts"
import * as native from "./run-agent.ts"
import { pairGateApi } from "./run-agent.ts"

let sharedBrowser: Browser | undefined

test("the in-place journey needs one unchanged planner and implementation after approval", () => {
  const agent = "codex" as const
  const task = { id: "repo~flag", slug: "flag", stage: "plan", action: "approve" }
  const settings: RunSettings = {
    perm: "own",
    typeFrom: "keyPaired",
    onQuit: "keep",
    windowMode: "open",
    model: "planning-model",
  }
  const before = {
    id: "planner",
    generation: 1,
    cwd: "/fixture",
    nativeSession: "session",
    settings,
    host: { pid: 42, processStart: "start", pidDomain: "test", knownBy: "host" as const },
  }
  const run = {
    ...before,
    agent,
    promotedTask: task.id,
    argv: [],
    startedAt: new Date(1).toISOString(),
    firstPromptAt: new Date(2).toISOString(),
    lastPrompt: { generation: 1, sequence: 1 },
    rendered: { text: "Ready", width: 800, height: 500, font: "mono" },
  }
  const proof: AppEntryProof = {
    ok: true,
    agent,
    buildSession: "existing",
    planner: run.id,
    builder: run.id,
    plannerSession: run.nativeSession,
    starts: [
      {
        id: run.id,
        at: 1,
        status: 200,
        request: {
          agent,
          purpose: { kind: "new-task", request: "Add a flag" },
          idempotencyKey: "plan",
        },
      },
    ],
    handoff: {
      task,
      existingEnabled: true,
      freshEnabled: true,
      selected: "existing",
      inPlace: before,
    },
    runs: [run],
    cleanupErrors: [],
    approvals: [
      {
        target: "plan",
        status: 200,
        decision: "approved",
        gateId: "plan",
        revision: "revision",
        by: "cockpit",
        dispatchedAt: 3,
      },
      { target: "final", status: 200, decision: "approved" },
    ],
    reviewHandoff: { at: 6, sha256: "a".repeat(64), signal: "accepted-stop" },
    stages: stageReport([
      { event: "task_created", ts: 1 },
      { event: "gate_approved", to: "implement", ts: 3 },
      { event: "implement_started", ts: 4 },
      { event: "tasks_complete", to: "verify", ts: 5 },
      { event: "gate_approved", to: "shipped", ts: 7 },
    ]),
  }
  expect(() => assertAppEntryProof(proof)).not.toThrow()
  for (const change of [
    { generation: 2 },
    { host: { ...run.host, processStart: "changed" } },
    { nativeSession: "other" },
    { promotedTask: "repo~other" },
    { settings: { ...settings, model: "other" } },
  ])
    expect(() => assertAppEntryProof({ ...proof, runs: [{ ...run, ...change }] })).toThrow()
  expect(() => assertAppEntryProof({ ...proof, buildSession: "fresh" })).toThrow()
  if (proof.stages) proof.stages.milestones = []
  expect(() => assertAppEntryProof(proof)).toThrow("Missing implementation start")
})

test("a resumed build proves the same native conversation, checkout and explicit settings", () => {
  const settings: RunSettings = {
    model: "claude-opus-5-5",
    effort: "high",
    perm: "fewer",
    permMode: "auto",
    answers: "app",
    typeFrom: "keyPaired",
    onQuit: "keep",
    windowMode: "open",
  }
  const planner = { nativeSession: "planning-native", cwd: "/fixture/repo", settings, argv: [] }
  const builder = { ...planner, settings: { ...settings } }
  const request: StartRequest = {
    agent: "claude-code",
    purpose: { kind: "task", task: "project~task" },
    cwd: planner.cwd,
    works: "checkout",
    mode: "plain",
    idempotencyKey: "build-here:project~task:planning-native",
    resumeNative: planner.nativeSession,
    settings: { ...settings },
  }
  expect(() => assertAppBuildContinuation("existing", planner, builder, request)).not.toThrow()
  expect(() =>
    assertAppBuildContinuation(
      "existing",
      planner,
      { ...builder, nativeSession: "fresh" },
      request,
    ),
  ).toThrow("native session")
  expect(() =>
    assertAppBuildContinuation("existing", planner, builder, {
      ...request,
      resumeNative: undefined,
    }),
  ).toThrow("native session")
  expect(() =>
    assertAppBuildContinuation("existing", planner, { ...builder, cwd: "/other/repo" }, request),
  ).toThrow("checkout")
  for (const [key, value] of [
    ["model", "claude-sonnet-5-5"],
    ["effort", "low"],
    ["perm", "bypass"],
    ["permMode", "bypassPermissions"],
  ] as const) {
    expect(() =>
      assertAppBuildContinuation(
        "existing",
        planner,
        { ...builder, settings: { ...settings, [key]: value } },
        request,
      ),
    ).toThrow(`planning ${key}`)
    expect(() =>
      assertAppBuildContinuation("existing", planner, builder, {
        ...request,
        settings: { ...settings, [key]: value },
      }),
    ).toThrow(`planning ${key}`)
  }
  expect(() => assertAppBuildContinuation("fresh", planner, builder, request)).toThrow("reused")
  expect(() =>
    assertAppBuildContinuation(
      "fresh",
      planner,
      { ...builder, nativeSession: "fresh" },
      { ...request, resumeNative: undefined },
    ),
  ).not.toThrow()
})

test("an existing Cursor build needs the same native session and the selected model on both runs", () => {
  const model = "claude-opus-5-5-high"
  const settings: RunSettings = {
    model,
    effort: "high",
    perm: "fewer",
    permMode: "auto-review",
    answers: "app",
    typeFrom: "keyPaired",
    onQuit: "keep",
    windowMode: "open",
  }
  const planner = {
    nativeSession: "planning-native",
    cwd: "/fixture/repo",
    settings,
    nativeSelectedModel: { requested: model, selectionSha256: "a".repeat(64) },
    acceptedNativeTurn: true,
    argv: ["cursor", "--model", model],
  }
  const builder = { ...planner, argv: ["cursor"], settings: { ...settings, model: "" } }
  const request: StartRequest = {
    agent: "cursor",
    purpose: { kind: "task", task: "project~task" },
    cwd: planner.cwd,
    works: "checkout",
    mode: "plain",
    idempotencyKey: "build-here:project~task:planning-native",
    resumeNative: planner.nativeSession,
    settings: { effort: "high", perm: "fewer", permMode: "auto-review" },
  }
  expect(() => assertAppBuildContinuation("existing", planner, builder, request)).not.toThrow()
  for (const wrong of [
    { ...planner, nativeSelectedModel: undefined },
    { ...planner, acceptedNativeTurn: false },
    { ...planner, argv: ["cursor", "--model", "different"] },
    { ...planner, argv: ["cursor", "--model", model, "--model=different"] },
  ]) {
    expect(() => assertAppBuildContinuation("existing", wrong, builder, request)).toThrow(
      "planning model",
    )
  }
  expect(() =>
    assertAppBuildContinuation(
      "existing",
      planner,
      { ...builder, nativeSelectedModel: { requested: model, selectionSha256: "b".repeat(64) } },
      request,
    ),
  ).toThrow("planning model")
  expect(() =>
    assertAppBuildContinuation("existing", planner, builder, {
      ...request,
      settings: { ...request.settings, model: "different" },
    }),
  ).toThrow("planning model")
  expect(() =>
    assertAppBuildContinuation(
      "existing",
      planner,
      { ...builder, nativeSession: "fresh" },
      request,
    ),
  ).toThrow("native session")
  expect(() =>
    assertAppBuildContinuation(
      "existing",
      planner,
      { ...builder, argv: ["cursor", "--model", model] },
      request,
    ),
  ).toThrow("planning model")
})

test("a fresh App build carries the requested explicit model and supported effort", () => {
  const model = "claude-sonnet-5-5"
  expect(() => assertFreshAppBuildSettings({ model, effort: "high" }, model, "high")).not.toThrow()
  expect(() => assertFreshAppBuildSettings({ effort: "high" }, model, "high")).toThrow("model")
  expect(() => assertFreshAppBuildSettings({ model, effort: "low" }, model, "high")).toThrow(
    "effort",
  )
  expect(() => assertFreshAppBuildSettings({ model }, model, undefined)).not.toThrow()
})

test("approval traces distinguish the direct Plan action, alternate Plan card and final approval", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  const proof: Pick<AppEntryProof, "approvalTrace"> = {}
  try {
    await observeAppEntryApprovals(page, "http://127.0.0.1:49999", proof, () => "plan")
    await page.route("http://127.0.0.1:49999/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<button id="direct">Approve and build here</button><button id="choose">Choose where to build</button><div role="dialog" aria-label="Start the build"><button id="fresh">Approve &amp; start</button><button id="outside">Approve</button></div><button id="final">Approve result</button>',
      }),
    )
    await page.goto("http://127.0.0.1:49999/")
    for (const id of ["direct", "choose", "fresh", "outside", "final"])
      await page.locator(`#${id}`).click()
    await browserExpect
      .poll(() =>
        proof.approvalTrace
          ?.filter((entry) => entry.event === "click")
          .map((entry) => [entry.target, entry.trusted]),
      )
      .toEqual([
        ["plan", true],
        ["plan", true],
        ["plan", true],
        ["final", true],
      ])
    await page.locator("#direct").evaluate((button) => (button as HTMLButtonElement).click())
    await browserExpect
      .poll(() => proof.approvalTrace?.at(-1))
      .toMatchObject({ target: "plan", event: "click", trusted: false })
    expect((await appEntryFailureContext(page)).approval.target).toBe("plan")
  } finally {
    await page.close()
  }
})

test("the simulated reviewer leaves a Verify template alone and approves its written handoff once", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  const root = mkdtempSync(join(tmpdir(), "review-handoff-"))
  const run = {
    repo: join(root, "repo"),
    state: join(root, "state"),
    slug: "handoff",
  }
  const dir = join(run.repo, "docs/plans", run.slug)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "01-plan.md"), "---\nlayout: three\n---\n# Count lines\n")
  const template =
    "# Verify\n\n<!-- fill: outcome -->\n\n<!-- ql:code -->\nAll checks passed.\n<!-- /ql:code -->\n"
  const path = join(dir, "03-verify.md")
  const observed: string[] = []
  try {
    await page.setContent(
      "<button onclick=\"document.querySelector('output').textContent=String(Number(document.querySelector('output').textContent)+1)\">Approve result</button><output>0</output>",
    )
    const approve = async (sha256: string) => {
      observed.push(sha256)
      await page.getByRole("button", { name: "Approve result", exact: true }).click()
      return true
    }
    let handoffAt = 0
    const attempt = () => approveWrittenReview(run, (writtenAt) => handoffAt >= writtenAt, approve)
    mkdirSync(join(dir, "agents"), { recursive: true })
    writeFileSync(
      join(dir, "agents/03-verify.md"),
      "# Reviewer notes\n\n## Why\n\nInternal notes only.\n",
    )
    handoffAt = Number.MAX_SAFE_INTEGER
    expect(await attempt()).toBe(false)
    writeFileSync(path, template)
    expect(await attempt()).toBe(false)
    writeFileSync(path, `# Verify\n\n\`\`\`markdown\n${template}\`\`\`\n`)
    expect(await attempt()).toBe(false)
    writeFileSync(path, template.replace(/<!-- fill: [^>]*-->/g, "### Details"))
    expect(await attempt()).toBe(false)
    expect(observed).toEqual([])
    await browserExpect(page.locator("output")).toHaveText("0")
    const result = join(dir, "artifacts", "page-verify.html")
    mkdirSync(dirname(result), { recursive: true })
    writeFileSync(
      result,
      "<main><h1>Count lines</h1><p>The flag counts lines.</p><section data-ql-proof></section></main>",
    )
    handoffAt = Math.floor(statSync(result).mtimeMs) - 1
    expect(await attempt()).toBe(false)
    await browserExpect(page.locator("output")).toHaveText("0")
    handoffAt++
    expect(await attempt()).toBe(true)
    expect(observed).toHaveLength(1)
    expect(observed[0]).toMatch(/^[a-f0-9]{64}$/)
    await browserExpect(page.locator("output")).toHaveText("1")
  } finally {
    await page.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("an optional terminal observation cannot block approval or leak private failure text", async () => {
  const page = {
    locator: () => ({
      evaluate: async () => {
        throw new Error("PRIVATE_NATIVE_TERMINAL_CONTENT")
      },
    }),
  }
  expect(await appEntryTerminal(page as unknown as Pick<Page, "locator">)).toEqual({
    error: "Error",
  })
})

test("a terminal diagnostic leaves the folded window and normal Plan click alone", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  try {
    await page.setContent(`
      <button onclick="document.querySelector('output').textContent='approved'">Approve Plan</button>
      <button aria-label="Open the window" onclick="document.querySelector('[data-terminal-surface]').hidden=false">Open</button>
      <div data-run-active="true"><div data-terminal-surface hidden><div class="xterm-accessibility-tree"><span>Earlier terminal proof</span></div></div></div>
      <output>pending</output>
    `)
    const observation = await appEntryTerminal(page)
    expect(observation.rendered?.width).toBe(0)
    await browserExpect(page.locator("[data-terminal-surface]")).toBeHidden()
    await page.getByRole("button", { name: "Approve Plan", exact: true }).click()
    expect(await page.locator("output").textContent()).toBe("approved")
    await page.locator("[data-run-active]").evaluate((element) => element.remove())
    await page.locator("output").evaluate((element) => {
      element.textContent = "pending"
    })
    expect((await appEntryTerminal(page)).error).toBe("TimeoutError")
    await page.getByRole("button", { name: "Approve Plan", exact: true }).click()
    expect(await page.locator("output").textContent()).toBe("approved")
  } finally {
    await page.close()
  }
})

test("a failed diagnostic picture is recorded without leaking error contents or throwing away behavior proof", async () => {
  const options: unknown[] = []
  const page = {
    screenshot: async (input: unknown) => {
      options.push(input)
      throw new Error("a private one-time link must not enter the report")
    },
  }
  expect(await appEntryPicture(page as Pick<Page, "screenshot">, "/private/plan.png")).toBe("Error")
  expect(options).toEqual([
    { path: "/private/plan.png", fullPage: false, animations: "disabled", timeout: 1000 },
  ])
})

test("a diagnostic picture that never resolves has an independent bounded missing-capture result", async () => {
  const page = { screenshot: () => new Promise<never>(() => {}) }
  expect(await appEntryPicture(page as Pick<Page, "screenshot">, "/private/pending.png", 10)).toBe(
    "CaptureDeadline",
  )
})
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

test("fresh App entry finds Home without a tour and refuses one that starts on its own", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  try {
    await page.setContent(`<button data-testid="new-task-button">New task</button>`)
    await expectNoFreshAppTour(page)
    await page.setContent(
      `<button data-testid="new-task-button">New task</button><div data-testid="tour"><button>Skip tour</button></div>`,
    )
    await expect(expectNoFreshAppTour(page)).rejects.toThrow("started the tour on its own")
  } finally {
    await page.close()
  }
})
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

test("an unbound planner's terminal opens before task creation, including a folded window", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  try {
    for (const folded of [false, true]) {
      await page.setContent(`
        <button data-testid="managed-run-item" onclick="document.querySelector('output').textContent='wrong run'">Other request</button>
        <button data-testid="managed-run-item" onclick="document.querySelector('[data-run-active]').hidden=false"><span>Add line counts</span><span>Starting · answer here if it asks</span></button>
        <div data-run-active="true" hidden>
          <button aria-label="Open the window · Ctrl" ${folded ? "" : "hidden"} onclick="document.querySelector('[data-terminal-surface]').hidden=false;this.hidden=true">Open</button>
          <div data-terminal-surface ${folded ? "hidden" : ""}>Trust this folder?</div>
        </div>
        <output>No task yet</output>
      `)
      await openUnboundAppRun(page, "Add line counts")
      await browserExpect(page.locator("[data-terminal-surface]")).toBeVisible()
      expect(await page.locator("output").textContent()).toBe("No task yet")
    }
  } finally {
    await page.close()
  }
})

test("native input waits for replay capability and actual focus before sending one prompt", async () => {
  const calls: string[] = []
  let release: () => void = () => {}
  let observed: (value: string) => void = () => {}
  const readiness = new Promise<void>((resolve) => {
    release = resolve
  })
  const first = new Promise<string>((resolve) => {
    observed = resolve
  })
  let editable = false
  let focused = false
  let checks = 0
  const page = {
    getByRole: () => ({ isVisible: async () => false }),
    locator: () => ({
      click: async () => {
        focused = editable
      },
    }),
    waitForFunction: async () => {
      if (checks++ === 0) {
        observed("waiting for replay capability")
        await readiness
      } else expect(focused).toBe(true)
    },
    keyboard: {
      type: async (text: string) => {
        calls.push(text)
        observed("typed before readiness")
      },
      press: async (key: string) => {
        calls.push(key)
      },
    },
  } as unknown as Page
  const pending = nativeKeys(page, "one prompt\r")
  try {
    expect(await first).toBe("waiting for replay capability")
    expect(calls).toEqual([])
  } finally {
    editable = true
    release()
    await pending
  }
  expect(checks).toBe(2)
  expect(calls).toEqual(["one prompt", "Enter"])
})

test("shown native defaults need no repeated click while wrong choices are still changed normally", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  try {
    await page.setContent(
      `<div data-testid="new-task"><textarea data-testid="new-task-field"></textarea><label><input type="radio" value="app" checked>In the App</label><button role="combobox" aria-label="New task: agent" onclick="document.querySelector('output').textContent='clicked'">Codex</button><output>unchanged</output></div>`,
    )
    await fillAppStart(page, "current visible picker", "codex")
    expect(await page.getByTestId("new-task-field").inputValue()).toBe("current visible picker")
    expect(await page.locator("output").textContent()).toBe("unchanged")
    await page.setContent(
      `<div data-testid="new-task"><textarea data-testid="new-task-field"></textarea><label><input type="radio" value="app" checked>In the App</label><button role="tab" aria-selected="true" onclick="document.querySelector('output').textContent='clicked'">Codex</button><output>unchanged</output></div>`,
    )
    await fillAppStart(page, "one requested task", "codex")
    expect(await page.getByTestId("new-task-field").inputValue()).toBe("one requested task")
    expect(await page.locator("output").textContent()).toBe("unchanged")
    await page.setContent(
      `<div data-testid="new-task"><textarea data-testid="new-task-field"></textarea><label><input type="radio" value="app">In the App</label><button role="tab" aria-selected="true">Claude Code</button><button role="tab" aria-selected="false" onclick="document.querySelector('[aria-selected=true]').setAttribute('aria-selected','false');this.setAttribute('aria-selected','true')">Codex</button></div>`,
    )
    await fillAppStart(page, "different requested task", "codex")
    expect(await page.getByRole("radio", { name: "In the App", exact: true }).isChecked()).toBe(
      true,
    )
    expect(
      await page.getByRole("tab", { name: "Codex", exact: true }).getAttribute("aria-selected"),
    ).toBe("true")
    await page.setContent(
      `<div data-testid="new-task"><textarea data-testid="new-task-field"></textarea><label><input type="radio" value="app" onchange="document.querySelector('#claude').setAttribute('aria-selected','true');document.querySelector('#codex').setAttribute('aria-selected','false')">In the App</label><button id="claude" role="tab" aria-selected="false">Claude Code</button><button id="codex" role="tab" aria-selected="true" onclick="document.querySelector('#claude').setAttribute('aria-selected','false');this.setAttribute('aria-selected','true')">Codex</button></div>`,
    )
    await fillAppStart(page, "a location transition", "codex")
    expect(
      await page.getByRole("tab", { name: "Codex", exact: true }).getAttribute("aria-selected"),
    ).toBe("true")
  } finally {
    await page.close()
  }
})

test("App baseline verifies High without selecting it and refuses hidden historical effort", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  try {
    for (const label of ["High", "Extra high"]) {
      await page.setContent(`
        <div data-testid="new-task">
          <textarea data-testid="new-task-field"></textarea>
          <label><input type="radio" value="app" checked>In the App</label>
          <button role="combobox" aria-label="New task: agent">Codex</button>
          <details class="q-launch-options-fold"><summary>Options</summary>
            <button role="combobox" aria-label="New task: effort" onclick="document.querySelector('output').textContent='changed'">${label}</button>
          </details>
          <output>unchanged</output>
        </div>
      `)
      const fill = fillAppStart(
        page,
        "use the actual default",
        "codex",
        undefined,
        undefined,
        "feature",
        "high",
      )
      if (label === "High") await fill
      else await expect(fill).rejects.toThrow("High default")
      expect(await page.locator("output").textContent()).toBe("unchanged")
    }
  } finally {
    await page.close()
  }
})

test("listed planner and build models are selected without requiring a custom-model entry", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  try {
    for (const choice of [
      { agent: "copilot", agentName: "GitHub Copilot", id: "auto", name: "Auto" },
      { agent: "codex", agentName: "Codex", id: "gpt-6.1-terra", name: "gpt-6.1-terra" },
      { agent: "claude-code", agentName: "Claude Code", id: "sonnet", name: "Sonnet 5.6" },
    ] as const)
      for (const placement of ["planner", "build"] as const) {
        const label = placement === "planner" ? "New task: planner" : "Build: lead"
        await page.setContent(`
        <div data-testid="new-task" role="dialog" aria-label="Start the build">
          <textarea data-testid="new-task-field"></textarea>
          <label><input type="radio" value="app" checked>In the App</label>
          <button role="combobox" aria-label="New task: agent">${choice.agentName}</button>
          <details class="q-launch-options-fold"><summary>Options</summary>
            <button id="model-picker" role="combobox" aria-label="${label}" onclick="document.querySelector('[role=listbox]').hidden=false">Agent's settings</button>
          </details>
        </div>
        <input id="chosen" value="">
        <div role="listbox" hidden>
          <button role="option" onclick="document.getElementById('chosen').value='${choice.id}';document.getElementById('model-picker').textContent=this.textContent;this.parentElement.hidden=true">${choice.name}</button>
        </div>
      `)
        if (placement === "planner")
          await fillAppStart(
            page,
            "use the exact listed model",
            choice.agent,
            undefined,
            undefined,
            "feature",
            undefined,
            choice.id,
          )
        else
          await selectAppModel(
            page,
            page.getByRole("dialog", { name: "Start the build", exact: true }),
            label,
            choice.agent,
            choice.id,
          )
        expect(await page.locator("#chosen").inputValue()).toBe(choice.id)
        await browserExpect(page.getByRole("combobox", { name: label, exact: true })).toHaveText(
          choice.name,
        )
        expect(await page.getByRole("form", { name: "Add a model", exact: true }).count()).toBe(0)
      }
  } finally {
    await page.close()
  }
})

test("the model picker waits for its own controlled popup while the project popup closes", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  try {
    await page.setContent(
      `<div role="dialog" aria-label="Start the build"><button role="combobox" aria-label="Build: lead" aria-expanded="false" aria-controls="model-options" onclick="this.setAttribute('aria-expanded','true');setTimeout(()=>document.getElementById('model-options').hidden=false,100)">Agent's settings</button></div><div role="listbox" id="project-options"><button role="option">wordcount</button></div><div role="listbox" id="model-options" hidden><button role="option" onclick="document.querySelector('[role=combobox]').textContent='Auto';this.parentElement.hidden=true">Auto</button></div>`,
    )
    await selectAppModel(page, page.getByRole("dialog"), "Build: lead", "copilot", "auto")
    await browserExpect(page.getByRole("combobox")).toHaveText("Auto")
    await browserExpect(page.locator("#project-options")).toBeVisible()
  } finally {
    await page.close()
  }
})

test("a complete model list refuses an unavailable model without substituting another", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  try {
    await page.setContent(
      `<div role="dialog" aria-label="Start the build"><button role="combobox" aria-label="Build: lead" onclick="document.querySelector('[role=listbox]').hidden=false">Agent's settings</button></div><div role="listbox" hidden><button role="option">Auto</button></div>`,
    )
    await expect(
      selectAppModel(page, page.getByRole("dialog"), "Build: lead", "copilot", "missing-model"),
    ).rejects.toThrow("does not offer requested model missing-model")
    await browserExpect(page.getByRole("combobox")).toHaveText("Agent's settings")
  } finally {
    await page.close()
  }
})

test("an explicit model opens the folded planner picker even when the agent is already selected", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  try {
    await page.setContent(`
      <div data-testid="new-task">
        <textarea data-testid="new-task-field"></textarea>
        <label><input type="radio" value="app" checked>In the App</label>
        <button role="combobox" aria-label="New task: agent">Codex</button>
        <details class="q-launch-options-fold">
          <summary>Options</summary>
          <button id="model-picker" role="combobox" aria-label="New task: planner" onclick="document.querySelector('[role=listbox]').hidden=false">Agent's settings</button>
        </details>
      </div>
      <div role="listbox" hidden>
        <button role="option" onclick="this.parentElement.hidden=true;document.querySelector('form').hidden=false">Add a model…</button>
      </div>
      <form aria-label="Add a model" hidden onsubmit="event.preventDefault();document.getElementById('model-picker').textContent=this.elements.model.value;this.hidden=true">
        <label>Model id<input name="model"></label>
        <button type="submit">Add model</button>
      </form>
    `)
    await fillAppStart(
      page,
      "use the requested model",
      "codex",
      undefined,
      undefined,
      "feature",
      undefined,
      "openai/gpt-6.1-sol",
    )
    await browserExpect(page.getByRole("combobox", { name: "New task: planner" })).toHaveText(
      "openai/gpt-6.1-sol",
    )
    expect(await page.locator("details").getAttribute("open")).not.toBeNull()
    expect(await page.getByTestId("new-task-field").inputValue()).toBe("use the requested model")
  } finally {
    await page.close()
  }
})

test("problem-field readiness keeps its own bound when other controls have a short action timeout", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  page.setDefaultTimeout(250)
  try {
    await page.setContent(
      `<div data-testid="new-task"><textarea data-testid="new-task-field" disabled></textarea><label><input type="radio" value="app" checked>In the App</label><button role="tab" aria-selected="true">Codex</button></div>`,
    )
    const field = page.getByTestId("new-task-field")
    const pending = fillAppStart(page, "one requested task", "codex").then(
      () => null,
      (error: unknown) => error,
    )
    await expect(field.fill("short-deadline control", { timeout: 250 })).rejects.toThrow(
      "Timeout 250ms exceeded",
    )
    await field.evaluate((element) => {
      if (!(element instanceof HTMLTextAreaElement)) throw new Error("Missing problem field")
      element.disabled = false
    })
    expect(await pending).toBeNull()
    expect(await field.inputValue()).toBe("one requested task")
  } finally {
    await page.close()
  }
})

test("a same-task other document is opened at the exact Plan before header approval", async () => {
  const base = "http://127.0.0.1:49999"
  const task = "project~task"
  let url = `${base}/?token=PRIVATE#/task/${task}/02-implement.md`
  const navigated: string[] = []
  const page = {
    url: () => url,
    goto: async (next: string) => {
      navigated.push(next)
      url = next
      return null
    },
  }
  await openPlanForApproval(page, base, task)
  expect(navigated).toEqual([`${base}/?in=app#/task/${task}/01-plan.md`])
  await openPlanForApproval(page, base, task)
  expect(navigated).toHaveLength(1)
})

test("native typing uses the editable focused terminal field once its capability becomes ready", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  const operations: { phase: string; failed: boolean }[] = []
  try {
    await page.setContent(
      `<div data-run-active="true"><div data-terminal-surface tabindex="0" onclick="if(!this.firstElementChild.readOnly)this.firstElementChild.focus()"><textarea class="xterm-helper-textarea" readonly onkeydown="if(event.key==='Enter'){event.preventDefault();document.querySelector('output').textContent=String(Number(document.querySelector('output').textContent)+1)}"></textarea></div></div><button onclick="document.querySelector('textarea').readOnly=false">Complete replay</button><output>0</output>`,
    )
    const typing = nativeKeys(page, "one prompt\r", undefined, (operation) =>
      operations.push(operation),
    )
    await page.getByRole("button", { name: "Complete replay", exact: true }).click()
    await typing
    expect(await page.locator("textarea").inputValue()).toBe("one prompt")
    expect(
      await page.locator("textarea").evaluate((element) => document.activeElement === element),
    ).toBe(true)
    expect(await page.locator("output").textContent()).toBe("1")
    expect(operations.map((operation) => operation.phase)).toEqual([
      "open",
      "editable",
      "click",
      "focus",
      "dispatch",
      "complete",
    ])
    expect(JSON.stringify(operations)).not.toContain("one prompt")
  } finally {
    await page.close()
  }
})

test("a disconnected terminal that cannot focus receives no implementation input or resend", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  const operations: { phase: string; failed: boolean }[] = []
  try {
    await page.setContent(
      '<div data-run-active="true"><div data-terminal-surface tabindex="0"><textarea class="xterm-helper-textarea"></textarea></div></div>',
    )
    // Controlled disconnected focus boundary: the terminal field remains editable, but
    // the surface cannot transfer focus while its transport is unavailable.
    await expect(
      nativeKeys(page, "implement private-task\r", Date.now() + 250, (operation) =>
        operations.push(operation),
      ),
    ).rejects.toThrow("Timeout")
    expect(await page.locator("textarea").inputValue()).toBe("")
    expect(operations.at(-1)).toMatchObject({ failed: true })
    expect(operations.some((operation) => operation.phase === "dispatch")).toBe(false)
    expect(JSON.stringify(operations)).not.toContain("private-task")
    const state = await appEntryFailureContext(page, {
      connected: false,
      replayComplete: false,
      canType: false,
      controller: true,
    })
    expect(state.input).toEqual({ present: true, editable: true, focused: false })
    expect(state.transport).toMatchObject({ connected: false, canType: false })
    expect(JSON.stringify(state)).not.toContain("private-task")
  } finally {
    await page.close()
  }
})

test("failure context reads present state without waiting for absent controls or exposing input and tokens", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  try {
    await page.route("http://127.0.0.1:49999/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<div data-run-active="true"><div data-terminal-surface><textarea class="xterm-helper-textarea" readonly>PRIVATE_PROMPT</textarea></div></div><span data-testid="doc-path">01-plan.md</span>',
      }),
    )
    await page.goto("http://127.0.0.1:49999/?token=PRIVATE_TOKEN#/task/project~task/01-plan.md")
    const transport = {
      connected: true,
      canType: false,
      replayComplete: false,
    }
    const context = await appEntryFailureContext(page, transport)
    transport.connected = false
    expect(context).toMatchObject({
      route: "/#/task/project~task/01-plan.md",
      document: "01-plan.md",
      input: { present: true, editable: false, focused: false },
      approval: { visible: false, enabled: false },
      transport: { connected: true, canType: false, replayComplete: false },
    })
    expect(JSON.stringify(context)).not.toContain("PRIVATE_")
  } finally {
    await page.close()
  }
})

test("final approval diagnostics report the real final control and its hit target without changing a normal click", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  try {
    await page.setContent(
      `<button hidden>Approve Plan</button><button onclick="document.querySelector('output').textContent='approved'">Approve result</button><output>pending</output>`,
    )
    const before = await appEntryFailureContext(page)
    expect(before.approval).toMatchObject({
      visible: true,
      enabled: true,
      target: "final",
      hitTarget: { matches: true },
    })
    await page.evaluate(() => {
      const overlay = document.createElement("div")
      overlay.id = "cover"
      overlay.style.cssText = "position:fixed;inset:0;z-index:10"
      document.body.append(overlay)
    })
    expect((await appEntryFailureContext(page)).approval.hitTarget).toEqual({
      tag: "DIV",
      matches: false,
    })
    expect(await page.locator("output").textContent()).toBe("pending")
    await page.locator("#cover").evaluate((element) => element.remove())
    await page.getByRole("button", { name: "Approve result", exact: true }).click()
    expect(await page.locator("output").textContent()).toBe("approved")
    await page.getByRole("button", { name: "Approve result", exact: true }).evaluate((element) => {
      ;(element as HTMLButtonElement).disabled = true
    })
    expect((await appEntryFailureContext(page)).approval).toMatchObject({
      visible: true,
      enabled: false,
      target: "final",
    })
  } finally {
    await page.close()
  }
})

test("approval diagnostics capture bounded pointer and same-origin gate timing without private request data", async () => {
  const browser = await ownBrowser()
  const page = await browser.newPage()
  const proof: Pick<AppEntryProof, "approvalTrace"> = {}
  try {
    await observeAppEntryApprovals(page, "http://127.0.0.1:49999", proof, () => "final")
    await page.route("http://127.0.0.1:49999/**", (route) =>
      route.fulfill({
        contentType: route.request().url().includes("/gate") ? "application/json" : "text/html",
        body: route.request().url().includes("/gate")
          ? "{}"
          : `<button onclick="fetch('/api/tasks/project~task/gate?token=PRIVATE_QUERY',{method:'POST',headers:{Authorization:'Bearer PRIVATE_HEADER'},body:'PRIVATE_BODY'}).then(()=>document.querySelector('output').textContent=String(Number(document.querySelector('output').textContent)+1))">Approve result</button><output>0</output>`,
      }),
    )
    await page.route("http://127.0.0.1:49998/**", (route) =>
      route.fulfill({ contentType: "text/plain", body: "ignored" }),
    )
    await page.goto("http://127.0.0.1:49999/")
    await page.getByRole("button", { name: "Approve result", exact: true }).click()
    await browserExpect(page.locator("output")).toHaveText("1")
    await browserExpect
      .poll(() => proof.approvalTrace?.filter((entry) => !entry.path).map((entry) => entry.event))
      .toEqual(["pointerdown", "pointerup", "click"])
    await browserExpect
      .poll(() => proof.approvalTrace?.filter((entry) => entry.path).length)
      .toBe(2)
    expect(proof.approvalTrace?.at(-1)).toMatchObject({
      event: "response",
      target: "final",
      path: "/api/tasks/project~task/gate",
      status: 200,
    })
    expect(proof.approvalTrace?.every((entry) => Number.isFinite(entry.at))).toBe(true)
    const beforeOtherOrigin = proof.approvalTrace?.length
    await page.evaluate(async () => {
      await fetch("http://127.0.0.1:49998/api/tasks/other/gate", {
        method: "POST",
        mode: "no-cors",
      })
    })
    expect(proof.approvalTrace?.length).toBe(beforeOtherOrigin)
    for (let index = 0; index < 8; index++)
      await page.getByRole("button", { name: "Approve result", exact: true }).click()
    await browserExpect(page.locator("output")).toHaveText("9")
    expect(proof.approvalTrace).toHaveLength(24)
    expect(JSON.stringify(proof)).not.toMatch(/PRIVATE_|headers|Authorization|body|token=/)
    const boundary = appEntryBoundary({
      starts: [],
      approvals: [],
      cleanupErrors: [],
      ...proof,
    } as unknown as AppEntryProof)
    expect(boundary.approvalTrace).toEqual(proof.approvalTrace)
  } finally {
    await page.close()
  }
})

test("a failed approval click keeps its original error while its armed response waiter rejects safely", async () => {
  const response = Promise.withResolvers<number>()
  const original = new Error("original click failure")
  await expect(clickAppApproval(() => Promise.reject(original), response.promise)).rejects.toBe(
    original,
  )
  response.reject(new Error("later response timeout"))
  await new Promise<void>((resolve) => setImmediate(resolve))
})

test("an approval response rejection is handled while the click is pending and reported after click completion", async () => {
  const click = Promise.withResolvers<void>()
  const responseError = new Error("response unavailable")
  const outcome = clickAppApproval(() => click.promise, Promise.reject(responseError))
  await new Promise<void>((resolve) => setImmediate(resolve))
  click.resolve()
  await expect(outcome).rejects.toBe(responseError)
  expect(await clickAppApproval(async () => {}, Promise.resolve(200))).toBe(200)
})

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

test("final browser request correlation rejects stale identities, other origins, frames and choices", () => {
  const fixture = linkedFinalFixture()
  const expected = expectedFinalApproval(fixture.task, fixture.gate)
  const main = {} as ReturnType<Page["mainFrame"]>
  const page = { mainFrame: () => main }
  const valid = {
    url: "http://127.0.0.1:49999/api/tasks/owned~task/gate",
    method: "POST",
    frame: main,
    body: {
      decision: "approved",
      gateId: expected.gateId,
      revision: expected.revision,
      ship: "only",
    },
  }
  const matches = (value: typeof valid) =>
    matchesFinalApprovalRequest(
      {
        url: () => value.url,
        method: () => value.method,
        frame: () => value.frame,
        postDataJSON: () => value.body,
      } as import("@playwright/test").Request,
      page,
      "http://127.0.0.1:49999",
      expected,
    )
  expect(matches(valid)).toBe(true)
  for (const patch of [
    { url: "http://127.0.0.1:49998/api/tasks/owned~task/gate" },
    { url: "http://127.0.0.1:49999/api/tasks/other~task/gate" },
    { url: "http://127.0.0.1:49999/api/tasks/owned~task/question/answer" },
    { method: "GET" },
    { frame: {} as typeof main },
    { body: { ...valid.body, decision: "changes" } },
    { body: { ...valid.body, gateId: "old-gate" } },
    { body: { ...valid.body, revision: "old-revision" } },
    { body: { ...valid.body, ship: "pull-request" } },
  ])
    expect(matches({ ...valid, ...patch })).toBe(false)
  expect(
    matchesFinalApprovalRequest(
      {
        ...({} as import("@playwright/test").Request),
        url: () => "not a URL",
      },
      page,
      "http://127.0.0.1:49999",
      expected,
    ),
  ).toBe(false)
})
test("final browser outcome requires its exact owner, revision, successful receipt and durable Shipped state", () => {
  const fixture = linkedFinalFixture()
  const expected = { ...expectedFinalApproval(fixture.task, fixture.gate), startedAt: 20 }
  const receipt = {
    requestAt: 24,
    responseAt: 26,
    status: 200,
    ok: true,
    target: "final",
    decision: "approved",
  }
  const trace = (["pointerdown", "pointerup", "click"] as const).map((event, index) => ({
    at: 21 + index,
    event,
    target: "final" as const,
    trusted: true,
  }))
  const task = { ...fixture.task, stage: "shipped" }
  const gate: GateFile = {
    ...fixture.gate,
    decision: "approved",
    by: "cockpit",
    settled: true,
    decided: 25,
  }
  const valid = { receipt, task, gate }
  expect(assertFinalBrowserOutcome(expected, receipt, trace, task, gate)).toBe(23)
  const rejected = [
    { receipt: { status: 409 } },
    { receipt: { ok: false } },
    { receipt: { decision: "changes" } },
    { receipt: { target: "01-plan.md" } },
    { receipt: { responseAt: 22 } },
    { task: { id: "other~task" } },
    { task: { slug: "other" } },
    { task: { stage: "verify" } },
    { gate: { id: "another" } },
    { gate: { opened: 11 } },
    { gate: { revision: "stale" } },
    { gate: { target: "01-plan.md" } },
    { gate: { decision: "changes" } },
    { gate: { by: "chat" } },
    { gate: { by: "agent" } },
    { gate: { by: undefined } },
    { gate: { settled: false } },
    { gate: { decided: undefined } },
    { gate: { decided: 19 } },
  ]
  for (const patch of rejected) {
    const changed = {
      receipt: { ...valid.receipt, ...patch.receipt },
      task: { ...valid.task, ...patch.task },
      gate: { ...valid.gate, ...patch.gate },
    }
    expect(() =>
      assertFinalBrowserOutcome(
        expected,
        changed.receipt,
        trace,
        changed.task,
        changed.gate as GateFile,
      ),
    ).toThrow()
  }
  expect(() => assertFinalBrowserOutcome(expected, receipt, [], task, gate)).toThrow()
  expect(() =>
    assertFinalBrowserOutcome(
      expected,
      receipt,
      trace.map((entry) => ({ ...entry, trusted: false })),
      task,
      gate,
    ),
  ).toThrow()
  expect(() => expectedFinalApproval({ ...fixture.task, stage: "shipped" }, fixture.gate)).toThrow()
  expect(() =>
    expectedFinalApproval(fixture.task, { ...fixture.gate, revision: undefined }),
  ).toThrow()
  expect(() =>
    expectedFinalApproval({ ...fixture.task, gate: { ...fixture.task.gate, opened: undefined } }, {
      ...fixture.gate,
      opened: undefined,
    } as unknown as GateFile),
  ).toThrow()
})

test("producer diagnostics reject payload text and stop at 64 KiB", () => {
  const root = mkdtempSync(join(tmpdir(), "ql-entry-witness-"))
  const file = join(root, "producer.ndjson")
  try {
    const record = createPtyWitness(file)
    mkdirSync(`${file}.lock`)
    expect(record("stdin", { bytes: 1, enter: true })).toBe(false)
    expect(existsSync(file)).toBe(false)
    rmSync(`${file}.lock`, { recursive: true })
    expect(
      record("stdin", { bytes: 7, enter: true, prompt: "PRIVATE_PROMPT", cookie: "COOKIE" }),
    ).toBe(true)
    expect(
      record("cli-end", {
        verb: "next",
        phase: "implement",
        code: 0,
        childPid: 1234,
        stdout: "PRIVATE_FILE",
      }),
    ).toBe(true)
    expect(record("PRIVATE_EVENT", { phase: "PRIVATE_PHASE" })).toBe(false)
    const initial = readFileSync(file, "utf8")
    expect(initial).not.toMatch(/PRIVATE_|COOKIE/)
    expect(JSON.parse(initial.split("\n")[1] as string).childPid).toBe(1234)
    expect(JSON.parse(initial.split("\n")[0] as string)).toMatchObject({
      event: "stdin",
      bytes: 7,
      enter: true,
    })
    for (let n = 0; n < 3000; n++) record("cli-end", { verb: "next", phase: "implement", code: 0 })
    const size = statSync(file).size
    expect(size).toBeLessThanOrEqual(64 * 1024)
    expect(record("cli-end", { verb: "next", phase: "implement", code: 0 })).toBe(false)
    expect(statSync(file).size).toBe(size)
    expect(
      readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .every((line) => JSON.parse(line).event),
    ).toBe(true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("App runtime diagnostics exclude task contents and bound private log tails with credential redaction", () => {
  const root = mkdtempSync(join(tmpdir(), "ql-entry-runtime-"))
  const id = "11111111-1111-4111-8111-111111111111"
  const dir = join(root, "runs", id)
  mkdirSync(dir, { recursive: true })
  try {
    writeFileSync(
      join(dir, "run.json"),
      JSON.stringify({
        id,
        purpose: { kind: "new-task", request: "PRIVATE_PROMPT" },
        status: "failed",
        error: "PRIVATE_ERROR",
        firstPromptAt: "PRIVATE_TIMESTAMP",
        nativeSession: "PRIVATE_NATIVE_SESSION",
        lastPrompt: { sequence: 3 },
        settings: { token: "PRIVATE_TOKEN" },
      }),
    )
    writeFileSync(
      join(dir, "host.json"),
      JSON.stringify({
        status: "failed",
        exitCode: 137,
        tokenHash: "PRIVATE_HASH",
        socket: "PRIVATE_SOCKET",
      }),
    )
    const witness = appEntryRunWitness(root, Array(20).fill(id))
    expect(witness).toHaveLength(8)
    expect(witness[0]).toMatchObject({
      status: "failed",
      hostStatus: "failed",
      hostExitCode: 137,
      errorPresent: true,
      firstPromptPresent: true,
      nativeSessionPresent: true,
      promptSequence: 3,
    })
    expect(JSON.stringify(witness)).not.toContain("PRIVATE_")
    const tail = appEntryPrivateLogTail(
      `${"x".repeat(40000)}\nknown-secret token=PRIVATE_TOKEN Cookie: PRIVATE_COOKIE Authorization: Bearer PRIVATE_AUTH`,
      ["known-secret"],
    )
    expect(tail.length).toBeLessThanOrEqual(32 * 1024)
    expect(tail).not.toMatch(/known-secret|PRIVATE_/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("a failure boundary distinguishes a selected builder from admitted input and retains metadata", () => {
  const boundary = appEntryBoundary({
    starts: [],
    approvals: [],
    builder: "selected-only",
    implementationPrompt: "PRIVATE_PROMPT",
    input: { beforePrompt: 3, beforeStop: 4, promptAdmitted: false },
    producerWitness: { bytes: 80, events: [{ event: "stdin", bytes: 7, enter: true }] },
    readiness: {
      taskPresent: true,
      firstPromptPresent: true,
      nativeSessionPresent: true,
      taskBinding: "matching",
      terminalTextChars: 0,
      readableProofPresent: true,
      planPending: true,
    },
    cleanupErrors: [],
  } as unknown as AppEntryProof)
  expect(boundary.selectedBuilder).toBe("selected-only")
  expect(boundary.input?.promptAdmitted).toBe(false)
  expect(boundary.producerWitness?.events).toEqual([{ event: "stdin", bytes: 7, enter: true }])
  expect(boundary.readiness).toEqual({
    taskPresent: true,
    firstPromptPresent: true,
    nativeSessionPresent: true,
    taskBinding: "matching",
    terminalTextChars: 0,
    readableProofPresent: true,
    planPending: true,
  })
  expect(JSON.stringify(boundary)).not.toContain("PRIVATE_PROMPT")
})

test("the generated OpenCode fixture starts and persists its native session before terminal input", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-opencode-fixture-"))
  try {
    const binary = fakePtyAgent(root, "opencode")
    const child = Bun.spawn([binary, "--session", "fixture-session"], {
      cwd: root,
      env: { HOME: root, PATH: process.env.PATH ?? "" },
      stdin: Buffer.from("!exit 0\n"),
      stdout: "pipe",
      stderr: "pipe",
    })
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(stderr).toBe("")
    expect(code).toBe(0)
    expect(stdout).toContain("READY RUN:")
    const db = new Database(join(root, ".local", "share", "opencode", "opencode.db"), {
      readonly: true,
    })
    try {
      expect(db.query("SELECT id, directory FROM session_v2").all()).toEqual([
        { id: "fixture-session", directory: realpathSync(root) },
      ])
    } finally {
      db.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("a planning-only fixture never executes late build work after missing the planning stop", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-planning-only-"))
  try {
    for (const phase of ["implement", "verify", "final", "ship"]) {
      let calls = 0
      // A fresh session reads where the task is (`next`, read-only), then takes the step's text
      // (`brief`): that late reply is where a planning-only run stops, running nothing after it.
      const compass = {
        code: 0,
        stdout: "",
        stderr: "",
        json: {
          ok: true,
          task: "late-task",
          step: phase === "implement" ? "implement" : "verify",
          moves: [],
        },
      }
      const reply = {
        code: 0,
        stdout: "",
        stderr: "",
        json: { ok: true, task: "late-task", phase },
      }
      const fixture = {
        repo: root,
        run: async (args: string[]) => {
          calls++
          return args[0] === "next" ? compass : reply
        },
      } as unknown as Parameters<typeof runAgent>[0]
      const trace = await runAgent(fixture, "", { build: false })
      expect(trace.final).toBe(reply)
      expect(calls).toBe(2)
      expect(readdirSync(root)).toEqual([])
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("a Start refusal is reported while browser click completion is still pending", async () => {
  const click = Promise.withResolvers<void>()
  let failure: Error | undefined
  const outcome = clickAppStart(
    () => click.promise,
    Promise.resolve({ status: 409, error: "native unavailable" }),
  ).catch((error: Error) => {
    failure = error
  })
  try {
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(failure?.message).toContain("App Start refused: HTTP 409: native unavailable")
  } finally {
    click.reject(new Error("late browser teardown"))
    await outcome
  }
  expect(failure?.message).toContain("App Start refused: HTTP 409: native unavailable")
})

test("App failure diagnostics survive a browser that already closed", async () => {
  const page = {
    url: () => "http://127.0.0.1:12345/",
    locator: () => ({
      innerText: async () => {
        throw new Error("Page closed")
      },
    }),
    getByRole: () => ({
      allInnerTexts: async () => {
        throw new Error("Page closed")
      },
    }),
  } as unknown as Parameters<typeof appEntryFailureUi>[0]
  expect(await appEntryFailureUi(page)).toEqual({
    url: "http://127.0.0.1:12345/",
    text: "Browser text unavailable after the failure.",
    dialogs: [],
  })
})

// A false terminal claim must never count as New task -> native planner -> shipped.
test("App planner binding may be pending only inside startup and never accepts another task", () => {
  const startedAt = new Date(0).toISOString()
  const run = { purpose: { kind: "new-task" as const, request: "lines" }, startedAt }
  expect(appPlannerBound(run, "created", 59999, 120000)).toBe(false)
  expect(() => appPlannerBound(run, "created", 60000, 120000)).toThrow("bounded startup")
  expect(() => appPlannerBound(run, "created", 1000, 1000)).toThrow("bounded startup")
  expect(() => appPlannerBound({ ...run, task: "wrong" }, "created", 1, 120000)).toThrow(
    "not bound",
  )
  expect(appPlannerBound({ ...run, task: "created" }, "created", 1, 120000)).toBe(true)
})

test("a run without a first prompt at its bounded startup never reached its prompt hook", () => {
  const startedAt = new Date(0).toISOString()
  expect(() => assertPromptHook({ startedAt }, 1000, 1000)).toThrow("installed prompt hook")
  expect(() => assertPromptHook({ startedAt }, 60000, 120000)).toThrow("installed prompt hook")
  expect(() => assertPromptHook({ startedAt }, 999, 1000)).not.toThrow()
  expect(() => assertPromptHook({ startedAt }, 59999, 120000)).not.toThrow()
  expect(() =>
    assertPromptHook({ startedAt, firstPromptAt: "1970-01-01T00:00:00Z" }, 1e9, 1),
  ).not.toThrow()
  expect(() => assertPromptHook(null, 1e9, 1)).not.toThrow()
})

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

test("a linked final approval requires the same current task, gate, revision and native actor", () => {
  const valid = linkedFinalFixture()
  expect(linkedFinalApproval(valid.task, valid.detail, valid.gate, "codex")).toEqual({
    task: valid.task.id,
    question: valid.detail.question.id,
    title: "Approve the change?",
    number: 1,
    choice: 0,
    gateId: "final-round",
    opened: 10,
    revision: "verified-revision",
  })
  const changes: ((fixture: ReturnType<typeof linkedFinalFixture>) => void)[] = [
    ({ detail }) => {
      detail.id = "foreign~task"
    },
    ({ detail }) => {
      detail.slug = "other"
    },
    ({ task }) => {
      task.stage = "plan"
    },
    ({ detail }) => {
      detail.action = "implement"
    },
    ({ detail }) => {
      detail.gate.target = "01-plan.md"
    },
    ({ detail }) => {
      detail.gate.decision = "approved"
    },
    ({ detail }) => {
      detail.gate.locked = "Review is running"
    },
    ({ detail }) => {
      detail.gate.settled = true
    },
    ({ task }) => {
      task.gate.id = "earlier-round"
    },
    ({ gate }) => {
      gate.opened = 9
    },
    ({ gate }) => {
      gate.revision = undefined
    },
    ({ detail }) => {
      detail.question.gate = "01-plan.md"
    },
    ({ detail }) => {
      detail.question.gateId = undefined
    },
    ({ detail }) => {
      detail.question.gateId = "earlier-round"
    },
    ({ detail }) => {
      detail.question.item = "review:decision:1"
    },
    ({ detail }) => {
      detail.question.multi = true
    },
    ({ detail }) => {
      detail.question.agent = "opencode"
    },
    ({ detail }) => {
      detail.question.asked = 9
    },
    ({ detail }) => {
      detail.question.choices[0] = { label: "Approve", words: true }
    },
    ({ detail }) => {
      detail.question.choices[0] = { label: "Approve and open pull request" }
    },
    ({ detail }) => {
      detail.question.choices.push({ label: "Approve" })
    },
  ]
  for (const change of changes) {
    const fixture = linkedFinalFixture()
    change(fixture)
    expect(linkedFinalApproval(fixture.task, fixture.detail, fixture.gate, "codex")).toBeNull()
  }
  expect(linkedFinalApproval(valid.task, valid.detail, null, "codex")).toBeNull()
})

test("a final question receipt proves the exact App answer and unchanged approved gate", () => {
  const fixture = linkedFinalFixture()
  const linked = linkedFinalApproval(fixture.task, fixture.detail, fixture.gate, "codex")
  if (!linked) throw new Error("The pending final fixture must identify its linked approval")
  const approved = () => {
    const gate = { ...fixture.gate, decision: "approved" as const, by: "cockpit" }
    const task = { ...fixture.task, gate: { ...fixture.task.gate, ...gate } }
    const answered: AnsweredQuestion = {
      id: linked.question,
      question: linked.title,
      number: linked.number,
      choice: "Approve",
      via: "app",
      gate: "final",
      gateId: linked.gateId,
      at: 12,
    }
    return { gate, task, answered }
  }
  const valid = approved()
  assertLinkedFinalReceipt(linked, valid.answered, valid.task, valid.gate)
  const changes: ((receipt: ReturnType<typeof approved>) => void)[] = [
    ({ answered }) => {
      answered.id = "other-question"
    },
    ({ answered }) => {
      answered.gateId = "earlier-round"
    },
    ({ answered }) => {
      answered.choice = "Request changes"
    },
    ({ answered }) => {
      answered.via = "chat"
    },
    ({ task }) => {
      task.id = "foreign~task"
    },
    ({ task }) => {
      task.gate.opened = 9
    },
    ({ task }) => {
      task.gate.by = "chat"
    },
    ({ gate }) => {
      gate.id = "other-round"
    },
    ({ gate }) => {
      gate.revision = "new-revision"
    },
    ({ gate }) => {
      gate.opened = 9
    },
    ({ gate }) => {
      gate.by = "policy"
    },
  ]
  for (const change of changes) {
    const receipt = approved()
    change(receipt)
    expect(() =>
      assertLinkedFinalReceipt(linked, receipt.answered, receipt.task, receipt.gate),
    ).toThrow("matching App answer and gate revision")
  }
})

test("compiled App terminal padding and screen clicks keep the editable native field focused", async () => {
  const browser = await ownBrowser()
  const repo = await tmpRepo()
  repo.env.SHELL = "/bin/sh"
  const server = await startCockpit(repo)
  const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } })
  page.setDefaultTimeout(5000)
  let phase = "register"
  try {
    expect(
      (
        await server.api("/api/projects/folders", {
          method: "POST",
          body: JSON.stringify({ path: repo.repo, initialize: false }),
        })
      ).ok,
    ).toBe(true)
    const seeded = await repo.run(["task", "start", "Native pointer focus", "--type", "feature"])
    expect(seeded.json.ok).toBe(true)
    const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
    expect(tasks).toHaveLength(1)
    const task = tasks[0]
    if (!task) throw new Error("The pointer probe needs its isolated task")
    const paired = await repo.run(["app", "pair", "--no-open", "--json"])
    const api = await pairGateApi(String(paired.json.url), server.base)
    const config = (await (await api("/api/config")).json()).config
    expect(
      (
        await api("/api/config", {
          method: "PUT",
          body: JSON.stringify({ ...config, otherAgent: { program: "/bin/sh", args: ["-i"] } }),
        })
      ).ok,
    ).toBe(true)
    const started = await api("/api/agent-runs", {
      method: "POST",
      body: JSON.stringify({
        agent: "other",
        purpose: { kind: "task", task: task.id, phase: "planning" },
        works: "checkout",
        settings: { perm: "own" },
        idempotencyKey: "pointer-focus-task-agent",
      }),
    })
    expect(started.ok).toBe(true)
    await page.goto(
      await pairedUrl(
        `${server.base}/?token=${server.token}&in=app#/task/${encodeURIComponent(task.id)}`,
      ),
    )
    phase = "select task Terminal"
    await page.getByRole("tab", { name: "Terminal", exact: true }).click()
    phase = "readable terminal"
    const surface = page.locator('[data-run-active="true"] [data-terminal-surface]')
    const field = surface.locator("textarea.xterm-helper-textarea")
    await browserExpect
      .poll(() => surface.locator(".xterm-accessibility-tree").textContent())
      .toMatch(/\S/)
    await browserExpect(field).toBeEditable()
    phase = "pointer transitions"
    await page.evaluate(() => {
      const record: object[] = []
      ;(window as unknown as { pointerFocus: object[] }).pointerFocus = record
      for (const type of ["pointerdown", "mousedown", "click", "focusin", "focusout"])
        for (const capture of [true, false])
          document.addEventListener(
            type,
            (event) => {
              const surface = document.querySelector(
                '[data-run-active="true"] [data-terminal-surface]',
              )
              const field = surface?.querySelector("textarea.xterm-helper-textarea")
              if (!(event.target instanceof Element) || !surface?.contains(event.target)) return
              const mouse = event as MouseEvent
              const point = Number.isFinite(mouse.clientX)
                ? document.elementFromPoint(mouse.clientX, mouse.clientY)
                : null
              record.push({
                type,
                capture,
                at: performance.now(),
                targetIsSurface: event.target === surface,
                targetIsScreen: Boolean(event.target.closest(".xterm-screen")),
                pointIsSurface: point === surface,
                activeTag: document.activeElement?.tagName,
                focused: document.activeElement === field,
              })
              if (record.length > 32) record.shift()
            },
            capture,
          )
    })
    await surface.locator(".xterm-screen").click()
    const screenFocused = await field.evaluate((element) => document.activeElement === element)
    expect(
      await surface.evaluate((element) => {
        const box = element.getBoundingClientRect()
        return document.elementFromPoint(box.x + 8, box.y + 4) === element
      }),
    ).toBe(true)
    await surface.click({ position: { x: 8, y: 4 } })
    const paddingFocused = await field.evaluate((element) => document.activeElement === element)
    const events = await page.evaluate(
      () => (window as unknown as { pointerFocus: object[] }).pointerFocus,
    )
    const proof = { screenFocused, paddingFocused, events }
    console.error("Compiled terminal pointer focus", JSON.stringify(proof))
    if (process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE) {
      mkdirSync(process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE, { recursive: true })
      writeFileSync(
        join(process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE, "compiled-pointer-focus.json"),
        JSON.stringify(proof, null, 2),
      )
      await page.screenshot({
        path: join(process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE, "compiled-pointer-focus.png"),
      })
    }
    expect(screenFocused).toBe(true)
    expect(paddingFocused).toBe(true)
    const marker = "ql-padding-input-once"
    await page.keyboard.type(marker)
    await browserExpect
      .poll(() => surface.locator(".xterm-accessibility-tree").textContent())
      .toContain(marker)
    const echoed = await surface.locator(".xterm-accessibility-tree").textContent()
    expect(echoed?.split(marker)).toHaveLength(2)
    if (process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE)
      writeFileSync(
        join(process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE, "compiled-padding-input.json"),
        JSON.stringify({ markerEchoes: 1, enterSent: false }),
      )
  } catch (error) {
    console.error("Compiled terminal probe preparation", {
      phase,
      context: await appEntryFailureContext(page),
      ui: await appEntryFailureUi(page),
    })
    if (process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE)
      await page
        .screenshot({
          path: join(
            process.env.QUALITYLAYER_APP_ENTRY_TEST_EVIDENCE,
            "compiled-probe-preparation.png",
          ),
          timeout: 1000,
        })
        .catch(() => {})
    throw error
  } finally {
    for (const run of listRuns(repo.env.QUALITYLAYER_HOME as string))
      await native.stopGateRun(repo.env.QUALITYLAYER_HOME as string, run.id, server.api)
    await page.close()
    await server.kill()
    repo.cleanup()
  }
})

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
