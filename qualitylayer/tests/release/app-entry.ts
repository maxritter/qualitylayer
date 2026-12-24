import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { join, sep } from "node:path"
import {
  type Browser,
  expect as browserExpect,
  type Locator,
  type Page,
  type Request,
} from "@playwright/test"
import { AGENT_NAMES } from "../../src/core/agents/ids.ts"
import {
  builderModels,
  modelName,
  orchestratorModels,
  planModels,
  stepModels,
} from "../../src/core/agents/model-values.ts"
import type { Config } from "../../src/core/config-values.ts"
import { folderDoc } from "../../src/core/docs/names.ts"
import { type GateFile, readGate } from "../../src/core/gate/gate.ts"
import { acceptedStopSequence, acceptedTurnBoundary } from "../../src/core/run/bind.ts"
import type { RunRecord, StartRequest } from "../../src/core/run/contracts.ts"
import {
  AGENT_CAPABILITIES,
  bypassArgsIn,
  resolvePermission,
} from "../../src/core/run/launch-spec.ts"
import {
  FrameDecoder,
  VIEWER_STATE_BYTES,
  validateViewerState,
} from "../../src/core/run/protocol.ts"
import {
  identityState,
  listRuns,
  readHost,
  readLaunch,
  readRun,
  readToken,
  runDir,
} from "../../src/core/run/registry.ts"
import { readStopPage } from "../../src/core/stop/page.ts"
import type { AnsweredQuestion, Question } from "../../src/core/task/question.ts"
import { readSession } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { locate } from "../../src/server/api.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { openOptions } from "../helpers/launch-options.ts"
import { EvalDocuments, type EvidenceRun } from "./eval-documents.ts"
import { type CursorModelWitness, readCursorQualificationModel } from "./extra-native-profile.ts"
import { stageReport, type TaskEventRow } from "./gate-flow.ts"
import { NATIVE_APPROVAL_WAIT_MS, NativeApprovalObserver } from "./native-approval.ts"
import { QUALIFICATION_EFFORT } from "./native-profile.ts"
import type { AgentName } from "./run-agent.ts"

export function appEntryEffort(agent: AgentName): typeof QUALIFICATION_EFFORT | undefined {
  return AGENT_CAPABILITIES[agent].efforts.includes(QUALIFICATION_EFFORT)
    ? QUALIFICATION_EFFORT
    : undefined
}

/** The simulated reviewer reads the agent's handoff before clicking the product's available action. */
export async function approveWrittenReview(
  run: EvidenceRun,
  handedOff: (writtenAt: number) => boolean | Promise<boolean>,
  approve: (sha256: string) => Promise<boolean>,
): Promise<boolean> {
  try {
    new EvalDocuments().task(run)
  } catch {
    return false
  }
  const ctx = realCtx({ cwd: run.repo, env: { QUALITYLAYER_HOME: run.state } })
  const dir = join(run.repo, "docs/plans", run.slug)
  const page = await readStopPage(ctx, { dir }, "verify")
  if (page) return (await handedOff(Math.floor(page.drawnAt))) && approve(page.digest)
  // Older tasks hand over a plain document. A template or generated records alone are not a handoff.
  const path = join(dir, folderDoc("verify"))
  const markdown = await Bun.file(path)
    .text()
    .catch(() => "")
  const written = markdown
    .replace(/<!-- ql:([\w-]+) -->[\s\S]*?<!-- \/ql:\1 -->/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
  if (!written.split(/\r?\n/).some((line) => /^(?!#|`{3}|~{3})\S/.test(line.trim()))) return false
  const writtenAt = Math.floor(statSync(path).mtimeMs)
  if (!(await handedOff(writtenAt))) return false
  return approve(createHash("sha256").update(markdown).digest("hex"))
}

export function appEntryPermissionDefaults(
  config: Config,
  agent: AgentName,
  permission: "own" | "fewer" | "bypass" = "fewer",
  permissionMode?: string,
): Pick<Config, "perm" | "agents"> {
  return {
    perm: permission,
    agents:
      permissionMode === undefined
        ? config.agents
        : { ...config.agents, [agent]: { ...config.agents[agent], permMode: permissionMode } },
  }
}

export function assertAppPermissionRequest(
  settings: StartRequest["settings"],
  permission: "own" | "fewer" | "bypass",
  permissionMode: string,
) {
  if (
    (settings?.permMode !== undefined && settings.permMode !== permissionMode) ||
    (settings?.perm !== undefined && settings.perm !== "own" && settings.perm !== permission)
  )
    throw new Error(
      "App request did not preserve the intended native permission or deferred default",
    )
}

export function assertAppPermissionArgv(
  agent: RunRecord["agent"],
  permission: "own" | "fewer" | "bypass",
  permissionMode: string,
  argv: readonly string[],
) {
  const mode = resolvePermission(agent, permission, permissionMode).mode
  if (
    !mode ||
    mode.level !== permission ||
    (mode.level === "bypass") !== bypassArgsIn(agent, argv).length > 0 ||
    (mode.args.length > 0 &&
      !argv.some((_, at) => mode.args.every((word, offset) => argv[at + offset] === word)))
  )
    throw new Error("App native argv did not preserve its explicit requested permission mode")
}

type TaskRow = {
  id: string
  slug: string
  stage: string
  action: string | null
  gate?: {
    id?: string
    target?: string
    decision?: string
    locked?: string | null
    opened?: number
    settled?: boolean
    by?: string
  } | null
}
type StartReceipt = {
  request: StartRequest
  id?: string
  status: number
  error?: string
  at: number
}
type Approval = {
  target: "plan" | "final"
  status: number
  decision?: string
  endpoint?: string
  question?: string
  gateId?: string
  revision?: string
  by?: string
  dispatchedAt?: number
  requestAt?: number
  responseAt?: number
}
type ApprovalTrace = {
  at: number
  event: "pointerdown" | "pointerup" | "click" | "request" | "response"
  target: "plan" | "final" | "unknown"
  path?: string
  status?: number
  trusted?: boolean
}

/** Diagnostic metadata only: it neither waits for nor changes an approval. */
export async function observeAppEntryApprovals(
  page: Pick<Page, "on" | "addInitScript">,
  base: string,
  proof: Pick<AppEntryProof, "approvalTrace">,
  target: () => "plan" | "final" | undefined,
) {
  const origin = new URL(base).origin
  const record = (entry: ApprovalTrace) => {
    proof.approvalTrace ??= []
    const entries = proof.approvalTrace
    entries.push(entry)
    if (entries.length > 24) entries.shift()
  }
  const gatePath = (url: string) => {
    const parsed = new URL(url)
    return parsed.origin === origin && /^\/api\/tasks\/[^/]+\/gate$/.test(parsed.pathname)
      ? parsed.pathname.slice(0, 512)
      : null
  }
  page.on("console", (message) => {
    const prefix = "qualitylayer-approval-input:"
    if (!message.text().startsWith(prefix)) return
    try {
      const entry = JSON.parse(message.text().slice(prefix.length))
      if (
        Number.isFinite(entry.at) &&
        ["pointerdown", "pointerup", "click"].includes(entry.event) &&
        ["plan", "final"].includes(entry.target)
      )
        record({
          at: entry.at,
          event: entry.event,
          target: entry.target,
          trusted: entry.trusted === true,
        })
    } catch {}
  })
  page.on("request", (request) => {
    const path = gatePath(request.url())
    if (path && request.method() === "POST")
      record({ at: Date.now(), event: "request", target: target() ?? "unknown", path })
  })
  page.on("response", (response) => {
    const path = gatePath(response.url())
    if (path && response.request().method() === "POST")
      record({
        at: Date.now(),
        event: "response",
        target: target() ?? "unknown",
        path,
        status: response.status(),
      })
  })
  await page.addInitScript(() => {
    for (const event of ["pointerdown", "pointerup", "click"] as const)
      document.addEventListener(
        event,
        (input) => {
          try {
            if (window !== window.top || !(input.target instanceof Element)) return
            const button = input.target.closest("button")
            const text = button?.textContent?.trim()
            const target =
              text === "Approve Plan" ||
              text === "Approve and build here" ||
              text === "Approve & start" ||
              (text === "Approve" &&
                button?.closest('[role="dialog"]')?.getAttribute("aria-label") ===
                  "Start the build")
                ? "plan"
                : text === "Approve" || text === "Approve and create PR"
                  ? "final"
                  : null
            if (target)
              console.debug(
                `qualitylayer-approval-input:${JSON.stringify({ at: Date.now(), event, target, trusted: input.isTrusted })}`,
              )
          } catch {}
        },
        { capture: true },
      )
  })
}

/** An armed response wait must not replace a failed browser click with an unhandled rejection. */
export async function clickAppApproval<T>(
  click: () => Promise<unknown>,
  response: Promise<T>,
): Promise<T> {
  const observed = response.then(
    (value) => ({ value }),
    (error) => ({ error }),
  )
  await click()
  const result = await observed
  if ("error" in result) throw result.error
  return result.value
}

type ExpectedFinal = {
  task: string
  slug: string
  gateId: string
  opened: number
  revision: string
  startedAt: number
}
type FinalBrowserReceipt = {
  requestAt: number
  responseAt: number
  status: number
  ok: boolean
  target?: unknown
  decision?: unknown
}

export function matchesFinalApprovalRequest(
  candidate: Request,
  page: Pick<Page, "mainFrame">,
  base: string,
  expected: ExpectedFinal,
): boolean {
  try {
    const url = new URL(candidate.url())
    if (
      candidate.method() !== "POST" ||
      candidate.frame() !== page.mainFrame() ||
      url.origin !== new URL(base).origin ||
      url.pathname !== `/api/tasks/${encodeURIComponent(expected.task)}/gate`
    )
      return false
    const body = candidate.postDataJSON()
    return (
      body?.decision === "approved" &&
      body.gateId === expected.gateId &&
      body.revision === expected.revision &&
      body.ship === "only"
    )
  } catch {
    return false
  }
}

export function expectedFinalApproval(task: TaskRow, gate: GateFile | null): ExpectedFinal {
  if (
    task.stage !== "verify" ||
    task.action !== "final" ||
    task.gate?.id !== gate?.id ||
    task.gate?.opened !== gate?.opened ||
    task.gate?.decision !== "pending" ||
    task.gate?.target !== "final" ||
    task.gate?.settled === true ||
    task.gate?.locked ||
    !gate?.id ||
    !gate.revision ||
    !Number.isFinite(gate.opened) ||
    gate.target !== "final" ||
    gate.decision !== "pending" ||
    gate.settled === true
  )
    throw new Error("Final approval must start on the exact owned pending gate")
  return {
    task: task.id,
    slug: task.slug,
    gateId: gate.id,
    opened: gate.opened,
    revision: gate.revision,
    startedAt: Date.now(),
  }
}

function finalBrowserDispatch(
  expected: ExpectedFinal,
  receipt: FinalBrowserReceipt,
  trace: ApprovalTrace[],
): number {
  const dispatch = trace.filter(
    (entry) =>
      entry.target === "final" &&
      entry.trusted === true &&
      entry.at >= expected.startedAt &&
      entry.at <= receipt.requestAt &&
      ["pointerdown", "pointerup", "click"].includes(entry.event),
  )
  if (dispatch.map((entry) => entry.event).join(",") !== "pointerdown,pointerup,click")
    throw new Error("Final approval lacks its single trusted browser dispatch")
  if (
    receipt.status !== 200 ||
    receipt.ok !== true ||
    receipt.target !== "final" ||
    receipt.decision !== "approved" ||
    receipt.responseAt < receipt.requestAt
  )
    throw new Error("Final approval lacks its successful exact browser response")
  return dispatch[2]?.at as number
}

export function assertFinalBrowserOutcome(
  expected: ExpectedFinal,
  receipt: FinalBrowserReceipt,
  trace: ApprovalTrace[],
  task: TaskRow,
  gate: GateFile | null,
): number {
  const dispatchedAt = finalBrowserDispatch(expected, receipt, trace)
  if (
    task.id !== expected.task ||
    task.slug !== expected.slug ||
    task.stage !== "shipped" ||
    gate?.id !== expected.gateId ||
    gate.opened !== expected.opened ||
    gate.revision !== expected.revision ||
    gate.target !== "final" ||
    gate.decision !== "approved" ||
    gate.by !== "cockpit" ||
    gate.settled !== true ||
    !Number.isFinite(gate.decided) ||
    (gate.decided ?? 0) < expected.startedAt
  )
    throw new Error("Final browser approval lacks its matching settled owner gate and Shipped task")
  return dispatchedAt
}

/** Observe one browser action through the existing journey deadline, independently of click's SDK. */
export async function approveFinalInBrowser(options: {
  page: Page
  base: string
  expected: ExpectedFinal
  deadline: number
  trace: () => ApprovalTrace[]
  click: () => Promise<unknown>
  outcome: () => Promise<{ task: TaskRow; gate: GateFile | null }>
  issue: (error: string) => void
}): Promise<Approval> {
  const { page, expected } = options
  const path = `/api/tasks/${encodeURIComponent(expected.task)}/gate`
  let request: Request | undefined
  let requestAt = 0
  let requests = 0
  const collect = (candidate: Request) => {
    if (!matchesFinalApprovalRequest(candidate, page, options.base, expected)) return
    requests++
    request ??= candidate
    requestAt ||= Date.now()
  }
  page.on("request", collect)
  let finish!: (receipt: FinalBrowserReceipt | null) => void
  const observed = new Promise<FinalBrowserReceipt | null>((resolve) => {
    finish = resolve
  })
  const timer = setTimeout(() => finish(null), Math.max(0, options.deadline - Date.now()))
  const response = async (reply: import("@playwright/test").Response) => {
    if (reply.request() !== request) return
    try {
      const body = await reply.json()
      finish({
        requestAt,
        responseAt: Date.now(),
        status: reply.status(),
        ok: body?.ok === true,
        target: typeof body?.target === "string" ? body.target : undefined,
        decision: typeof body?.decision === "string" ? body.decision : undefined,
      })
    } catch {
      finish(null)
    }
  }
  page.on("response", response)
  let clickError: unknown
  try {
    if (Date.now() >= options.deadline) throw new Error("Final approval journey deadline expired")
    try {
      await options.click()
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "TimeoutError") throw error
      clickError = error
      options.issue(String(error).split("\n")[0]?.slice(0, 512) ?? "Approval click timed out")
    }
    try {
      const receipt = await observed
      if (!receipt || requests !== 1 || Date.now() > options.deadline)
        throw new Error("Final approval has no unique browser receipt within its journey")
      finalBrowserDispatch(expected, receipt, options.trace())
      const after = await options.outcome()
      if (Date.now() > options.deadline) throw new Error("Final approval journey deadline expired")
      const dispatchedAt = assertFinalBrowserOutcome(
        expected,
        receipt,
        options.trace(),
        after.task,
        after.gate,
      )
      return {
        target: "final",
        status: receipt.status,
        decision: "approved",
        endpoint: path,
        gateId: expected.gateId,
        revision: expected.revision,
        by: "cockpit",
        dispatchedAt,
        requestAt: receipt.requestAt,
        responseAt: receipt.responseAt,
      }
    } catch (error) {
      throw clickError ?? error
    }
  } finally {
    clearTimeout(timer)
    page.off("request", collect)
    page.off("response", response)
  }
}
type ApprovalTask = TaskRow & { question?: Question | null }
type LinkedFinal = {
  task: string
  question: string
  title: string
  number: number
  choice: number
  gateId: string
  opened: number
  revision: string
}

export function linkedFinalApproval(
  task: TaskRow,
  detail: ApprovalTask,
  gate: GateFile | null,
  agent: AgentName,
): LinkedFinal | null {
  const question = detail.question
  if (
    task.id !== detail.id ||
    task.slug !== detail.slug ||
    [task, detail].some(
      (row) =>
        row.stage !== "verify" ||
        row.action !== "final" ||
        row.gate?.target !== "final" ||
        row.gate.decision !== "pending" ||
        row.gate.settled === true ||
        !!row.gate.locked,
    ) ||
    !gate?.id ||
    !gate.revision ||
    gate.target !== "final" ||
    gate.decision !== "pending" ||
    gate.settled === true ||
    [task.gate, detail.gate].some(
      (current) => current?.id !== gate.id || current?.opened !== gate.opened,
    ) ||
    !question?.id ||
    question.gate !== "final" ||
    question.gateId !== gate.id ||
    question.item !== undefined ||
    question.multi === true ||
    question.agent !== agent ||
    !Number.isFinite(question.asked) ||
    question.asked < gate.opened ||
    !Number.isSafeInteger(question.number) ||
    question.number < 1 ||
    !question.question.trim()
  )
    return null
  const choices = question.choices.flatMap((entry, index) =>
    entry.label === "Approve" && !entry.words ? [index] : [],
  )
  const choice = choices[0]
  if (choices.length !== 1 || choice === undefined) return null
  return {
    task: task.id,
    question: question.id,
    title: question.question,
    number: question.number,
    choice,
    gateId: gate.id,
    opened: gate.opened,
    revision: gate.revision,
  }
}

export function assertLinkedFinalReceipt(
  expected: LinkedFinal,
  answered: AnsweredQuestion | undefined,
  task: TaskRow,
  gate: GateFile | null,
): void {
  if (
    answered?.id !== expected.question ||
    answered.gate !== "final" ||
    answered.gateId !== expected.gateId ||
    answered.choice !== "Approve" ||
    answered.via !== "app" ||
    task.id !== expected.task ||
    task.gate?.id !== expected.gateId ||
    task.gate.target !== "final" ||
    task.gate.opened !== expected.opened ||
    task.gate.decision !== "approved" ||
    task.gate.by !== "cockpit" ||
    gate?.id !== expected.gateId ||
    gate.opened !== expected.opened ||
    gate.revision !== expected.revision ||
    gate.target !== "final" ||
    gate.decision !== "approved" ||
    gate.by !== "cockpit"
  )
    throw new Error("Linked final approval lacks its matching App answer and gate revision")
}
type RunProof = {
  promotedTask?: string
  id: string
  agent: RunRecord["agent"]
  generation?: number
  startedAt?: string
  cwd?: string
  settings?: RunRecord["settings"]
  nativeSelectedModel?: CursorModelWitness
  acceptedNativeTurn?: boolean
  nativeSession?: string
  firstPromptAt?: string
  lastPrompt?: RunRecord["lastPrompt"]
  host?: RunRecord["host"]
  binary?: RunRecord["binary"]
  argv: string[]
  rendered: { text: string; width: number; height: number; font: string }
  readable?: { text: string; width: number; height: number; font: string; at: number }
  cleanup?: RunRecord["cleanup"]
}
type InputOperation = {
  at: number
  phase: "open" | "editable" | "click" | "focus" | "dispatch" | "complete"
  failed: boolean
  state: {
    fieldPresent: boolean
    editable: boolean
    focused: boolean
    activeTag: string
    openDialogs: number
    width: number
    height: number
  } | null
}
export type AppEntryProof = {
  ok: boolean
  agent: AgentName
  buildSession: "existing" | "fresh"
  starts: StartReceipt[]
  approvals: Approval[]
  runs: RunProof[]
  planner?: string
  builder?: string
  input?: {
    beforePrompt?: number
    beforeStop?: number
    keysDispatchedAt?: number
    observedPrompt?: number
    observedStop?: number
    promptAdmitted: boolean
  }
  producerWitness?: { bytes: number; events: Record<string, unknown>[]; unavailable?: boolean }
  afterShipped?: AfterShippedProof
  startupDialogs?: { run: string; dialog: string; at: number }[]
  pictureIssues?: { label: string; error: string }[]
  terminalIssues?: { label: string; error: string }[]
  runtimeWitness?: ReturnType<typeof appEntryRunWitness>
  readiness?: {
    taskPresent: boolean
    firstPromptPresent: boolean
    nativeSessionPresent: boolean
    taskBinding: "missing" | "matching" | "different"
    terminalTextChars: number
    readableProofPresent: boolean
    planPending: boolean
  }
  socketWitness?: {
    dropped: number
    events: { at: number; run: string; socket: number; event: string; canType?: boolean }[]
  }
  implementationPrompt?: string
  plannerSession?: string
  plannerPrompt?: RunRecord["lastPrompt"]
  stages?: ReturnType<typeof stageReport>
  error?: string
  failedAt?: number
  lastTask?: Pick<TaskRow, "stage" | "action"> | null
  cleanupErrors: string[]
  inputOperations?: InputOperation[]
  approvalTrace?: ApprovalTrace[]
  approvalIssues?: { target: "final"; at: number; error: string }[]
  reviewHandoff?: { at: number; sha256: string; signal: "waiting" | "accepted-stop" }
  failureUi?: { url: string; text: string; dialogs: string[] }
  failureContext?: {
    capturedAt: number
    route: string
    document: string | null
    input: { present: boolean; editable: boolean; focused: boolean }
    approval: {
      visible: boolean
      enabled: boolean
      target?: "plan" | "final" | null
      hitTarget?: { tag: string | null; matches: boolean }
    }
    transport?: {
      connected: boolean
      replayComplete: boolean
      canType?: boolean
      controller?: boolean
    }
  }
  handoff?: {
    task: TaskRow
    existingEnabled: boolean
    freshEnabled: boolean
    startEnabled?: boolean
    selected: "existing" | "fresh"
    inPlace?: Pick<RunProof, "id" | "generation" | "host" | "cwd" | "settings" | "nativeSession">
    plannerStopped?: { id: string; generation: number; nativeSession: string; at: number }
  }
}

export async function appEntryFailureUi(page: Pick<Page, "url" | "locator" | "getByRole">) {
  return {
    url: page.url(),
    text: (
      await page
        .locator("body")
        .innerText({ timeout: 1000 })
        .catch(() => "Browser text unavailable after the failure.")
    ).slice(-6000),
    dialogs: await page
      .getByRole("dialog")
      .allInnerTexts()
      .catch(() => []),
  }
}

export async function appEntryFailureContext(
  page: Pick<Page, "url" | "evaluate">,
  transport?: NonNullable<AppEntryProof["failureContext"]>["transport"],
): Promise<NonNullable<AppEntryProof["failureContext"]>> {
  const capturedAt = Date.now()
  const capturedTransport = transport === undefined ? undefined : { ...transport }
  const route = new URL(page.url())
  const state = await page
    .evaluate(() => {
      const input = document.querySelector(
        '[data-run-active="true"] [data-terminal-surface] textarea.xterm-helper-textarea',
      )
      const approvals = Array.from(document.querySelectorAll("button")).filter((button) =>
        ["Approve Plan", "Approve and build here", "Approve & start", "Approve"].includes(
          button.textContent?.trim() ?? "",
        ),
      )
      const visible = (button: HTMLButtonElement) =>
        button.getClientRects().length > 0 && getComputedStyle(button).visibility !== "hidden"
      const approval = approvals.find(visible) ?? approvals[0]
      const rect = approval?.getBoundingClientRect()
      const hit =
        rect && approval && visible(approval)
          ? document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          : null
      return {
        document:
          document.querySelector('[data-testid="doc-path"]')?.textContent?.slice(0, 256) ?? null,
        input: {
          present: input instanceof HTMLTextAreaElement,
          editable: input instanceof HTMLTextAreaElement && !input.readOnly && !input.disabled,
          focused: input !== null && document.activeElement === input,
        },
        approval: {
          visible: approval !== undefined && visible(approval),
          enabled: approval !== undefined && !approval.matches(":disabled"),
          target: approval
            ? approval.textContent?.trim() !== "Approve" ||
              approval.closest('[role="dialog"]')?.getAttribute("aria-label") === "Start the build"
              ? ("plan" as const)
              : ("final" as const)
            : null,
          ...(rect
            ? {
                hitTarget: {
                  tag: hit?.tagName ?? null,
                  matches: hit?.closest("button") === approval,
                },
              }
            : {}),
        },
      }
    })
    .catch(() => ({
      document: null,
      input: { present: false, editable: false, focused: false },
      approval: { visible: false, enabled: false },
    }))
  return {
    capturedAt,
    route: `${route.pathname}${route.hash}`.slice(0, 512),
    ...state,
    transport: capturedTransport,
  }
}

export async function clickAppStart(
  click: () => Promise<unknown>,
  receipt: Promise<Pick<StartReceipt, "id" | "status" | "error">>,
) {
  await Promise.all([
    Promise.resolve().then(click),
    receipt.then((entry) => {
      if (![200, 201].includes(entry.status) || !entry.id)
        throw new Error(`App Start refused: HTTP ${entry.status}: ${entry.error ?? "no run id"}`)
    }),
  ])
}

/** A fresh App opens on Home with no tour: the tour starts only from "Show me around". */
export async function expectNoFreshAppTour(page: Page): Promise<void> {
  await page.getByTestId("new-task-button").waitFor({ state: "visible", timeout: 10_000 })
  const shown = await page.getByTestId("tour").count()
  if (shown) throw new Error("A fresh App started the tour on its own")
}

export async function openUnboundAppRun(page: Page, title: string): Promise<void> {
  const row = page.getByTestId("managed-run-item").filter({
    has: page.getByText(title, { exact: true }),
  })
  await browserExpect(row).toHaveCount(1)
  await row.click()
  const unfold = page.getByRole("button", { name: /^Open the window/ })
  if (await unfold.isVisible()) await unfold.click()
  await page.locator('[data-run-active="true"] [data-terminal-surface]').waitFor({
    state: "visible",
  })
}

/** Diagnostic pictures do not replace, or prevent, the native and browser behavior receipts. */
export async function appEntryPicture(
  page: Pick<Page, "screenshot">,
  path: string,
  timeoutMs = 1000,
): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      page.screenshot({ path, fullPage: false, animations: "disabled", timeout: timeoutMs }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error("Optional capture deadline exceeded")
          error.name = "CaptureDeadline"
          reject(error)
        }, timeoutMs)
      }),
    ])
    return null
  } catch (cause) {
    return cause instanceof Error ? cause.name : "Capture failed"
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Observing a terminal must not unfold it or change the approval button's layout. */
export async function appEntryTerminal(page: Pick<Page, "locator">) {
  try {
    const rendered = await page
      .locator('[data-run-active="true"] [data-terminal-surface]')
      .evaluate(
        (element) => ({
          text: Array.from(element.querySelectorAll(".xterm-accessibility-tree > *"))
            .map((row) => row.textContent ?? "")
            .join("\n"),
          width: element.getBoundingClientRect().width,
          height: element.getBoundingClientRect().height,
          font: getComputedStyle(element.querySelector(".xterm") ?? element).fontFamily,
        }),
        undefined,
        { timeout: 1000 },
      )
    return { rendered }
  } catch (cause) {
    return { error: cause instanceof Error ? cause.name : "Observation failed" }
  }
}

type Options = {
  native: Pick<
    typeof import("./run-agent.ts"),
    "nativeLoginProblem" | "nativeSetupInput" | "stopGateRun" | "trustDialogInput"
  > &
    Partial<Pick<typeof import("./run-agent.ts"), "nativeConfiguredStartupInput">>
  agent: AppEntryProof["agent"]
  buildSession: AppEntryProof["buildSession"]
  problem: string
  taskKind?: "feature" | "bugfix"
  model?: string
  repo: string
  home: string
  base: string
  token: string
  out: string
  deadline: number
  planReadMs?: number
  permission?: "own" | "fewer" | "bypass"
  permissionMode?: string
  nativeStartup?: import("./run-agent.ts").NativeStartupFixture
  api: (path: string, init?: RequestInit) => Promise<Response>
  aborted?: () => boolean
  log?: (message: string) => void
  browser?: Browser
  captureStart?: boolean
  producerWitness?: () => NonNullable<AppEntryProof["producerWitness"]>
  afterShipped?: (context: AfterShippedContext) => Promise<AfterShippedProof>
}

export type AfterShippedProof = {
  ok: boolean
  checks: { name: string; ok: boolean; detail: string }[]
}
export type AfterShippedContext = {
  page: Page
  task: { id: string; slug: string; stage: string }
  run: RunRecord
  repo: string
  home: string
  base: string
  out: string
  deadline: number
  api: Options["api"]
}

export function appEntryBoundary(proof: AppEntryProof) {
  return {
    task: proof.lastTask,
    starts: proof.starts.map(({ id, status }) => ({ id, status })),
    approvals: proof.approvals,
    planner: proof.planner,
    selectedBuilder: proof.builder,
    input: proof.input,
    failedAt: proof.failedAt,
    inputOperations: proof.inputOperations,
    approvalTrace: proof.approvalTrace,
    approvalIssues: proof.approvalIssues,
    producerWitness: proof.producerWitness,
    runtimeWitness: proof.runtimeWitness,
    readiness: proof.readiness,
    socketWitness: proof.socketWitness,
    failureContext: proof.failureContext,
    cleanupErrors: proof.cleanupErrors,
  }
}

export function appEntryRunWitness(home: string, ids: Iterable<string>) {
  return Array.from(ids)
    .slice(0, 8)
    .map((id) => {
      const run = readRun(home, id)
      const host = readHost(home, id)
      return {
        id,
        status: run?.status,
        hostStatus: host?.status,
        hostExitCode: host?.exitCode,
        hostPid: run?.host?.pid,
        hostIdentity: run?.host ? identityState(run.host) : undefined,
        leadPid: run?.lead?.pid,
        leadIdentity: run?.lead ? identityState(run.lead) : undefined,
        errorPresent: Boolean(run?.error),
        firstPromptPresent: Boolean(run?.firstPromptAt),
        nativeSessionPresent: Boolean(run?.nativeSession),
        promptSequence: run?.lastPrompt?.sequence,
        eventSequence: run?.eventSequence,
        cleanupComplete: run?.cleanup?.complete,
      }
    })
}

/** Private fixture stderr only; raw values never enter the public boundary summary. */
export function appEntryPrivateLogTail(text: string, secrets: string[]) {
  let tail = text.slice(-32 * 1024)
  for (const secret of secrets) if (secret) tail = tail.replaceAll(secret, "[redacted]")
  return tail
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(
      /((?:token|cookie|authorization|api[_-]?key|password)["']?\s*[:=]\s*)[^\s,;]+/gi,
      "$1[redacted]",
    )
}

type ContinuationRun = Pick<
  RunProof,
  "nativeSession" | "settings" | "cwd" | "nativeSelectedModel" | "acceptedNativeTurn" | "argv"
>

function cursorModelArgs(argv: readonly string[]): string[] {
  const flag = AGENT_CAPABILITIES.cursor.modelFlag
  if (!flag) return []
  return argv.flatMap((arg, index) => {
    if (arg === flag) return [argv[index + 1] ?? ""]
    if (arg.startsWith(`${flag}=`)) return [arg.slice(flag.length + 1)]
    return []
  })
}

function inheritsCursorModel(
  request: StartRequest,
  planner: ContinuationRun,
  model: string | undefined,
): boolean {
  const args = cursorModelArgs(planner.argv)
  return (
    request.agent === "cursor" &&
    request.settings?.model === undefined &&
    Boolean(request.resumeNative) &&
    request.resumeNative === planner.nativeSession &&
    planner.acceptedNativeTurn === true &&
    model !== undefined &&
    planner.settings?.model === model &&
    planner.nativeSelectedModel?.requested === model &&
    /^[0-9a-f]{64}$/.test(planner.nativeSelectedModel.selectionSha256) &&
    args.length === 1 &&
    args[0] === model
  )
}

export function assertFreshAppBuildSettings(
  settings: StartRequest["settings"],
  model: string | undefined,
  effort: string | undefined,
): void {
  if (model && settings?.model !== model)
    throw new Error("Build request did not preserve the explicit requested model")
  if (effort && settings?.effort !== effort)
    throw new Error("Build request did not preserve the requested effort")
}

/** A managed restart can retain a native conversation; its launch and resolved settings must prove it. */
export function assertAppBuildContinuation(
  selection: AppEntryProof["buildSession"],
  planner: ContinuationRun,
  builder: ContinuationRun,
  request: StartRequest,
): void {
  if (!planner.nativeSession || !builder.nativeSession)
    throw new Error("Build continuation lacks its native session identities")
  if (selection === "fresh") {
    if (request.resumeNative || planner.nativeSession === builder.nativeSession)
      throw new Error("The fresh build reused the planning native session")
    return
  }
  if (
    request.resumeNative !== planner.nativeSession ||
    builder.nativeSession !== planner.nativeSession
  )
    throw new Error("The existing build did not resume the planning native session")
  if (!planner.cwd || builder.cwd !== planner.cwd || request.cwd !== planner.cwd)
    throw new Error("The existing build changed the planning checkout")
  if (!planner.settings || !builder.settings)
    throw new Error("The existing build lacks its resolved native settings")
  for (const key of ["model", "effort", "perm", "permMode"] as const) {
    const value = planner.settings[key]
    if (
      key === "model" &&
      inheritsCursorModel(request, planner, planner.settings.model) &&
      (builder.settings.model === "" || builder.settings.model === value) &&
      cursorModelArgs(builder.argv).length === 0 &&
      builder.nativeSelectedModel?.requested === value &&
      builder.nativeSelectedModel?.selectionSha256 === planner.nativeSelectedModel?.selectionSha256
    )
      continue
    if (builder.settings[key] !== value || request.settings?.[key] !== value)
      throw new Error(`The existing build changed the planning ${key}`)
  }
}

/** Continuing a live planner has one Start. Prove the same host and a real build after approval. */
function assertInPlaceBuild(proof: AppEntryProof, run: RunProof) {
  const prior = proof.handoff?.inPlace
  const approval = proof.approvals.find((entry) => entry.target === "plan")
  if (
    !prior?.host ||
    !prior.generation ||
    !prior.nativeSession ||
    !prior.cwd ||
    proof.handoff?.selected !== "existing" ||
    proof.handoff.plannerStopped ||
    prior.id !== run.id ||
    prior.generation !== run.generation ||
    prior.host.pid !== run.host?.pid ||
    prior.host.processStart !== run.host.processStart ||
    prior.host.pidDomain !== run.host.pidDomain ||
    prior.host.nativeStart !== run.host.nativeStart ||
    prior.nativeSession !== run.nativeSession ||
    prior.cwd !== run.cwd ||
    !run.promotedTask ||
    run.promotedTask !== proof.handoff.task.id
  )
    throw new Error("The in-place builder lost its task, host or native planner")
  if (!prior.settings || !run.settings) throw new Error("Missing in-place run settings")
  for (const key of ["model", "effort", "perm", "permMode"] as const) {
    if (prior.settings[key] !== run.settings[key])
      throw new Error(`The in-place build changed ${key}`)
  }
  const started = proof.stages?.milestones.find((row) => row.event === "implement_started")
  if (!approval?.dispatchedAt || !started || !(Date.parse(started.at) >= approval.dispatchedAt))
    throw new Error("Missing implementation start after Plan approval")
}

/** Terminal text saying shipped cannot replace App starts, native binding, approvals or stages. */
export function assertAppEntryProof(proof: AppEntryProof): void {
  const planner = proof.starts.filter((entry) => entry.request.purpose.kind === "new-task")
  const builders = proof.starts.filter((entry) => entry.request.purpose.kind === "task")
  if (planner.length !== 1 || planner[0]?.id !== proof.planner)
    throw new Error("Exactly one App New task planner receipt is required")
  if (proof.starts.some((entry) => entry.request.agent !== proof.agent))
    throw new Error("The App launched the wrong native provider")
  if (proof.starts.some((entry) => entry.status !== 200 && entry.status !== 201))
    throw new Error("An App Start was refused")
  if (
    new Set(proof.starts.map((entry) => entry.request.idempotencyKey)).size !== proof.starts.length
  )
    throw new Error("Duplicate App Start transaction")
  const inPlace = proof.buildSession === "existing" && proof.builder === proof.planner
  if (
    inPlace
      ? proof.starts.length !== 1 || proof.runs.length !== 1
      : builders.length !== 1 ||
        proof.builder !== builders[0]?.id ||
        proof.builder === proof.planner
  )
    throw new Error("The selected existing/fresh session was not used")
  if (
    !proof.approvals.some(
      (entry) => entry.target === "plan" && entry.status === 200 && entry.decision === "approved",
    ) ||
    !proof.approvals.some(
      (entry) => entry.target === "final" && entry.status === 200 && entry.decision === "approved",
    )
  )
    throw new Error("Both approvals must come from successful browser actions")
  if (!proof.reviewHandoff) throw new Error("Final approval has no written Verify handoff witness")
  for (const id of new Set([proof.planner, proof.builder])) {
    const run = proof.runs.find((entry) => entry.id === id)
    const readable = run?.readable ?? run?.rendered
    if (
      !run?.nativeSession ||
      run.agent !== proof.agent ||
      !run.firstPromptAt ||
      !run.host ||
      !readable?.text.trim() ||
      readable.width <= 0 ||
      readable.height <= 0
    )
      throw new Error(`Missing native hook, PTY host or readable rendered terminal: ${id}`)
  }
  const plannerRun = proof.runs.find((entry) => entry.id === proof.planner)
  const builderRun = proof.runs.find((entry) => entry.id === proof.builder)
  if (plannerRun?.nativeSession !== proof.plannerSession)
    throw new Error("The planning native session changed unexpectedly")
  const builderStart = builders[0]
  if (!plannerRun || !builderRun) throw new Error("Build continuation lacks its recorded runs")
  if (inPlace) assertInPlaceBuild(proof, builderRun)
  else {
    if (!builderStart) throw new Error("Missing builder Start")
    assertAppBuildContinuation(proof.buildSession, plannerRun, builderRun, builderStart.request)
  }
  if (
    !builderRun.startedAt ||
    !builderRun.firstPromptAt ||
    Date.parse(builderRun.firstPromptAt) < Date.parse(builderRun.startedAt) ||
    !builderRun.generation ||
    builderRun.lastPrompt?.generation !== builderRun.generation ||
    builderRun.lastPrompt.sequence < 1
  )
    throw new Error("The builder lacks its own admitted native prompt")
  const planApproval = proof.approvals.filter((entry) => entry.target === "plan")
  if (
    planApproval.length !== 1 ||
    !planApproval[0]?.dispatchedAt ||
    !planApproval[0]?.gateId ||
    !planApproval[0]?.revision ||
    planApproval[0]?.by !== "cockpit"
  )
    throw new Error("Plan approval lacks its single trusted browser action and owner gate")
  const plannerStopped = proof.handoff?.plannerStopped
  if (
    !inPlace &&
    (!plannerStopped ||
      plannerStopped.id !== proof.planner ||
      plannerStopped.nativeSession !== proof.plannerSession ||
      !plannerRun?.cleanup?.complete ||
      plannerStopped.at > (builders[0]?.at ?? 0))
  )
    throw new Error("The owned planner must stop before the builder starts")
  if (!proof.stages?.inOrder || proof.stages.missing.length || !proof.stages.stageTimes.shipped)
    throw new Error("The durable three-step story did not reach shipped in order")
}

export async function openPlanForApproval(
  page: Pick<Page, "url" | "goto">,
  base: string,
  task: string,
) {
  const route = `#/task/${encodeURIComponent(task)}/${folderDoc("plan")}`
  if (new URL(page.url()).hash !== route) await page.goto(`${base}/?in=app${route}`)
}

export async function selectAppModel(
  page: Page,
  scope: Locator,
  label: string,
  agent: AppEntryProof["agent"],
  model: string,
) {
  await openOptions(scope)
  const picker = scope.getByRole("combobox", { name: label, exact: true })
  await picker.click()
  if ((await picker.getAttribute("aria-expanded")) !== null) {
    await browserExpect(picker).toHaveAttribute("aria-expanded", "true")
    await browserExpect.poll(() => picker.getAttribute("aria-controls")).not.toBeNull()
  }
  const controls = await picker.getAttribute("aria-controls")
  const menu = controls
    ? page.locator(`[id=${JSON.stringify(controls)}]`)
    : page.getByRole("listbox")
  await menu.waitFor({ state: "visible" })
  await menu.getByRole("option").first().waitFor({ state: "visible" })
  const names = new Set([
    model,
    ...[
      ...planModels(agent),
      ...stepModels(agent),
      ...orchestratorModels(agent),
      ...builderModels(agent),
    ]
      .filter((choice) => choice.id === model)
      .map((choice) => choice.name),
    modelName(agent, model),
  ])
  for (const name of names) {
    const option = menu.getByRole("option", { name, exact: true })
    if (await option.isVisible()) {
      await option.click()
      return
    }
  }
  const add = menu.getByRole("option", { name: "Add a model…", exact: true })
  if (!(await add.isVisible()))
    throw new Error(
      `The ${label} menu does not offer requested model ${model} or a custom-model entry`,
    )
  await add.click()
  const form = page.getByRole("form", { name: "Add a model", exact: true })
  await form.getByRole("textbox", { name: "Model id", exact: true }).fill(model)
  await form.getByRole("button", { name: "Add model", exact: true }).click()
}

export async function fillAppStart(
  page: Page,
  problem: string,
  agent: AppEntryProof["agent"],
  log?: (message: string) => void,
  project?: string,
  taskKind: "feature" | "bugfix" = "feature",
  effort?: typeof QUALIFICATION_EFFORT,
  model?: string,
) {
  const card = page.getByTestId("new-task")
  const selectModel = async () => {
    if (!model) return
    await selectAppModel(page, card, "New task: planner", agent, model)
    log?.(`App entry model explicitly selected: ${model}`)
  }
  const verifyEffort = async () => {
    if (!effort) return
    // The model and effort wait under the agent's Options line.
    await openOptions(card)
    const picker = card.getByRole("combobox", { name: "New task: effort", exact: true })
    if ((await picker.textContent())?.trim() !== "High")
      throw new Error("Qualification expected the High default after choosing its agent")
    log?.("App entry High effort default verified without changing it")
  }
  if (taskKind === "bugfix")
    await card
      .getByRole("radiogroup", { name: "New task: kind", exact: true })
      .getByRole("radio", { name: "Bugfix", exact: true })
      .click()
  log?.("App entry problem fill begins")
  await card.getByTestId("new-task-field").fill(problem, { timeout: 10_000 })
  log?.("App entry problem filled")
  if (project) {
    await card.getByRole("combobox", { name: "Project / folder", exact: true }).click()
    await page
      .getByRole("textbox", { name: "Search projects or folders", exact: true })
      .fill(project)
    await page.getByRole("option").filter({ hasText: project }).click()
    log?.("App entry project explicitly selected")
  }
  const shown = await card.evaluate((element, name) => {
    const visible = (item: Element | null | undefined) =>
      Boolean(item?.getClientRects().length && getComputedStyle(item).visibility !== "hidden")
    const app = element.querySelector<HTMLInputElement>('input[type="radio"][value="app"]')
    const picker = element.querySelector('[role="combobox"][aria-label="New task: agent"]')
    const selectedPicker = Boolean(
      visible(picker) && !picker?.matches(":disabled") && picker?.textContent?.trim() === name,
    )
    const tab = Array.from(element.querySelectorAll('[role="tab"]')).find(
      (item) => item.textContent?.trim() === name,
    )
    return {
      app: Boolean(app?.checked && !app.disabled && visible(app)),
      agent: Boolean(
        selectedPicker ||
          (tab?.getAttribute("aria-selected") === "true" &&
            !tab.matches(":disabled") &&
            visible(tab)),
      ),
    }
  }, AGENT_NAMES[agent])
  if (!shown.app) await card.getByRole("radio", { name: "In the App", exact: true }).check()
  log?.("App entry location checked")
  if (shown.app && shown.agent) {
    log?.("App entry selected agent confirmed")
    await selectModel()
    await verifyEffort()
    return
  }
  const agentPicker = card.getByRole("combobox", { name: "New task: agent", exact: true })
  if (await agentPicker.isVisible()) {
    log?.("App entry agent picker begins")
    await agentPicker.click()
    await page.getByRole("option", { name: AGENT_NAMES[agent], exact: true }).click()
  } else {
    log?.("App entry agent tab begins")
    await card.getByRole("tab", { name: AGENT_NAMES[agent], exact: true }).click()
  }
  await selectModel()
  await verifyEffort()
}

export async function nativeKeys(
  page: Page,
  input: string,
  deadline = Date.now() + 10_000,
  onOperation?: (operation: InputOperation) => void,
) {
  const timeout = () => Math.max(1, Math.min(10_000, deadline - Date.now()))
  let phase: InputOperation["phase"] = "open"
  const observe = async (next: InputOperation["phase"], failed = false) => {
    phase = next
    if (!onOperation) return
    const at = Date.now()
    const evaluated = page
      .evaluate(() => {
        const surface = document.querySelector('[data-run-active="true"] [data-terminal-surface]')
        const field = surface?.querySelector("textarea.xterm-helper-textarea")
        const box = surface?.getBoundingClientRect()
        return {
          fieldPresent: field instanceof HTMLTextAreaElement,
          editable: field instanceof HTMLTextAreaElement && !field.readOnly && !field.disabled,
          focused: Boolean(field) && document.activeElement === field,
          activeTag: document.activeElement?.tagName.slice(0, 32) ?? "",
          openDialogs: Math.min(16, document.querySelectorAll('[role="dialog"][data-open]').length),
          width: Math.min(8192, Math.max(0, Math.round(box?.width ?? 0))),
          height: Math.min(8192, Math.max(0, Math.round(box?.height ?? 0))),
        }
      })
      .catch(() => null)
    let timer: ReturnType<typeof setTimeout> | undefined
    const state = await Promise.race([
      evaluated,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), Math.min(100, Math.max(0, deadline - Date.now())))
      }),
    ]).finally(() => {
      if (timer !== undefined) clearTimeout(timer)
    })
    onOperation({ at, phase, failed, state })
  }
  try {
    await observe("open")
    const unfold = page.getByRole("button", { name: /^Open the window/ })
    if (await unfold.isVisible()) await unfold.click({ timeout: timeout() })
    const selector = '[data-run-active="true"] [data-terminal-surface]'
    const field = `${selector} textarea.xterm-helper-textarea`
    await observe("editable")
    await page.waitForFunction(
      (selector) => {
        const input = document.querySelector(selector)
        return input instanceof HTMLTextAreaElement && !input.readOnly && !input.disabled
      },
      field,
      { timeout: timeout() },
    )
    await observe("click")
    await page.locator(selector).click({ timeout: timeout() })
    await observe("focus")
    await page.waitForFunction(
      (selector) => document.activeElement === document.querySelector(selector),
      field,
      { timeout: timeout() },
    )
    await observe("dispatch")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: measured native arrow/Enter sequences become real browser key events
    for (const key of input.match(/\u001b\[[ABCD]|\r|[^\r\u001b]+/g) ?? []) {
      const named = {
        "\u001b[A": "ArrowUp",
        "\u001b[B": "ArrowDown",
        "\u001b[C": "ArrowRight",
        "\u001b[D": "ArrowLeft",
        "\r": "Enter",
      }[key]
      if (named) await page.keyboard.press(named)
      // Codex holds a burst of keystrokes as a paste; paced browser input leaves Enter as Submit.
      else await page.keyboard.type(key, { delay: 20 })
    }
    await observe("complete")
  } catch (error) {
    await observe(phase, true)
    throw error
  }
}

export function appPlannerBound(
  run: Pick<RunRecord, "task" | "purpose" | "startedAt">,
  task: string,
  now: number,
  deadline: number,
): boolean {
  const bound = run.task ?? (run.purpose.kind === "task" ? run.purpose.task : null)
  if (bound && bound !== task) throw new Error("App planning run is not bound to its created task")
  if (bound) return true
  if (now >= Math.min(deadline, Date.parse(run.startedAt) + 60_000))
    throw new Error("The App planning run did not bind its created task within its bounded startup")
  return false
}

/**
 * A run that has no first prompt when its bounded startup ends (the journey's deadline, or a minute
 * after the run began) never reached its installed prompt hook. Terminal output alone is not proof of
 * that: this is the reason a journey with such a run gives, whichever of its two checks sees the
 * deadline first.
 */
export function assertPromptHook(
  run: Pick<RunRecord, "firstPromptAt" | "startedAt"> | null,
  now: number,
  deadline: number,
): void {
  if (run && !run.firstPromptAt && now >= Math.min(deadline, Date.parse(run.startedAt) + 60_000))
    throw new Error(
      "The native App session did not reach its installed prompt hook within its bounded startup",
    )
}

/** What the journey saw of the active run when it last looked; the proof keeps it for every outcome. */
function readinessProof(
  current: RunRecord | null,
  task: TaskRow | null,
  active: string,
  runs: RunProof[],
  terminalTextChars: number,
): NonNullable<AppEntryProof["readiness"]> {
  const boundTask =
    current?.task ?? (current?.purpose.kind === "task" ? current.purpose.task : null)
  return {
    taskPresent: Boolean(task),
    firstPromptPresent: Boolean(current?.firstPromptAt),
    nativeSessionPresent: Boolean(current?.nativeSession),
    taskBinding: !boundTask ? "missing" : boundTask === task?.id ? "matching" : "different",
    terminalTextChars,
    readableProofPresent: runs.some(
      (run) =>
        run.id === active &&
        Boolean(run.rendered.text.trim()) &&
        run.rendered.width > 0 &&
        run.rendered.height > 0,
    ),
    planPending: task?.stage === "plan" && task.gate?.decision === "pending",
  }
}

/** Uses the compiled App and actual UI controls; only callers' external agents may be doubled. */
export async function appEntryJourney(
  options: Options,
): Promise<{ task: TaskRow; proof: AppEntryProof }> {
  const { nativeLoginProblem, nativeSetupInput, stopGateRun, trustDialogInput } = options.native
  const proof: AppEntryProof = {
    ok: false,
    agent: options.agent,
    buildSession: options.buildSession,
    starts: [],
    approvals: [],
    runs: [],
    cleanupErrors: [],
  }
  mkdirSync(options.out, { recursive: true, mode: 0o700 })
  const save = () =>
    writeFileSync(join(options.out, "app-entry.json"), `${JSON.stringify(proof, null, 2)}\n`, {
      mode: 0o600,
    })
  save()
  const browser =
    options.browser ??
    (await chromium.launch({
      executablePath: findChrome() ?? undefined,
      headless: true,
    }))
  const page = await browser.newPage({
    viewport: { width: 1360, height: 1000 },
    colorScheme: "light",
  })
  let approvalTarget: "plan" | "final" | undefined
  // Setup is best-effort and is never awaited by an approval click.
  void observeAppEntryApprovals(page, options.base, proof, () => approvalTarget).catch(() => {})
  const sendNative = (input: string, deadline?: number) =>
    nativeKeys(page, input, deadline, (operation) => {
      proof.inputOperations ??= []
      const operations = proof.inputOperations
      operations.push(operation)
      if (operations.length > 16) operations.shift()
    })
  const transports = new Map<
    string,
    NonNullable<NonNullable<AppEntryProof["failureContext"]>["transport"]>
  >()
  proof.socketWitness = { dropped: 0, events: [] }
  let socketSequence = 0
  page.on("websocket", (socket) => {
    const match = new URL(socket.url()).pathname.match(
      /^\/api\/agent-runs\/([0-9a-f-]{36})\/attach$/,
    )
    if (!match || (!transports.has(match[1] as string) && transports.size >= 8)) return
    const socketId = ++socketSequence
    const witness = (
      event: "open" | "viewer" | "replay-begin" | "replay-end" | "close" | "error",
      canType?: boolean,
    ) => {
      const history = proof.socketWitness as NonNullable<AppEntryProof["socketWitness"]>
      if (history.events.length >= 64) {
        history.events.shift()
        history.dropped++
      }
      history.events.push({
        at: Date.now(),
        run: match[1] as string,
        socket: socketId,
        event,
        ...(canType === undefined ? {} : { canType }),
      })
    }
    witness("open")
    const state = { connected: true, replayComplete: false } as NonNullable<
      NonNullable<AppEntryProof["failureContext"]>["transport"]
    >
    transports.set(match[1] as string, state)
    const decoder = new FrameDecoder("host")
    let grantedCanType: boolean | undefined
    socket.on("framereceived", ({ payload }) => {
      try {
        if (typeof payload === "string") {
          if (Buffer.byteLength(payload) > VIEWER_STATE_BYTES) return
          const viewer = validateViewerState(JSON.parse(payload))
          grantedCanType = viewer.canType
          state.canType = viewer.canType && state.replayComplete
          state.controller = viewer.controller
          witness("viewer", viewer.canType)
        } else
          for (const frame of decoder.push(payload)) {
            if (frame.type === "replay-begin") {
              witness("replay-begin")
              state.replayComplete = false
              state.canType = false
            }
            if (frame.type === "replay-end") {
              witness("replay-end")
              state.replayComplete = true
              state.canType = grantedCanType
            }
          }
      } catch {}
    })
    socket.on("close", () => {
      witness("close")
      state.connected = false
      state.replayComplete = false
      state.canType = false
    })
    socket.on("socketerror", () => witness("error"))
  })
  options.log?.("App entry browser ready")
  page.setDefaultTimeout(10_000)
  const owned = new Set<string>()
  const admittedRuns = new Map<string, { id: string; generation: number; cwd: string }>()
  let task: TaskRow | null = null
  let active = ""
  let chosen = false
  const answered = new Map<string, number>()
  const approvalObserver = new NativeApprovalObserver()
  const starts = new Map<string, Promise<StartReceipt>>()
  page.on("response", (response) => {
    const request = response.request()
    if (new URL(response.url()).pathname !== "/api/agent-runs" || request.method() !== "POST")
      return
    const body = request.postDataJSON() as StartRequest
    const receipt = response.json().then((run: RunRecord & { error?: string }) => {
      const entry = {
        request: body,
        id: run.id,
        status: response.status(),
        at: Date.now(),
        ...(run.error ? { error: run.error } : {}),
      }
      proof.starts.push(entry)
      if (typeof run.id === "string") {
        owned.add(run.id)
        if (response.ok() && Number.isSafeInteger(run.generation) && typeof run.cwd === "string")
          admittedRuns.set(run.id, { id: run.id, generation: run.generation, cwd: run.cwd })
      }
      save()
      options.log?.(
        `App entry Start: ${JSON.stringify({ id: entry.id, status: entry.status, agent: body.agent, purpose: body.purpose, cwd: body.cwd, transaction: body.idempotencyKey })}`,
      )
      return entry
    })
    starts.set(body.idempotencyKey, receipt)
  })
  const rows = async () => {
    const response = await options.api("/api/tasks")
    if (!response.ok) throw new Error(`App task read failed: HTTP ${response.status}`)
    return ((await response.json()) as { tasks: TaskRow[] }).tasks
  }
  const approvalCtx = realCtx({ env: { QUALITYLAYER_HOME: options.home }, cwd: options.repo })
  const ownedGate = async (selected: TaskRow) => {
    const found = await locate(approvalCtx, selected.id)
    if (
      !found.ok ||
      selected.id !== `${found.data.task.repoId}~${found.data.task.slug}` ||
      selected.slug !== found.data.task.slug ||
      !realpathSync(found.data.task.runtimeDir).startsWith(`${realpathSync(options.home)}${sep}`)
    )
      throw new Error("Final approval task does not identify an owned fixture runtime")
    return readGate(approvalCtx, found.data.task)
  }
  const approvalTask = async (id: string): Promise<ApprovalTask> => {
    const response = await options.api(`/api/tasks/${encodeURIComponent(id)}`)
    if (!response.ok) throw new Error(`Final approval task read failed: HTTP ${response.status}`)
    return ((await response.json()) as { task: ApprovalTask }).task
  }
  const picture = async (label: string) => {
    const error = await appEntryPicture(page, join(options.out, `${label}.png`))
    if (error) {
      proof.pictureIssues = [...(proof.pictureIssues ?? []), { label, error }].slice(-16)
      options.log?.(
        `App entry picture ${label} unavailable (${error}); native and browser receipts are retained`,
      )
      save()
    }
  }
  const snapshot = async (label: string) => {
    const { rendered, error } = await appEntryTerminal(page)
    if (error) proof.terminalIssues = [...(proof.terminalIssues ?? []), { label, error }].slice(-16)
    const run = readRun(options.home, active)
    if (run && rendered) {
      const previous = proof.runs.find((entry) => entry.id === run.id)
      const readable =
        rendered.text.trim() && rendered.width > 0 && rendered.height > 0
          ? { ...rendered, at: Date.now() }
          : previous?.readable
      const launch = readLaunch(options.home, run.id)
      const nativeSelectedModel =
        run.agent === "cursor" && options.buildSession === "existing" && run.firstPromptAt
          ? readCursorQualificationModel(options.home, launch.env.CURSOR_CONFIG_DIR, options.model)
          : undefined
      const entry = {
        id: run.id,
        agent: run.agent,
        generation: run.generation,
        startedAt: run.startedAt,
        cwd: run.cwd,
        settings: run.settings,
        ...(nativeSelectedModel ? { nativeSelectedModel } : {}),
        nativeSession: run.nativeSession,
        promotedTask:
          run.plannedInApp &&
          run.purpose.kind === "task" &&
          !run.purpose.phase &&
          run.purpose.task === run.task
            ? run.task
            : undefined,
        firstPromptAt: run.firstPromptAt,
        lastPrompt: run.lastPrompt,
        host: run.host,
        binary: run.binary,
        argv: launch.argv,
        rendered,
        ...(readable ? { readable } : {}),
      }
      if (options.permissionMode && options.permission)
        assertAppPermissionArgv(run.agent, options.permission, options.permissionMode, entry.argv)
      if (
        run.agent === "copilot" &&
        ["ask", "allow-tools"].includes(options.permissionMode ?? "")
      ) {
        const nativeHome = launch.env.COPILOT_HOME
        const native = nativeHome
          ? JSON.parse(readFileSync(join(nativeHome, "settings.json"), "utf8"))
          : null
        if (
          native?.defaultPermissionMode !==
          (options.permissionMode === "ask" ? "manual" : "assisted")
        )
          throw new Error(
            "Copilot's actual launch overlay did not preserve the requested native permission mode",
          )
      }
      if (run.id === proof.planner && !proof.plannerSession) {
        proof.plannerSession = run.nativeSession
        proof.plannerPrompt = run.lastPrompt
      }
      const index = proof.runs.findIndex((item) => item.id === run.id)
      if (index < 0) proof.runs.push(entry)
      else proof.runs[index] = entry
    }
    save()
    await picture(label)
  }
  const confirmPlan = async (button: Locator, selected: TaskRow) => {
    const before = await ownedGate(selected)
    if (
      selected.stage !== "plan" ||
      !before?.id ||
      before.target !== folderDoc("plan") ||
      before.decision !== "pending" ||
      before.settled
    )
      throw new Error("Plan approval must start on the owned pending gate")
    approvalTarget = "plan"
    const endpoint = `/api/tasks/${encodeURIComponent(selected.id)}/gate`
    const startedAt = Date.now()
    const response = page.waitForResponse(
      (reply) => {
        const request = reply.request()
        if (
          request.method() !== "POST" ||
          request.frame() !== page.mainFrame() ||
          new URL(reply.url()).origin !== new URL(options.base).origin ||
          new URL(reply.url()).pathname !== endpoint
        )
          return false
        const body = request.postDataJSON()
        return body?.decision === "approved" && body.gateId === before.id
      },
      { timeout: Math.min(10_000, Math.max(1, options.deadline - Date.now())) },
    )
    const reply = await clickAppApproval(() => button.click(), response)
    const responseAt = Date.now()
    const body = await reply.json()
    const trace = (proof.approvalTrace ?? []).filter((entry) => entry.at >= startedAt)
    const requests = trace.filter((entry) => entry.event === "request" && entry.path === endpoint)
    const requestAt = requests[0]?.at
    const dispatch = trace.filter(
      (entry) =>
        entry.target === "plan" &&
        entry.trusted === true &&
        entry.at <= (requestAt ?? 0) &&
        ["pointerdown", "pointerup", "click"].includes(entry.event),
    )
    const after = await ownedGate(selected)
    if (
      requests.length !== 1 ||
      dispatch.map((entry) => entry.event).join(",") !== "pointerdown,pointerup,click" ||
      !reply.ok() ||
      body.ok !== true ||
      body.target !== folderDoc("plan") ||
      body.decision !== "approved" ||
      after?.id !== before.id ||
      after.target !== folderDoc("plan") ||
      after.decision !== "approved" ||
      after.by !== "cockpit" ||
      !after.revision
    )
      throw new Error("Plan approval lacks its single trusted dispatch and matching owner gate")
    proof.approvals.push({
      target: "plan",
      status: reply.status(),
      decision: "approved",
      endpoint,
      gateId: after.id,
      revision: after.revision,
      by: after.by,
      dispatchedAt: dispatch[2]?.at,
      requestAt,
      responseAt,
    })
    save()
  }
  const acceptBuilder = (receipt: StartReceipt, selected: TaskRow) => {
    const body = receipt.id ? readRun(options.home, receipt.id) : null
    const request = receipt.request
    if (options.buildSession === "fresh")
      assertFreshAppBuildSettings(
        request.settings,
        options.model,
        AGENT_CAPABILITIES[options.agent].efforts.includes("medium")
          ? "medium"
          : appEntryEffort(options.agent),
      )
    if (
      options.afterShipped &&
      (request.works !== "branch" ||
        request.branch !== `ql/native-postapproval-${options.agent}` ||
        body?.branch !== request.branch)
    )
      throw new Error("Postapproval qualification did not create its explicit owned build branch")
    if (options.permissionMode && options.permission)
      assertAppPermissionRequest(request.settings, options.permission, options.permissionMode)
    if (
      ![200, 201].includes(receipt.status) ||
      !body ||
      body.id === proof.planner ||
      body.agent !== options.agent ||
      body.purpose.kind !== "task" ||
      body.purpose.task !== selected.id ||
      body.purpose.phase === "planning" ||
      realpathSync(body.cwd) !== realpathSync(options.repo)
    )
      throw new Error("Build lost its native agent, task, checkout or build role")
    if (options.buildSession === "existing") {
      if (request.resumeNative !== proof.plannerSession)
        throw new Error("The primary action did not request the planning native session")
      const planner = proof.planner ? readRun(options.home, proof.planner) : null
      const recorded = proof.runs.find((run) => run.id === proof.planner)
      const admitted = planner ? admittedRuns.get(planner.id) : undefined
      if (
        !planner ||
        !recorded ||
        !admitted ||
        !proof.handoff ||
        planner.generation !== admitted.generation ||
        planner.nativeSession !== proof.plannerSession ||
        !planner.nativeSession ||
        !planner.cleanup?.complete ||
        (planner.host && identityState(planner.host) !== "dead")
      )
        throw new Error("The primary action did not release its owned planning run")
      recorded.acceptedNativeTurn = acceptedTurnBoundary(planner)
      if (
        options.model &&
        request.settings?.model !== options.model &&
        !inheritsCursorModel(request, recorded, options.model)
      )
        throw new Error("Build request did not preserve the explicit requested model")
      recorded.cleanup = planner.cleanup
      proof.handoff.plannerStopped = {
        id: planner.id,
        generation: planner.generation,
        nativeSession: planner.nativeSession,
        at: Date.parse(planner.cleanup.at),
      }
    } else if (request.resumeNative) {
      throw new Error("The fresh build requested a native session resume")
    }
    proof.builder = body.id
    active = body.id
    chosen = true
    save()
  }
  const pressApproval = async (target: "plan" | "final") => {
    if (target === "plan") {
      const menu = page.getByRole("button", { name: "Other ways to build", exact: true })
      if (!(await menu.isVisible()) || !(await menu.isEnabled())) return false
      const direct = page.getByRole("button", { name: "Approve and build here", exact: true })
      if (task)
        proof.handoff = {
          task,
          existingEnabled: (await direct.isVisible()) && (await direct.isEnabled()),
          freshEnabled: true,
          selected: "fresh",
        }
      await menu.click()
      await page.getByRole("menuitem", { name: /Choose where to build/ }).click()
      await snapshot("after-plan-build-choice")
      return false
    }
    approvalTarget = target
    const button = page.getByRole("button", {
      name: "Approve",
      exact: true,
    })
    if (!(await button.isVisible()) || !(await button.isEnabled())) {
      if (target !== "final" || !task) return false
      const route = new URL(page.url())
      if (
        route.origin !== new URL(options.base).origin ||
        route.hash !== `#/task/${encodeURIComponent(task.id)}/verify`
      )
        return false
      const detail = await approvalTask(task.id)
      const linked = linkedFinalApproval(task, detail, await ownedGate(task), options.agent)
      if (!linked) return false
      const card = page.getByTestId("focus-card").and(
        page.getByRole("region", {
          name: `Question ${linked.number}: ${linked.title}`,
          exact: true,
        }),
      )
      const choice = card.locator(`[data-testid="focus-choice"][data-index="${linked.choice}"]`)
      if (
        (await card.count()) !== 1 ||
        (await choice.count()) !== 1 ||
        !(await choice.isVisible()) ||
        !(await choice.isEnabled()) ||
        (await choice.locator(".cl-label").textContent())?.trim() !== "Approve"
      )
        return false
      const current = linkedFinalApproval(
        task,
        await approvalTask(task.id),
        await ownedGate(task),
        options.agent,
      )
      if (JSON.stringify(current) !== JSON.stringify(linked)) return false
      const endpoint = `/api/tasks/${encodeURIComponent(task.id)}/question/answer`
      const response = page.waitForResponse((reply) => {
        const request = reply.request()
        if (
          request.method() !== "POST" ||
          new URL(reply.url()).origin !== route.origin ||
          new URL(reply.url()).pathname !== endpoint
        )
          return false
        const body = request.postDataJSON() as { id?: unknown; choice?: unknown }
        return body.id === linked.question && body.choice === linked.choice
      })
      const reply = await clickAppApproval(() => choice.click(), response)
      const body = (await reply.json()) as { answered?: AnsweredQuestion }
      if (!reply.ok())
        throw new Error(`Browser final question approval failed: HTTP ${reply.status()}`)
      const after = await approvalTask(task.id)
      const gate = await ownedGate(task)
      assertLinkedFinalReceipt(linked, body.answered, after, gate)
      proof.approvals.push({
        target,
        status: reply.status(),
        decision: "approved",
        endpoint,
        question: linked.question,
        gateId: linked.gateId,
        revision: linked.revision,
        by: gate?.by,
      })
      save()
      await snapshot("after-final-question-approval")
      return true
    }
    if (!task) return false
    const selected = task
    const current = await approvalTask(selected.id)
    if (current.id !== selected.id || current.slug !== selected.slug)
      throw new Error("Final approval task identity changed before the browser action")
    const expected = expectedFinalApproval(current, await ownedGate(selected))
    const receipt = await approveFinalInBrowser({
      page,
      base: options.base,
      expected,
      deadline: options.deadline,
      trace: () => proof.approvalTrace ?? [],
      click: () => button.click(),
      outcome: async () => ({
        task: await approvalTask(selected.id),
        gate: await ownedGate(selected),
      }),
      issue: (error) => {
        proof.approvalIssues = [{ target: "final", at: Date.now(), error }]
        save()
      },
    })
    proof.approvals.push(receipt)
    save()
    await snapshot(`after-${target}-approval`)
    return true
  }
  try {
    if (listRuns(options.home).length || (await rows()).length)
      throw new Error("App entry qualification requires an empty disposable run/task home")
    const config = (await (await options.api("/api/config")).json()) as {
      config: import("../../src/core/config-values.ts").Config
    }
    const saved = config.config
    const effort = appEntryEffort(options.agent)
    const implEffort = AGENT_CAPABILITIES[options.agent].efforts.includes("medium")
      ? "medium"
      : effort
    if (
      effort &&
      (saved.planning.defaults[options.agent].effort !== effort ||
        saved.implement.defaults[options.agent].effort !== implEffort)
    )
      throw new Error("App baseline requires High planning and Medium implementation defaults")
    const configured = await options.api("/api/config", {
      method: "PUT",
      body: JSON.stringify({
        ...saved,
        ...appEntryPermissionDefaults(
          saved,
          options.agent,
          options.permission,
          options.permissionMode,
        ),
        planning: {
          ...saved.planning,
          defaults: {
            ...saved.planning.defaults,
            agent: options.agent,
          },
        },
        implement: {
          ...saved.implement,
          defaults: {
            ...saved.implement.defaults,
            agent: options.agent,
          },
        },
      }),
    })
    if (!configured.ok) throw new Error(`Private App settings refused: ${await configured.text()}`)
    const registered = await options.api("/api/projects/folders", {
      method: "POST",
      body: JSON.stringify({ path: options.repo, initialize: false }),
    })
    if (!registered.ok) throw new Error("Disposable project registration failed")
    options.log?.("App entry project registered")
    await page.goto(await pairedUrl(`${options.base}/?token=${options.token}&in=app#/home`))
    await expectNoFreshAppTour(page)
    options.log?.("App entry Home loaded")
    await page.getByTestId("new-task-button").click()
    await page.getByRole("menuitem", { name: /^Task/ }).click()
    options.log?.("App entry New task opened")
    const card = page.getByTestId("new-task")
    await fillAppStart(
      page,
      options.problem,
      options.agent,
      options.log,
      options.repo,
      options.taskKind,
      effort,
      options.model,
    )
    options.log?.("App entry Start form filled")
    if (options.captureStart !== false) await picture("new-task-before-start")
    options.log?.("App entry Start form captured")
    const firstStart = page
      .waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/agent-runs" &&
          response.request().method() === "POST",
        { timeout: 10_000 },
      )
      .then(async (response) => {
        const body = (await response.json()) as { id?: string; error?: string }
        return { id: body.id, status: response.status(), error: body.error }
      })
    await clickAppStart(
      () => card.getByRole("button", { name: "Start planning", exact: true }).click(),
      firstStart,
    )
    options.log?.("App entry Start accepted")
    while (Date.now() < options.deadline) {
      if (options.aborted?.()) throw new Error("App entry qualification interrupted")
      await Promise.all(starts.values())
      const requestedPlanner = proof.starts.find(
        (entry) => entry.request.purpose.kind === "new-task",
      )
      if (
        options.model &&
        requestedPlanner &&
        requestedPlanner.request.settings?.model !== options.model
      )
        throw new Error("New task request did not preserve the explicit requested model")
      if (options.permissionMode && options.permission && requestedPlanner)
        assertAppPermissionRequest(
          requestedPlanner.request.settings,
          options.permission,
          options.permissionMode,
        )
      const refused = proof.starts.find((entry) => ![200, 201].includes(entry.status) || !entry.id)
      if (refused)
        throw new Error(
          `App Start refused: HTTP ${refused.status}: ${refused.error ?? "no run id"}`,
        )
      proof.planner ??= proof.starts.find((entry) => entry.request.purpose.kind === "new-task")?.id
      active ||= proof.planner ?? ""
      const listed = await rows()
      if (listed.length > 1)
        throw new Error(
          `New task created more than one task: ${JSON.stringify(listed.map(({ id, slug, stage }) => ({ id, slug, stage })))}`,
        )
      task = listed[0] ?? null
      proof.lastTask = task ? { stage: task.stage, action: task.action } : null
      if (
        !chosen &&
        options.buildSession === "existing" &&
        task &&
        proof.approvals.some((entry) => entry.target === "plan")
      ) {
        const started = proof.starts.find((entry) => entry.request.purpose.kind === "task")
        if (started) acceptBuilder(started, task)
        else {
          const run = readRun(options.home, active)
          if (
            !run?.plannedInApp ||
            run.purpose.kind !== "task" ||
            run.purpose.phase ||
            run.pendingHandover
          ) {
            await Bun.sleep(Math.min(250, Math.max(0, options.deadline - Date.now())))
            continue
          }
          const prior = proof.runs.find((row) => row.id === proof.planner)
          if (
            !prior ||
            !proof.handoff ||
            !owned.has(active) ||
            active !== proof.planner ||
            run.task !== task.id ||
            run.purpose.task !== task.id ||
            run.generation !== admittedRuns.get(active)?.generation ||
            run.nativeSession !== proof.plannerSession ||
            run.agent !== options.agent ||
            realpathSync(run.cwd) !== realpathSync(options.repo)
          )
            throw new Error("The promoted run is not the admitted planner for this task")
          const { id, generation, host, cwd, settings, nativeSession } = prior
          proof.handoff.inPlace = { id, generation, host, cwd, settings, nativeSession }
          proof.builder = active
          chosen = true
          await snapshot("promoted-planner")
        }
      }
      const current = active ? readRun(options.home, active) : null
      if (
        options.permissionMode &&
        current &&
        (current.settings?.permMode !== options.permissionMode ||
          current.settings?.perm !== options.permission)
      )
        throw new Error("App native run lost its explicit requested permission mode")
      if (current?.status === "failed")
        throw new Error(`App run failed: ${current.error ?? "Native launch failed"}`)
      if (current && !current.host && !current.binary) {
        await Bun.sleep(Math.min(250, Math.max(0, options.deadline - Date.now())))
        continue
      }
      if (proof.input && current) {
        proof.input.observedPrompt = current.lastPrompt?.sequence
        proof.input.observedStop = acceptedStopSequence(current)
        proof.input.promptAdmitted =
          current.lastPrompt?.generation === current.generation &&
          (current.lastPrompt?.sequence ?? 0) > (proof.input.beforePrompt ?? 0)
      }
      const size = page.getByRole("button", {
        name: current?.firstPromptAt ? "Restore the terminal's size" : "Full size",
        exact: true,
      })
      if (current && (await size.isVisible())) await size.click()
      const surface = page.locator('[data-run-active="true"] [data-terminal-surface]')
      if (current && !(await surface.isVisible())) {
        if (!task) await openUnboundAppRun(page, options.problem)
        else {
          const route = `#/task/${encodeURIComponent(task.id)}`
          const hash = new URL(page.url()).hash
          if (hash !== route && !hash.startsWith(`${route}/`) && !hash.startsWith(`${route}?`))
            await page
              .locator(`button[data-task-id=${JSON.stringify(task.id)}]`)
              .first()
              .click()
          const switcher = page
            .getByRole("complementary", {
              name: "Conversation, Terminal, Files and Feedback",
              exact: true,
            })
            .getByRole("tablist", {
              name: "Conversation, Terminal, Files and Feedback",
              exact: true,
            })
            .filter({ visible: true })
          const terminal = switcher.getByRole("tab", { name: "Terminal", exact: true })
          if (await terminal.isVisible()) {
            await terminal.click()
            await surface.waitFor({ state: "visible" })
          }
        }
      }
      const tree = surface.locator(".xterm-accessibility-tree")
      const text = (await tree.count())
        ? await tree
            .evaluate((node) =>
              Array.from(node.children)
                .map((row) => row.textContent ?? "")
                .join("\n"),
            )
            .catch(() => "")
        : ""
      const login = nativeLoginProblem(text)
      proof.readiness = readinessProof(
        current,
        task,
        active,
        proof.runs,
        Math.min(text.trim().length, 65536),
      )
      // After the readiness record, so a deadline that lands inside this pass still leaves it.
      assertPromptHook(current, Date.now(), options.deadline)
      if (login) throw new Error(login)
      const launchArgs =
        current &&
        !current.firstPromptAt &&
        options.agent === "claude-code" &&
        text.includes("Adding a new directory:")
          ? readLaunch(options.home, current.id).argv
          : []
      const fixtureDirectories = launchArgs.filter(
        (_, index) => launchArgs[index - 1] === "--add-dir",
      )
      const choice =
        (options.agent !== "copilot" || !current?.firstPromptAt
          ? trustDialogInput(options.agent, text, options.repo, fixtureDirectories)
          : null) ??
        nativeSetupInput(options.agent, text) ??
        (current && admittedRuns.has(current.id)
          ? options.native.nativeConfiguredStartupInput?.(
              options.agent,
              text,
              {
                fixture: options.nativeStartup,
                home: options.home,
                expectedRun: admittedRuns.get(current.id) as {
                  id: string
                  generation: number
                  cwd: string
                },
              },
              current,
            )
          : null)
      const choiceKey = choice && `${active}:${choice.dialog}:${choice.input}`
      const sentAt = choiceKey ? answered.get(choiceKey) : undefined
      const stillChoosingDirectory =
        choice?.dialog.startsWith("fixture-folder-") && choice.input === "\x1b[B"
      if (
        choice &&
        choiceKey &&
        (sentAt === undefined || (stillChoosingDirectory && Date.now() - sentAt > 1500))
      ) {
        await sendNative(choice.input)
        answered.set(choiceKey, Date.now())
        proof.startupDialogs ??= []
        proof.startupDialogs.push({ run: active, dialog: choice.dialog, at: Date.now() })
        save()
      }
      const pending = approvalObserver.observe(
        options.agent,
        current?.firstPromptAt ? text : "",
        current?.firstPromptAt ? current.waitSince : undefined,
        Date.now(),
      )
      if (pending && pending.elapsedMs >= NATIVE_APPROVAL_WAIT_MS)
        throw new Error(`Native ${pending.kind} approval requires the tester; no approval was sent`)
      if (
        current?.status === "stopped" &&
        !(task?.stage === "verify" && task.action === "final" && acceptedTurnBoundary(current)) &&
        !(
          !chosen &&
          task?.stage === "plan" &&
          task.gate?.decision === "pending" &&
          current.nativeSession === proof.plannerSession &&
          acceptedTurnBoundary(current)
        )
      )
        throw new Error(`Active App agent ended: ${current.error ?? current.status}`)
      if (task && current?.firstPromptAt && current.nativeSession) {
        if (!appPlannerBound(current, task.id, Date.now(), options.deadline)) {
          await Bun.sleep(250)
          continue
        }
        if (text.trim() && !proof.runs.some((entry) => entry.id === active))
          await snapshot(
            active === proof.planner ? "planner-bound-terminal" : "builder-bound-terminal",
          )
        if (
          task.stage === "plan" &&
          task.gate?.decision === "pending" &&
          (text.trim() ||
            proof.runs.some((entry) => entry.id === proof.planner && entry.readable)) &&
          Date.now() >= (task.gate.opened ?? Date.now()) + (options.planReadMs ?? 0) &&
          !proof.approvals.some((entry) => entry.target === "plan")
        ) {
          await openPlanForApproval(page, options.base, task.id)
          if (options.buildSession === "existing") {
            const button = page.getByRole("button", { name: "Approve and build here", exact: true })
            if ((await button.isVisible()) && (await button.isEnabled())) {
              proof.handoff = {
                task,
                existingEnabled: true,
                freshEnabled: await page
                  .getByRole("button", { name: "Other ways to build", exact: true })
                  .isEnabled(),
                selected: "existing",
                startEnabled: true,
              }
              await snapshot("before-plan-direct-approval")
              await confirmPlan(button, task)
              continue
            }
          } else await pressApproval("plan")
        }
        const launch = page.getByRole("dialog", { name: "Start the build", exact: true })
        if (!chosen && options.buildSession === "fresh" && (await launch.isVisible())) {
          const before = (await rows()).find((row) => row.id === task?.id)
          if (before?.gate?.decision !== "pending")
            throw new Error("The build choice must precede the actual Plan approval")
          await openOptions(launch)
          const app = launch.getByRole("radio", { name: "In the App", exact: true })
          proof.handoff = {
            task: before,
            existingEnabled: proof.handoff?.existingEnabled ?? false,
            freshEnabled: await app.isEnabled(),
            selected: "fresh",
          }
          if (!(await app.isChecked())) await app.check()
          if (options.afterShipped) {
            await launch.getByRole("radio", { name: "New branch", exact: true }).check()
            await launch
              .getByRole("textbox", { name: "Build: branch name", exact: true })
              .fill(`ql/native-postapproval-${options.agent}`)
          }
          const picker = launch.getByRole("combobox", { name: "Build: agent", exact: true })
          if ((await picker.textContent())?.trim() !== AGENT_NAMES[options.agent]) {
            await picker.click()
            await page
              .getByRole("option", { name: AGENT_NAMES[options.agent], exact: true })
              .click()
          }
          if (options.model) {
            await selectAppModel(page, launch, "Build: build model", options.agent, options.model)
          }
          const any = launch.getByRole("checkbox", {
            name: /A session is working in this checkout/,
          })
          if (await any.isVisible()) await any.check()
          const confirm = launch.getByRole("button", { name: "Approve & start", exact: true })
          proof.handoff.startEnabled = await confirm.isEnabled()
          await picture("build-choice-fresh")
          save()
          if (options.buildSession === "fresh") {
            const planner = proof.planner ? readRun(options.home, proof.planner) : null
            const admitted = planner ? admittedRuns.get(planner.id) : undefined
            const gate = await ownedGate(before)
            if (
              !planner ||
              !admitted ||
              planner.id !== active ||
              planner.generation !== admitted.generation ||
              planner.agent !== options.agent ||
              planner.purpose.kind !== "new-task" ||
              planner.task !== before.id ||
              planner.nativeSession !== proof.plannerSession ||
              !planner.nativeSession ||
              !owned.has(planner.id) ||
              !gate ||
              gate.decision !== "pending"
            )
              throw new Error("Fresh handoff lost its owned planner or pending Plan gate")
            const cleanup = await stopGateRun(options.home, planner.id, options.api)
            const stopped = readRun(options.home, planner.id)
            const after = (await rows()).find((row) => row.id === before.id)
            if (
              !cleanup.complete ||
              !stopped ||
              stopped.generation !== admitted.generation ||
              stopped.nativeSession !== planner.nativeSession ||
              (stopped.host && identityState(stopped.host) !== "dead") ||
              !after ||
              after.stage !== before.stage ||
              after.action !== before.action ||
              JSON.stringify(await ownedGate(after)) !== JSON.stringify(gate)
            )
              throw new Error("Planner Stop did not preserve the pending Plan and owned session")
            const receipt = proof.runs.find((entry) => entry.id === planner.id)
            if (!receipt) throw new Error("Fresh handoff has no readable planner proof")
            receipt.cleanup = cleanup
            proof.handoff.plannerStopped = {
              id: planner.id,
              generation: admitted.generation,
              nativeSession: planner.nativeSession,
              at: Date.now(),
            }
            options.log?.(`App entry planner stopped before fresh build: ${planner.id}`)
            save()
          }
          const started = page.waitForResponse(
            (reply) =>
              reply.request().method() === "POST" &&
              new URL(reply.url()).pathname === "/api/agent-runs",
            { timeout: 10_000 },
          )
          await clickAppStart(
            () => confirmPlan(confirm, before),
            started.then(async (reply) => {
              const body = (await reply.json()) as RunRecord & { error?: string }
              return { id: body.id, status: reply.status(), error: body.error }
            }),
          )
          const reply = await started
          const body = (await reply.json()) as RunRecord
          await Promise.all(starts.values())
          const requestedBuilder = proof.starts.find((entry) => entry.id === body.id)
          if (!requestedBuilder) throw new Error("Build start has no browser request receipt")
          acceptBuilder(requestedBuilder, task)
        }
        if (
          chosen &&
          task.stage === "verify" &&
          task.action === "final" &&
          !proof.approvals.some((entry) => entry.target === "final")
        ) {
          const selected = task
          let signal: "waiting" | "accepted-stop" | undefined
          await approveWrittenReview(
            { repo: options.repo, state: options.home, slug: selected.slug },
            async (writtenAt) => {
              const builder = proof.builder ? readRun(options.home, proof.builder) : null
              const admitted = builder ? admittedRuns.get(builder.id) : undefined
              const recorded = proof.runs.find((run) => run.id === builder?.id)
              const bound =
                builder?.task ??
                (builder?.purpose.kind === "task" ? builder.purpose.task : undefined)
              if (
                !builder ||
                !admitted ||
                builder.generation !== admitted.generation ||
                !builder.nativeSession ||
                builder.nativeSession !== recorded?.nativeSession ||
                bound !== selected.id
              )
                return false
              const last = builder.runEvents?.at(-1)
              if (acceptedTurnBoundary(builder) && last && Date.parse(last.at) >= writtenAt) {
                signal = "accepted-stop"
                return true
              }
              const found = await locate(approvalCtx, selected.id)
              const session = found.ok ? await readSession(approvalCtx, found.data.task) : null
              const finalGate = await ownedGate(selected)
              const waitingOnFinal =
                finalGate?.target === "final" && finalGate.decision === "pending"
              if (
                session?.agent === options.agent &&
                session.phase === "verify" &&
                (waitingOnFinal ||
                  (session.state === "waiting" && session.heartbeat >= writtenAt)) &&
                realpathSync(session.checkout) === realpathSync(options.repo)
              ) {
                signal = "waiting"
                return true
              }
              return false
            },
            async (sha256) => {
              if (!signal) throw new Error("Written Verify has no current owned handoff")
              proof.reviewHandoff = { at: Date.now(), sha256, signal }
              save()
              const verifyRoute = `#/task/${encodeURIComponent(selected.id)}/verify`
              if (new URL(page.url()).hash !== verifyRoute)
                await page.goto(`${options.base}/?in=app${verifyRoute}`)
              return pressApproval("final")
            },
          )
        }
        if (text.trim() && task.stage === "shipped") {
          await snapshot("shipped-terminal")
          const events: TaskEventRow[] = []
          for await (const file of new Bun.Glob(`projects/*/tasks/${task.slug}/events.ndjson`).scan(
            options.home,
          ))
            for (const line of readFileSync(join(options.home, file), "utf8")
              .split("\n")
              .filter(Boolean))
              events.push(JSON.parse(line))
          proof.stages = stageReport(events)
          if (listRuns(options.home).length !== (proof.handoff?.inPlace ? 1 : 2))
            throw new Error("Unexpected or duplicate App run was created")
          assertAppEntryProof(proof)
          if (options.afterShipped) {
            const run = proof.builder ? readRun(options.home, proof.builder) : null
            if (!run || Date.now() >= options.deadline)
              throw new Error("Postapproval qualification lost its owned builder or deadline")
            proof.afterShipped = await options.afterShipped({
              page,
              task,
              run,
              repo: options.repo,
              home: options.home,
              base: options.base,
              out: options.out,
              deadline: options.deadline,
              api: options.api,
            })
            if (
              !proof.afterShipped.ok ||
              !proof.afterShipped.checks.length ||
              proof.afterShipped.checks.some((check) => !check.ok) ||
              Date.now() >= options.deadline
            )
              throw new Error("Postapproval qualification did not complete its bounded checks")
            save()
          }
          proof.ok = true
          break
        }
      }
      await Bun.sleep(Math.min(250, Math.max(0, options.deadline - Date.now())))
    }
    if (!proof.ok) {
      // The deadline can fall inside an iteration (the check above names it) or at the loop's end
      // (here): both name the same missing prompt hook, so the outcome does not depend on the timing.
      // The deadline also covers the setup before the loop (the page, the Settings, the tour, the
      // Start form). A loaded runner can spend all of it there, so that the loop never ran: no pass
      // had named the planner or read the task, though the Start was accepted and the run exists.
      // This last look finds both from what the browser sent, and the proof gets its readiness from it.
      await Promise.allSettled(starts.values())
      proof.planner ??= proof.starts.find((entry) => entry.request.purpose.kind === "new-task")?.id
      active ||= proof.planner ?? ""
      task ??= (await rows().catch(() => []))[0] ?? null
      const last = active ? readRun(options.home, active) : null
      if (last)
        proof.readiness = readinessProof(
          last,
          task,
          active,
          proof.runs,
          proof.readiness?.terminalTextChars ?? 0,
        )
      assertPromptHook(last, Date.now(), options.deadline)
      throw new Error(
        "App New task journey timed out before bound planner, chosen build and shipped proof completed",
      )
    }
  } catch (cause) {
    proof.error = String(cause)
    proof.failedAt = Date.now()
    proof.failureContext = await appEntryFailureContext(page, transports.get(active))
    proof.failureUi = await appEntryFailureUi(page)
    await page.screenshot({ path: join(options.out, "failure.png"), timeout: 1000 }).catch(() => {})
  } finally {
    try {
      proof.runtimeWitness = appEntryRunWitness(options.home, owned)
    } catch {
      // A diagnostic read must never prevent the owned runs' Stop and exit checks.
    }
    for (const id of owned) {
      try {
        const text = readFileSync(join(runDir(options.home, id), "host.log"), "utf8")
        const secrets = [options.token]
        try {
          secrets.push(readToken(options.home, id))
        } catch {}
        writeFileSync(
          join(options.out, `host-${id}.private.log`),
          appEntryPrivateLogTail(text, secrets),
          { mode: 0o600 },
        )
      } catch {}
    }
    for (const id of [...owned].reverse()) {
      try {
        const cleanup = await stopGateRun(options.home, id, options.api)
        const receipt = proof.runs.find((entry) => entry.id === id)
        if (receipt) receipt.cleanup = cleanup
        const host = readRun(options.home, id)?.host
        if (!cleanup.complete || (host && identityState(host) !== "dead"))
          proof.cleanupErrors.push(`Owned App host exit unverified: ${id}`)
      } catch (cause) {
        proof.cleanupErrors.push(String(cause))
      }
    }
    try {
      if (options.browser) await page.context().close()
      else await browser.close()
    } catch (cause) {
      proof.cleanupErrors.push(`App entry browser cleanup failed: ${String(cause)}`)
    }
    if (proof.cleanupErrors.length) proof.ok = false
    try {
      proof.producerWitness = options.producerWitness?.()
    } catch {
      proof.producerWitness = { bytes: 0, events: [], unavailable: true }
    }
    save()
  }
  if (!proof.ok || !task)
    throw new Error(
      `${proof.error ?? "App entry cleanup failed"}; boundary: ${JSON.stringify(appEntryBoundary(proof))}; report: ${join(options.out, "app-entry.json")}`,
    )
  return { task, proof }
}
